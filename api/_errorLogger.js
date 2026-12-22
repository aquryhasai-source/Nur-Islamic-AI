// api/_errorLogger.js
// Shared server-side error reporter for Vercel Functions (both Edge and Node runtimes).
// Sends sanitized errors to Supabase error-alert using the existing NUR_INTERNAL_SECRET
// (no extra service role key needed in Vercel). Never throws.

const ERROR_ALERT_URL = "https://dvcuisgpptxhjgiasqlp.supabase.co/functions/v1/error-alert";

function sanitize(input, maxLen = 500) {
  return String(input ?? "")
    .replace(/(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>#]*/gi, "$1")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]")
    .replace(/\b(sk|gsk|re|rzp|pk|rk|ls|whsec|ghp|sb_secret)[_-][A-Za-z0-9_-]{8,}/gi, "[key]")
    .slice(0, maxLen);
}

export async function logVercelError({ context, error, severity = "error", page, meta = {} }) {
  try {
    const secret = process.env.NUR_INTERNAL_SECRET || "";
    if (!secret) return;

    const message = sanitize(error instanceof Error ? error.message : String(error || "Vercel error"), 500);
    const stack = error instanceof Error && error.stack ? sanitize(error.stack, 3000) : null;
    const appVersion = String(process.env.VERCEL_GIT_COMMIT_SHA || "").slice(0, 12) || null;

    const safeMeta = {};
    for (const [k, v] of Object.entries(meta || {}).slice(0, 10)) {
      if (/(email|token|secret|key|auth|query|question|payment|card)/i.test(k)) continue;
      if (typeof v === "string") safeMeta[k.slice(0, 40)] = sanitize(v, 160);
      else if (typeof v === "number" || typeof v === "boolean") safeMeta[k.slice(0, 40)] = v;
    }

    await fetch(ERROR_ALERT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-nur-secret": secret,
      },
      body: JSON.stringify({
        mode: "report",
        source: "vercel",
        severity,
        context: String(context || "vercel").slice(0, 100),
        page: String(page || context || "vercel").slice(0, 120),
        message,
        stack,
        app_version: appVersion,
        meta: safeMeta,
      }),
    });
  } catch {
    // Logger must never break the endpoint.
  }
}
