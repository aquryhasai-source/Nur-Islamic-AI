// admin-api/index.ts
// Private owner-only backend for https://nurislamicai.app/admin.
// Security: EVERY request validates a Supabase Auth JWT via Auth server AND
// verifies user.id === ADMIN_USER_ID (fails closed if ADMIN_USER_ID is unset).
// Service role key NEVER leaves this edge function.

import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  normalizeSeverity,
  normalizeSource,
  normalizeStatus,
  sanitizeText,
  timingSafeEqualStr,
} from "../_shared/errorCore.ts";
import { logServerError } from "../_shared/errorLogger.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ADMIN_USER_ID = (Deno.env.get("ADMIN_USER_ID") ?? "").trim();
const TG_HOURLY_CAP = parseInt(Deno.env.get("ALERT_TELEGRAM_HOURLY_CAP") ?? "15", 10);
const EMAIL_DAILY_CAP = parseInt(Deno.env.get("ALERT_EMAIL_DAILY_CAP") ?? "15", 10);

const ALLOWED_ORIGINS = new Set([
  "https://nurislamicai.app",
  "http://localhost:5173",
  "http://localhost:4173",
  "http://localhost:3000",
]);

function corsFor(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(o) ? o : "https://nurislamicai.app",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, Apikey, X-Client-Info",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}

function maskEmail(email: string | null | undefined): string {
  if (!email || !email.includes("@")) return "—";
  const [user, domain] = email.split("@");
  const head = user.slice(0, 2);
  return `${head}${"•".repeat(Math.max(2, Math.min(5, user.length - 2)))}@${domain}`;
}

function maskCode(code: string | null | undefined): string {
  if (!code) return "—";
  return `${code.slice(0, 8)}-••••`;
}

Deno.serve(async (req: Request) => {
  const C = corsFor(req);
  const reply = (obj: unknown, status = 200) =>
    new Response(JSON.stringify(obj), {
      status,
      headers: { ...C, "Content-Type": "application/json", "Cache-Control": "no-store" },
    });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: C });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return reply({ error: "Forbidden" }, 403);

  // Fail closed if ADMIN_USER_ID is not configured.
  if (!ADMIN_USER_ID || !SUPABASE_URL || !SUPABASE_SERVICE_KEY) {
    return reply({ error: "Admin access is not configured yet." }, 503);
  }

  const authHeader = req.headers.get("authorization") ?? "";
  const jwt = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!jwt) return reply({ error: "Authentication required" }, 401);

  const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

  // Server-side JWT verification on EVERY request.
  const { data: userData, error: authErr } = await supabase.auth.getUser(jwt);
  if (authErr || !userData?.user?.id) {
    return reply({ error: "Invalid or expired session" }, 401);
  }
  if (!timingSafeEqualStr(userData.user.id, ADMIN_USER_ID)) {
    return reply({ error: "Forbidden" }, 403);
  }

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");

    if (action === "errors") {
      const status = body.status ? normalizeStatus(body.status) : null;
      const severity = body.severity ? normalizeSeverity(body.severity) : null;
      const source = body.source ? normalizeSource(body.source) : null;
      const search = typeof body.search === "string" ? body.search.trim().slice(0, 80) : null;
      const limit = Math.min(Math.max(parseInt(String(body.limit ?? 100), 10) || 100, 1), 250);

      const { data, error } = await supabase.rpc("get_error_groups", {
        p_status: status,
        p_severity: severity,
        p_source: source,
        p_search: search,
        p_limit: limit,
      });
      if (error) throw error;
      return reply({ ok: true, groups: data ?? [] });
    }

    if (action === "error_events") {
      const fp = typeof body.fingerprint === "string" ? body.fingerprint.trim().slice(0, 160) : "";
      if (!fp) return reply({ error: "fingerprint required" }, 400);

      const { data, error } = await supabase
        .from("error_log")
        .select("id, device_id, message, context, stack, page, source, severity, app_version, status, meta, local_date, created_at")
        .eq("fingerprint", fp)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) throw error;
      return reply({ ok: true, events: data ?? [] });
    }

    if (action === "set_status") {
      const fp = typeof body.fingerprint === "string" ? body.fingerprint.trim().slice(0, 160) : "";
      const status = typeof body.status === "string" ? body.status : "";
      if (!fp || !["open", "fixed", "ignored"].includes(status)) {
        return reply({ error: "Invalid fingerprint or status" }, 400);
      }
      const { error } = await supabase.rpc("set_error_group_status", {
        p_fingerprint: fp,
        p_status: status,
      });
      if (error) throw error;
      return reply({ ok: true, fingerprint: fp, status });
    }

    if (action === "overview") {
      const now = new Date();
      const hourAgo = new Date(now.getTime() - 3600_000).toISOString();
      const dayAgo = new Date(now.getTime() - 86400_000).toISOString();
      const todayUtcStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
      const since14d = new Date(now.getTime() - 14 * 86400_000).toISOString().slice(0, 10);

      const [
        { data: subs },
        { data: licenses },
        { data: feedback },
        { data: usage },
        { data: recentEvents },
        { data: reels },
        { data: socialPosts },
        { data: cronHealth },
        { count: tgLastHour },
        { count: emailsToday },
        { count: errors24h },
      ] = await Promise.all([
        supabase
          .from("subscriptions")
          .select("id, license_id, subscription_id, plan, status, current_period_start, current_period_end, created_at, updated_at")
          .order("updated_at", { ascending: false })
          .limit(50),
        supabase
          .from("licenses")
          .select("id, email, unlock_code, stripe_payment_id, used_by, created_at, revoked_at")
          .order("created_at", { ascending: false })
          .limit(50),
        supabase
          .from("feedback")
          .select("id, category, message, email, device_id, browser, created_at")
          .order("created_at", { ascending: false })
          .limit(30),
        supabase
          .from("usage_log")
          .select("local_date, count, device_id")
          .gte("local_date", since14d)
          .order("local_date", { ascending: false })
          .limit(1000),
        supabase
          .from("events")
          .select("event, local_date")
          .gte("local_date", since14d)
          .limit(2000),
        supabase
          .from("daily_reels")
          .select("post_date, hadith_id, video_url, created_at")
          .order("post_date", { ascending: false })
          .limit(10),
        supabase
          .from("social_posts_sent")
          .select("post_date, hadith_id, video_source, sent_at, results")
          .order("post_date", { ascending: false })
          .limit(10),
        supabase.rpc("get_cron_health"),
        supabase
          .from("alert_dispatch_log")
          .select("id", { count: "exact", head: true })
          .eq("channel", "telegram")
          .gte("sent_at", hourAgo),
        supabase
          .from("alert_dispatch_log")
          .select("id", { count: "exact", head: true })
          .eq("channel", "email")
          .gte("sent_at", todayUtcStart),
        supabase
          .from("error_log")
          .select("id", { count: "exact", head: true })
          .gte("created_at", dayAgo),
      ]);

      // Aggregate usage per day (skip internal u: and p: duplicate quota keys).
      const byDay = new Map<string, { date: string; chats: number; devices: Set<string> }>();
      for (const row of usage ?? []) {
        const d = String(row.local_date || "");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
        if (!byDay.has(d)) byDay.set(d, { date: d, chats: 0, devices: new Set() });
        const entry = byDay.get(d)!;
        entry.chats += Number(row.count) || 0;
        if (row.device_id) entry.devices.add(row.device_id);
      }
      const dailyUsage = [...byDay.values()]
        .map((x) => ({ date: x.date, chats: x.chats, devices: x.devices.size }))
        .sort((a, b) => b.date.localeCompare(a.date));

      const eventCounts: Record<string, number> = {};
      for (const ev of recentEvents ?? []) {
        const k = String(ev.event || "unknown");
        eventCounts[k] = (eventCounts[k] ?? 0) + 1;
      }

      return reply({
        ok: true,
        alerts: {
          telegram_last_hour: tgLastHour ?? 0,
          telegram_hourly_cap: TG_HOURLY_CAP,
          emails_today: emailsToday ?? 0,
          email_daily_cap: EMAIL_DAILY_CAP,
          errors_24h: errors24h ?? 0,
        },
        subscriptions: (subs ?? []).map((s) => ({
          ...s,
          subscription_id: sanitizeText(s.subscription_id, 60),
        })),
        licenses: (licenses ?? []).map((l) => ({
          id: l.id,
          email_masked: maskEmail(l.email),
          code_masked: maskCode(l.unlock_code),
          provider_ref: l.stripe_payment_id?.startsWith("rp_sub_")
            ? "Razorpay Sub"
            : l.stripe_payment_id?.startsWith("rp_")
            ? "Razorpay"
            : l.stripe_payment_id?.startsWith("ls_")
            ? "Lemon Squeezy"
            : "Other",
          devices_used: Array.isArray(l.used_by) ? l.used_by.length : 0,
          created_at: l.created_at,
          revoked_at: l.revoked_at,
        })),
        feedback: (feedback ?? []).map((f) => ({
          id: f.id,
          category: sanitizeText(f.category, 80),
          message: sanitizeText(f.message, 1000),
          has_email: Boolean(f.email),
          email_masked: maskEmail(f.email),
          device_id: sanitizeText(f.device_id || "", 40),
          browser: sanitizeText(f.browser || "", 120),
          created_at: f.created_at,
        })),
        daily_usage: dailyUsage,
        event_counts: eventCounts,
        daily_reels: reels ?? [],
        social_posts: socialPosts ?? [],
        cron_health: Array.isArray(cronHealth) ? cronHealth : [],
      });
    }

    if (action === "test_alert") {
      await logServerError({
        source: "edge",
        context: "admin_test_alert",
        severity: "warning",
        message: "Test server alert triggered from NŪR Admin",
        page: "/admin",
        meta: { test: true },
      });
      return reply({ ok: true, message: "Test alert logged and dispatched to Telegram." });
    }

    return reply({ error: "Unknown action" }, 400);
  } catch (err) {
    console.error("[admin-api] error:", String(err));
    await logServerError({
      source: "edge",
      context: "admin-api",
      severity: "error",
      error: err,
      page: "admin-api",
    });
    return reply({ error: "Internal error" }, 500);
  }
});
