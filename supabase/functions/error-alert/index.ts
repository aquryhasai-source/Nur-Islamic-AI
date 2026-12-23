// error-alert/index.ts
// Server-only alert engine for NŪR:
//   - Groups errors by normalized fingerprint (authoritatively recomputed server-side)
//   - Auto-reopens "fixed" bugs when they recur
//   - Sends Telegram alerts within 1 min (with cooldown + hourly cap + HTML escaping)
//   - Sends instant Resend email for critical errors (with hard daily cap)
//   - Sends daily summary email via Resend (08:30 IST / 03:00 UTC)
//   - Runs daily health check (daily reel posted on time + failed pg_cron jobs)
//   - Accepts authenticated server reports (mode: "report") from Vercel /api & GitHub Actions

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  computeFingerprint,
  countTelegramByBucket,
  escapeHtml,
  evaluateCriticalEmail,
  evaluateTelegramAlert,
  formatTelegramAlertHtml,
  normalizeSeverity,
  normalizeSource,
  sanitizeMeta,
  sanitizeText,
  timingSafeEqualStr,
  type ErrorSeverity,
  type ErrorSource,
  type ErrorStatus,
} from "../_shared/errorCore.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const TELEGRAM_BOT_TOKEN = Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";
const TELEGRAM_CHAT_ID = Deno.env.get("TELEGRAM_CHAT_ID") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const RESEND_FROM_EMAIL = Deno.env.get("RESEND_FROM_EMAIL") ?? "noreply@nurislamicai.app";
// Reuse FEEDBACK_RECIPIENT_EMAIL by default (confirmed same Gmail address).
const ALERT_EMAIL_TO = Deno.env.get("ALERT_EMAIL_TO") || Deno.env.get("FEEDBACK_RECIPIENT_EMAIL") || "";
const ADMIN_URL = "https://nurislamicai.app/admin";

const TG_COOLDOWN_MS = parseInt(Deno.env.get("ALERT_COOLDOWN_MINUTES") ?? "30", 10) * 60_000;
const TG_HOURLY_CAP = parseInt(Deno.env.get("ALERT_TELEGRAM_HOURLY_CAP") ?? "15", 10);
const TG_BROWSER_HOURLY_CAP = parseInt(Deno.env.get("ALERT_TELEGRAM_BROWSER_HOURLY_CAP") ?? String(TG_HOURLY_CAP), 10);
const EMAIL_DAILY_CAP = parseInt(Deno.env.get("ALERT_EMAIL_DAILY_CAP") ?? "15", 10);
const EMAIL_COOLDOWN_MS = 60 * 60_000; // 1 hr per fingerprint

const J = { "Content-Type": "application/json" };
const reply = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: J });

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

async function isAuthorized(req: Request): Promise<boolean> {
  // 1. Direct service-role Bearer match (from sibling Edge Functions)
  const auth = req.headers.get("authorization") ?? "";
  const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (bearer && SUPABASE_SERVICE_KEY && timingSafeEqualStr(bearer, SUPABASE_SERVICE_KEY)) {
    return true;
  }

  // 2. pg_cron / GitHub Actions x-cron-secret verified inside Postgres Vault
  const cronSecret = req.headers.get("x-cron-secret") ?? "";
  if (cronSecret.length >= 32) {
    const { data, error } = await supabase.rpc("check_cron_secret", { p_secret: cronSecret });
    if (!error && data === true) return true;
  }

  // 3. Vercel /api x-nur-secret verified inside Postgres Vault
  const nurSecret = req.headers.get("x-nur-secret") ?? "";
  if (nurSecret.length >= 16) {
    const { data: expected, error } = await supabase.rpc("get_internal_secret");
    if (!error && typeof expected === "string" && timingSafeEqualStr(nurSecret, expected)) {
      return true;
    }
  }

  return false;
}

async function sendTelegram(html: string): Promise<boolean> {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) {
    console.warn("[error-alert] Telegram not configured; skipping alert");
    return false;
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: TELEGRAM_CHAT_ID,
        text: html,
        parse_mode: "HTML",
        disable_web_page_preview: true,
      }),
    });
    if (!res.ok) {
      console.error("[error-alert] Telegram API error:", res.status);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[error-alert] Telegram send failed:", String(e));
    return false;
  }
}

