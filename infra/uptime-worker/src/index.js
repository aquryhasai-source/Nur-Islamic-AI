// External uptime monitor for NŪR (Cloudflare Worker, free tier).
// Runs independently of BOTH Supabase and Vercel so you get alerted even if either goes down.
// Messages Telegram AND emails you via Resend directly (from noreply@nurislamicai.app).

const CHECKS = [
  {
    name: "Landing (/)",
    url: "https://nurislamicai.app/",
    method: "GET",
    expectStatus: [200],
    expectBodyIncludes: "NŪR",
  },
  {
    name: "App (/app)",
    url: "https://nurislamicai.app/app",
    method: "GET",
    expectStatus: [200],
    expectBodyIncludes: "root",
  },
  {
    name: "AI Backend (nur-proxy OPTIONS)",
    url: "https://dvcuisgpptxhjgiasqlp.supabase.co/functions/v1/nur-proxy",
    method: "OPTIONS",
    expectStatus: [200, 204],
  },
];

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function runCheck(check) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  const start = Date.now();
  try {
    const res = await fetch(check.url, {
      method: check.method,
      headers: {
        Origin: "https://nurislamicai.app",
        "User-Agent": "NUR-Uptime-Monitor/1.0",
      },
      signal: controller.signal,
    });
    const ms = Date.now() - start;
    if (!check.expectStatus.includes(res.status)) {
      return { ok: false, name: check.name, ms, reason: `HTTP ${res.status}` };
    }
    if (check.expectBodyIncludes) {
      const body = await res.text();
      if (!body.includes(check.expectBodyIncludes)) {
        return { ok: false, name: check.name, ms, reason: "Unexpected page body" };
      }
    }
    return { ok: true, name: check.name, ms };
  } catch (err) {
    return { ok: false, name: check.name, ms: Date.now() - start, reason: err?.name === "AbortError" ? "Timeout (>10s)" : String(err?.message || err).slice(0, 120) };
  } finally {
    clearTimeout(timer);
  }
}

async function sendTelegram(env, html) {
  if (!env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) return false;
  const res = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: env.TELEGRAM_CHAT_ID,
      text: html,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  return res.ok;
}

async function sendResend(env, subject, html) {
  if (!env.RESEND_API_KEY || !env.ALERT_EMAIL_TO) return false;
  const from = env.RESEND_FROM_EMAIL || "noreply@nurislamicai.app";
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: `NŪR Uptime <${from}>`,
      to: [env.ALERT_EMAIL_TO],
      subject: subject.slice(0, 140),
      html,
    }),
  });
  return res.ok;
}

async function loadState(env) {
  if (!env.UPTIME_STATE) return { consecutiveFailures: 0, wasDown: false, lastAlertMs: 0, emailDay: "", emailsToday: 0 };
  try {
    const raw = await env.UPTIME_STATE.get("state");
    if (!raw) return { consecutiveFailures: 0, wasDown: false, lastAlertMs: 0, emailDay: "", emailsToday: 0 };
    return JSON.parse(raw);
  } catch {
    return { consecutiveFailures: 0, wasDown: false, lastAlertMs: 0, emailDay: "", emailsToday: 0 };
  }
}

async function saveState(env, state) {
  if (!env.UPTIME_STATE) return;
  try {
    await env.UPTIME_STATE.put("state", JSON.stringify(state));
  } catch {}
}

async function evaluate(env) {
  const results = await Promise.all(CHECKS.map(runCheck));
  const failures = results.filter((r) => !r.ok);
  const nowMs = Date.now();
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const cooldownMs = (parseInt(env.COOLDOWN_MINUTES || "30", 10) || 30) * 60_000;
  const dailyEmailCap = parseInt(env.DAILY_EMAIL_CAP || "6", 10) || 6;

  const state = await loadState(env);
  if (state.emailDay !== today) {
    state.emailDay = today;
    state.emailsToday = 0;
  }

  if (failures.length === 0) {
    if (state.wasDown) {
      const msgHtml = [
        `✅ <b>RECOVERED</b> · <code>uptime</code>`,
        ``,
        `All NŪR checks are healthy again.`,
        ...results.map((r) => `• ${escapeHtml(r.name)}: OK (${r.ms}ms)`),
      ].join("\n");
      await sendTelegram(env, msgHtml);
      if (state.emailsToday < dailyEmailCap) {
        const sent = await sendResend(
          env,
          "[NŪR] RECOVERED — site & backend are back online",
          `<p>All NŪR uptime checks are healthy again:</p><ul>${results
            .map((r) => `<li>${escapeHtml(r.name)}: OK (${r.ms}ms)</li>`)
            .join("")}</ul>`,
        );
        if (sent) state.emailsToday++;
      }
    }
    state.consecutiveFailures = 0;
    state.wasDown = false;
    await saveState(env, state);
    return { ok: true, results, alerted: false };
  }

  state.consecutiveFailures = (state.consecutiveFailures || 0) + 1;
  const confirmedDown = env.UPTIME_STATE ? state.consecutiveFailures >= 2 : true;
  const pastCooldown = nowMs - (state.lastAlertMs || 0) >= cooldownMs;
  let alerted = false;

  if (confirmedDown && (!state.wasDown || pastCooldown)) {
    const failList = failures.map((f) => `• <b>${escapeHtml(f.name)}</b>: ${escapeHtml(f.reason)} (${f.ms}ms)`).join("\n");
    const tgHtml = [
      `🚨 <b>CRITICAL · SITE / BACKEND DOWN</b>`,
      ``,
      failList,
      ``,
      `Consecutive failures: ${state.consecutiveFailures}`,
      `<a href="https://nurislamicai.app/admin">Open NŪR Admin</a>`,
    ].join("\n");
    const tgOk = await sendTelegram(env, tgHtml);
    alerted = tgOk;

    if (state.emailsToday < dailyEmailCap) {
      const emailHtml = `<h2>NŪR Uptime Alert</h2><p>One or more external health checks failed (${state.consecutiveFailures} consecutive run(s)):</p><ul>${failures
        .map((f) => `<li><strong>${escapeHtml(f.name)}</strong>: ${escapeHtml(f.reason)} (${f.ms}ms)</li>`)
        .join("")}</ul><p><a href="https://nurislamicai.app/admin">Open NŪR Admin</a></p>`;
      const emailOk = await sendResend(
        env,
        `[NŪR DOWN] ${failures.map((f) => f.name).join(", ")}`,
        emailHtml,
      );
      if (emailOk) {
        state.emailsToday++;
        alerted = true;
      }
    }

    state.wasDown = true;
    state.lastAlertMs = nowMs;
  }

  await saveState(env, state);
  return { ok: false, results, failures, alerted, consecutiveFailures: state.consecutiveFailures };
}

export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(evaluate(env));
  },
  // Manual health check endpoint (returns JSON summary, no secrets exposed).
  async fetch(_req, env) {
    const res = await Promise.all(CHECKS.map(runCheck));
    const ok = res.every((r) => r.ok);
    return new Response(JSON.stringify({ ok, checks: res }), {
      status: ok ? 200 : 503,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
  },
};