async function sendResendEmail(subject: string, html: string): Promise<boolean> {
  if (!RESEND_API_KEY || !ALERT_EMAIL_TO) {
    console.warn("[error-alert] Resend or recipient not configured; skipping email");
    return false;
  }
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: `NŪR Alerts <${RESEND_FROM_EMAIL}>`,
        to: [ALERT_EMAIL_TO],
        subject: subject.replace(/[\r\n]+/g, " ").slice(0, 140),
        html,
      }),
    });
    if (!res.ok) {
      console.error("[error-alert] Resend API error:", res.status);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[error-alert] Resend send failed:", String(e));
    return false;
  }
}

async function countDispatches(channel: string, sinceIso: string): Promise<number> {
  const { count } = await supabase
    .from("alert_dispatch_log")
    .select("id", { count: "exact", head: true })
    .eq("channel", channel)
    .gte("sent_at", sinceIso);
  return count ?? 0;
}

async function countTelegramHourlyForSource(source: ErrorSource, sinceIso: string): Promise<number> {
  const { data } = await supabase
    .from("alert_dispatch_log")
    .select("meta")
    .eq("channel", "telegram")
    .gte("sent_at", sinceIso)
    .order("sent_at", { ascending: false })
    .limit(1000);
  return countTelegramByBucket(Array.isArray(data) ? data : [], source);
}

async function recordDispatch(channel: string, kind: string, fingerprint: string | null, meta: Record<string, unknown> = {}) {
  await supabase.from("alert_dispatch_log").insert({
    channel,
    kind,
    fingerprint,
    meta: sanitizeMeta(meta),
  });
}

function criticalEmailHtml(params: {
  source: ErrorSource;
  message: string;
  page?: string | null;
  context?: string | null;
  count: number;
  devicesAffected: number;
  fingerprint: string;
  reopened?: boolean;
}): string {
  const link = `${ADMIN_URL}?fp=${encodeURIComponent(params.fingerprint)}`;
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#f4f6fa;font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#151B4A;">
  <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e6f0;border-radius:14px;overflow:hidden;">
    <div style="padding:18px 24px;background:#0B1A45;color:#E4C173;">
      <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;opacity:0.8;">NŪR Alert · Critical</div>
      <h2 style="margin:6px 0 0;font-size:20px;color:#F3F1E6;">${params.reopened ? "Reopened: " : ""}${escapeHtml(params.source)} failure</h2>
    </div>
    <div style="padding:22px 24px;">
      <p style="margin:0 0 12px;font-size:14px;line-height:1.6;color:#151B4A;"><strong>Message:</strong> ${escapeHtml(sanitizeText(params.message, 400))}</p>
      ${params.page ? `<p style="margin:0 0 8px;font-size:13px;color:#40487A;"><strong>Page:</strong> <code>${escapeHtml(sanitizeText(params.page, 120))}</code></p>` : ""}
      ${params.context ? `<p style="margin:0 0 8px;font-size:13px;color:#40487A;"><strong>Context:</strong> <code>${escapeHtml(sanitizeText(params.context, 100))}</code></p>` : ""}
      <p style="margin:0 0 18px;font-size:13px;color:#40487A;"><strong>Occurrences:</strong> ${params.count} · <strong>Devices affected:</strong> ${params.devicesAffected}</p>
      <a href="${escapeHtml(link)}" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#D9B25C;color:#1A1405;text-decoration:none;font-weight:700;font-size:13px;">Open in NŪR Admin</a>
    </div>
  </div></body></html>`;
}

interface ErrorRow {
  id: number;
  device_id: string | null;
  message: string;
  context: string | null;
  page: string | null;
  source: string | null;
  severity: string | null;
  app_version: string | null;
  fingerprint: string | null;
  created_at: string;
}

async function processErrorRow(row: ErrorRow): Promise<{ tgSent: boolean; emailSent: boolean; reopened: boolean }> {
  const nowMs = Date.now();
  const source = normalizeSource(row.source);
  const severity = normalizeSeverity(row.severity);
  const context = sanitizeText(row.context || "unknown", 100);
  const message = sanitizeText(row.message || "Unknown error", 500);
  const page = sanitizeText(row.page || context, 120);
  // Always recompute fingerprint server-side so callers cannot spoof grouping.
  const fingerprint = computeFingerprint(source, context, message);

  // Mark row alerted + persist authoritative fingerprint first (prevents duplicate sweeps).
  await supabase
    .from("error_log")
    .update({
      fingerprint,
      alerted_at: new Date(nowMs).toISOString(),
    })
    .eq("id", row.id);

  // Look up existing state for this fingerprint.
  const { data: existing } = await supabase
    .from("error_alert_state")
    .select("*")
    .eq("fingerprint", fingerprint)
    .maybeSingle();

  // Compute live occurrence & unique device counts.
  const [{ count: occCount }, { data: devRows }] = await Promise.all([
    supabase.from("error_log").select("id", { count: "exact", head: true }).eq("fingerprint", fingerprint),
    supabase.from("error_log").select("device_id").eq("fingerprint", fingerprint).limit(500),
  ]);
  const totalCount = occCount ?? (existing?.occurrences ? existing.occurrences + 1 : 1);
  const devicesAffected = new Set(
    (devRows ?? []).map((r: { device_id: string | null }) => r.device_id).filter((d): d is string => Boolean(d) && d !== "unknown" && d !== "server"),
  ).size;

  const previousStatus = existing ? (existing.status as ErrorStatus) : null;
  const hourlyCount =
    severity === "critical"
      ? 0
      : await countTelegramHourlyForSource(source, new Date(nowMs - 3600_000).toISOString());
  const hourlyCap = source === "browser" ? TG_BROWSER_HOURLY_CAP : TG_HOURLY_CAP;

  const tgGate = evaluateTelegramAlert({
    previousStatus,
    lastAlertedAt: existing?.last_alerted_at ?? null,
    hourlyCount,
    hourlyCap,
    cooldownMs: TG_COOLDOWN_MS,
    nowMs,
    severity,
  });

  // Auto-reopen if a previously fixed bug comes back.
  const nextStatus: ErrorStatus =
    previousStatus === "ignored" ? "ignored" : previousStatus === "fixed" ? "open" : "open";
  const reopened = previousStatus === "fixed";

  let tgSent = false;
  if (tgGate.send) {
    const html = formatTelegramAlertHtml({
      severity,
      source,
      message,
      page,
      context,
      count: totalCount,
      devicesAffected,
      fingerprint,
      reopened,
      adminBaseUrl: ADMIN_URL,
    });
    tgSent = await sendTelegram(html);
    if (tgSent) {
      await recordDispatch("telegram", reopened ? "reopen" : "error", fingerprint, { severity, source });
    }
  }

  let emailSent = false;
  const todayUtcStart = new Date(Date.UTC(new Date(nowMs).getUTCFullYear(), new Date(nowMs).getUTCMonth(), new Date(nowMs).getUTCDate())).toISOString();
  const dailyEmailCount = severity === "critical" ? await countDispatches("email", todayUtcStart) : 0;

  const emailGate = evaluateCriticalEmail({
    severity,
    lastEmailedAt: existing?.last_emailed_at ?? null,
    dailyCount: dailyEmailCount,
    dailyCap: EMAIL_DAILY_CAP,
    cooldownMs: EMAIL_COOLDOWN_MS,
    nowMs,
    previousStatus,
  });

  if (emailGate.send) {
    const subject = `[NŪR CRITICAL]${reopened ? " [REOPENED]" : ""} ${source}: ${sanitizeText(message, 80)}`;
    emailSent = await sendResendEmail(
      subject,
      criticalEmailHtml({
        source,
        message,
        page,
        context,
        count: totalCount,
        devicesAffected,
        fingerprint,
        reopened,
      }),
    );
    if (emailSent) {
      await recordDispatch("email", "critical_email", fingerprint, { severity, source });
    }
  }

  // Upsert error_alert_state.
  const nowIso = new Date(nowMs).toISOString();
  await supabase.from("error_alert_state").upsert({
    fingerprint,
    status: nextStatus,
    source,
    severity: existing?.severity === "critical" ? "critical" : severity,
    sample_message: message,
    sample_page: page,
    sample_context: context,
    app_version: row.app_version ?? existing?.app_version ?? null,
    occurrences: totalCount,
    reopen_count: (existing?.reopen_count ?? 0) + (reopened ? 1 : 0),
    first_seen_at: existing?.first_seen_at ?? row.created_at ?? nowIso,
    last_seen_at: nowIso,
    last_alerted_at: tgSent ? nowIso : existing?.last_alerted_at ?? null,
    last_emailed_at: emailSent ? nowIso : existing?.last_emailed_at ?? null,
    fixed_at: reopened ? null : existing?.fixed_at ?? null,
    updated_at: nowIso,
  });

  if (reopened) {
    await supabase.from("error_log").update({ status: "open" }).eq("fingerprint", fingerprint);
  }

  return { tgSent, emailSent, reopened };
}

async function runHealthCheck(): Promise<{ issues: string[] }> {
  const issues: string[] = [];
  const todayUtc = new Date().toISOString().slice(0, 10);

  // 1. Check daily reel queued & posted today (health check runs at 04:00 UTC / 09:30 IST; post is at 03:30 UTC).
  const [{ data: reelRow }, { data: postRow }, { data: cronRows }] = await Promise.all([
    supabase.from("daily_reels").select("post_date").eq("post_date", todayUtc).maybeSingle(),
    supabase.from("social_posts_sent").select("post_date, video_source, results").eq("post_date", todayUtc).maybeSingle(),
    supabase.rpc("get_cron_health"),
  ]);

  if (!reelRow) {
    issues.push(`No animated Reel queued in daily_reels for ${todayUtc}`);
  }
  if (!postRow) {
    issues.push(`Daily Hadith social post missing in social_posts_sent for ${todayUtc}`);
    await insertAndProcess({
      source: "cron",
      severity: "error",
      context: "daily_reel_missing",
      page: "daily-reel",
      message: `Daily Hadith social post missing for ${todayUtc} (expected by 03:30 UTC / 09:00 IST)`,
    });
  } else {
    if (postRow.video_source === "card") {
      issues.push(`Daily post for ${todayUtc} fell back to static card (no animated reel queued)`);
      await insertAndProcess({
        source: "cron",
        severity: "warning",
        context: "daily_reel_fallback",
        page: "daily-reel",
        message: `Daily Hadith post for ${todayUtc} fell back to static card`,
      });
    }
    const r = postRow.results as Record<string, Record<string, unknown>> | null;
    if (r?.instagram?.error || r?.facebook?.error) {
      issues.push(`Social publish error for ${todayUtc}`);
      await insertAndProcess({
        source: "cron",
        severity: "error",
        context: "daily_reel_publish_error",
        page: "daily-reel",
        message: `Daily post partial failure on ${todayUtc} (fb_err=${Boolean(r?.facebook?.error)}, ig_err=${Boolean(r?.instagram?.error)})`,
      });
    }
  }

  // 2. Check failed pg_cron jobs in the last 24h.
  if (Array.isArray(cronRows)) {
    for (const j of cronRows) {
      if (Number(j.recent_failures || 0) > 0) {
        issues.push(`Cron job ${j.jobname} failed ${j.recent_failures}x in last 24h`);
        await insertAndProcess({
          source: "cron",
          severity: "error",
          context: `cron_failed:${j.jobname}`,
          page: "pg_cron",
          message: `pg_cron job ${j.jobname} failed (${j.recent_failures}x in 24h): ${sanitizeText(j.last_message, 200)}`,
        });
      }
    }
  }

  await recordDispatch("health", "health_check", null, { issues_count: issues.length });
  return { issues };
}

async function runDailyDigest(): Promise<{ sent: boolean; skipped?: string }> {
  const now = new Date();
  const todayUtcStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();

  // Dedupe: max 1 digest per UTC day.
  const already = await countDispatches("digest", todayUtcStart);
  if (already > 0) return { sent: false, skipped: "already_sent_today" };

  const since24h = new Date(now.getTime() - 86400_000).toISOString();
  const todayDate = now.toISOString().slice(0, 10);

  const [
    { data: groups },
    { count: newErrors24h },
    { count: feedback24h },
    { data: usageRows },
    { data: postRow },
    { data: reelRow },
    { data: cronRows },
    { count: activeSubs },
  ] = await Promise.all([
    supabase.rpc("get_error_groups", { p_status: "open", p_limit: 15 }),
    supabase.from("error_log").select("id", { count: "exact", head: true }).gte("created_at", since24h),
    supabase.from("feedback").select("id", { count: "exact", head: true }).gte("created_at", since24h),
    supabase.from("usage_log").select("count").eq("local_date", todayDate),
    supabase.from("social_posts_sent").select("post_date, video_source").eq("post_date", todayDate).maybeSingle(),
    supabase.from("daily_reels").select("post_date").eq("post_date", todayDate).maybeSingle(),
    supabase.rpc("get_cron_health"),
    supabase.from("subscriptions").select("id", { count: "exact", head: true }).eq("status", "active"),
  ]);

  const openGroups = Array.isArray(groups) ? groups : [];
  const chatUsage = Array.isArray(usageRows)
    ? usageRows.reduce((sum: number, r: { count: number }) => sum + (Number(r.count) || 0), 0)
    : 0;
  const cronFailures = Array.isArray(cronRows)
    ? cronRows.reduce((sum: number, r: { recent_failures: number }) => sum + (Number(r.recent_failures) || 0), 0)
    : 0;

  const errorRowsHtml =
    openGroups.length === 0
      ? `<tr><td colspan="4" style="padding:12px;color:#17775A;font-size:13px;">No open errors — Alhamdulillah!</td></tr>`
      : openGroups
          .slice(0, 10)
          .map(
            (g: { severity: string; source: string; message: string; occurrences: number; page: string }) => `
            <tr>
              <td style="padding:8px 10px;border-top:1px solid #e8ecf4;font-size:12px;font-weight:700;color:${g.severity === "critical" ? "#B4492B" : g.severity === "warning" ? "#9A6C14" : "#151B4A"};">${escapeHtml(g.severity.toUpperCase())}</td>
              <td style="padding:8px 10px;border-top:1px solid #e8ecf4;font-size:12px;color:#40487A;">${escapeHtml(g.source)}</td>
              <td style="padding:8px 10px;border-top:1px solid #e8ecf4;font-size:12px;color:#151B4A;">${escapeHtml(sanitizeText(g.message, 110))}</td>
              <td style="padding:8px 10px;border-top:1px solid #e8ecf4;font-size:12px;text-align:right;color:#40487A;">${Number(g.occurrences) || 0}</td>
            </tr>`,
          )
          .join("");

  const html = `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#f1f4fa;font-family:-apple-system,Segoe UI,Arial,sans-serif;color:#151B4A;">
  <div style="max-width:600px;margin:0 auto;background:#fff;border:1px solid #dce2ee;border-radius:16px;overflow:hidden;">
    <div style="padding:20px 24px;background:#0B1A45;color:#E4C173;">
      <div style="font-size:11px;letter-spacing:2px;text-transform:uppercase;opacity:0.8;">NŪR Daily Summary · ${escapeHtml(todayDate)}</div>
      <h2 style="margin:6px 0 0;font-size:22px;color:#F3F1E6;">${openGroups.length} open issue${openGroups.length === 1 ? "" : "s"} · ${newErrors24h ?? 0} event${newErrors24h === 1 ? "" : "s"} (24h)</h2>
    </div>
    <div style="padding:20px 24px;">
      <table width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:18px;">
        <tr>
          <td style="padding:10px;background:#f7f9fc;border-radius:10px;text-align:center;">
            <div style="font-size:20px;font-weight:700;color:#151B4A;">${chatUsage}</div>
            <div style="font-size:11px;color:#555D8C;">AI chats today</div>
          </td>
          <td style="width:8px;"></td>
          <td style="padding:10px;background:#f7f9fc;border-radius:10px;text-align:center;">
            <div style="font-size:20px;font-weight:700;color:#151B4A;">${activeSubs ?? 0}</div>
            <div style="font-size:11px;color:#555D8C;">Active Pro</div>
          </td>
          <td style="width:8px;"></td>
          <td style="padding:10px;background:#f7f9fc;border-radius:10px;text-align:center;">
            <div style="font-size:20px;font-weight:700;color:#151B4A;">${feedback24h ?? 0}</div>
            <div style="font-size:11px;color:#555D8C;">Feedback (24h)</div>
          </td>
          <td style="width:8px;"></td>
          <td style="padding:10px;background:#f7f9fc;border-radius:10px;text-align:center;">
            <div style="font-size:20px;font-weight:700;color:${cronFailures > 0 ? "#B4492B" : "#17775A"};">${cronFailures}</div>
            <div style="font-size:11px;color:#555D8C;">Cron failures</div>
          </td>
        </tr>
      </table>
      <p style="font-size:13px;color:#40487A;margin:0 0 14px;">
        <strong>Daily Reel:</strong> Queued = ${reelRow ? "Yes" : "No"} · Posted = ${postRow ? `Yes (${escapeHtml(postRow.video_source || "unknown")})` : "Not yet"}
      </p>
      <table width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e8ecf4;border-radius:10px;overflow:hidden;margin-bottom:18px;">
        <thead>
          <tr style="background:#f7f9fc;">
            <th align="left" style="padding:8px 10px;font-size:11px;color:#555D8C;">Level</th>
            <th align="left" style="padding:8px 10px;font-size:11px;color:#555D8C;">Source</th>
            <th align="left" style="padding:8px 10px;font-size:11px;color:#555D8C;">Message</th>
            <th align="right" style="padding:8px 10px;font-size:11px;color:#555D8C;">Count</th>
          </tr>
        </thead>
        <tbody>${errorRowsHtml}</tbody>
      </table>
      <a href="${escapeHtml(ADMIN_URL)}" style="display:inline-block;padding:11px 18px;border-radius:10px;background:#D9B25C;color:#1A1405;text-decoration:none;font-weight:700;font-size:13px;">Open NŪR Admin</a>
    </div>
  </div></body></html>`;

  const sent = await sendResendEmail(`[NŪR] Daily summary — ${openGroups.length} open issues (${todayDate})`, html);
  if (sent) await recordDispatch("digest", "daily_digest", null, { open_groups: openGroups.length });
  return { sent };
}

async function insertAndProcess(input: {
  source: ErrorSource;
  severity: ErrorSeverity;
  context: string;
  page?: string;
  message: string;
  stack?: string | null;
  appVersion?: string | null;
  meta?: Record<string, unknown>;
}) {
  const source = normalizeSource(input.source);
  const severity = normalizeSeverity(input.severity);
  const context = sanitizeText(input.context || source, 100);
  const message = sanitizeText(input.message || "Error", 500);
  const stack = input.stack ? sanitizeText(input.stack, 3500) : null;
  const page = sanitizeText(input.page || context, 120);
  const fingerprint = computeFingerprint(source, context, message);
  const localDate = new Date().toISOString().slice(0, 10);

  const { data: inserted, error } = await supabase
    .from("error_log")
    .insert({
      device_id: source,
      message,
      context,
      stack,
      local_date: localDate,
      source,
      severity,
      fingerprint,
      page,
      app_version: input.appVersion ? sanitizeText(input.appVersion, 40) : null,
      status: "open",
      meta: sanitizeMeta(input.meta),
    })
    .select("*")
    .single();

  if (error || !inserted) {
    console.error("[error-alert] insertAndProcess failed:", error?.message);
    return { error: "insert_failed" };
  }

  const outcome = await processErrorRow(inserted as ErrorRow);
  return { id: inserted.id, fingerprint, ...outcome };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  if (!(await isAuthorized(req))) return reply({ error: "Unauthorized" }, 401);

  try {
    const body = await req.json().catch(() => ({}));
    const mode = String(body?.mode || "sweep");

    if (mode === "report") {
      const result = await insertAndProcess({
        source: normalizeSource(body.source ?? "edge"),
        severity: normalizeSeverity(body.severity ?? "error"),
        context: String(body.context ?? "report"),
        page: typeof body.page === "string" ? body.page : undefined,
        message: String(body.message ?? "Reported error"),
        stack: typeof body.stack === "string" ? body.stack : null,
        appVersion: typeof body.app_version === "string" ? body.app_version : null,
        meta: body.meta,
      });
      return reply({ ok: true, mode, result });
    }

    if (mode === "process" && body.error_id != null) {
      const { data: row } = await supabase
        .from("error_log")
        .select("*")
        .eq("id", Number(body.error_id))
        .maybeSingle();
      if (!row) return reply({ ok: true, skipped: "not_found" });
      if (row.alerted_at) return reply({ ok: true, skipped: "already_processed" });
      const result = await processErrorRow(row as ErrorRow);
      return reply({ ok: true, mode, result });
    }

    if (mode === "sweep") {
      const { data: rows } = await supabase
        .from("error_log")
        .select("*")
        .is("alerted_at", null)
        .order("created_at", { ascending: true })
        .limit(40);
      let processed = 0, tgSent = 0, emailSent = 0, reopened = 0;
      for (const row of rows ?? []) {
        const res = await processErrorRow(row as ErrorRow);
        processed++;
        if (res.tgSent) tgSent++;
        if (res.emailSent) emailSent++;
        if (res.reopened) reopened++;
      }
      return reply({ ok: true, mode, processed, tgSent, emailSent, reopened });
    }

    if (mode === "digest") {
      const result = await runDailyDigest();
      return reply({ ok: true, mode, ...result });
    }

    if (mode === "health") {
      const result = await runHealthCheck();
      return reply({ ok: true, mode, ...result });
    }

    return reply({ error: "Unknown mode" }, 400);
  } catch (err) {
    console.error("[error-alert] fatal:", String(err));
    return reply({ error: "Internal error" }, 500);
  }
});
