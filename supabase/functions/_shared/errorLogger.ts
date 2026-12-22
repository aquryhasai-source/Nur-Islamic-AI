// _shared/errorLogger.ts
// Shared server-side error logger for all Supabase Edge Functions.
// Writes to public.error_log using service_role and triggers error-alert immediately.
// Never throws, never logs itself in a loop, and scrubs all sensitive data.

import {
  computeFingerprint,
  normalizeSeverity,
  normalizeSource,
  sanitizeMeta,
  sanitizeText,
  type ErrorSeverity,
  type ErrorSource,
} from "./errorCore.ts";

let _inLogger = false;
let _globalInstalled = false;

export interface ServerErrorOptions {
  source?: ErrorSource;
  context: string;
  severity?: ErrorSeverity;
  error?: unknown;
  message?: string;
  stack?: string;
  page?: string;
  deviceId?: string;
  appVersion?: string;
  meta?: Record<string, unknown>;
}

function getEnv(name: string): string {
  try {
    return Deno.env.get(name) ?? "";
  } catch {
    return "";
  }
}

export async function logServerError(opts: ServerErrorOptions): Promise<void> {
  if (_inLogger) return;
  _inLogger = true;
  try {
    const supabaseUrl = getEnv("SUPABASE_URL").replace(/\/+$/, "");
    const serviceKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !serviceKey) return;

    const source = normalizeSource(opts.source ?? "edge");
    const severity = normalizeSeverity(opts.severity ?? "error");
    const context = String(opts.context || "edge").slice(0, 100);

    const errObj = opts.error;
    const rawMsg =
      opts.message ??
      (errObj instanceof Error ? errObj.message : typeof errObj === "string" ? errObj : String(errObj ?? "Server error"));
    const rawStack =
      opts.stack ?? (errObj instanceof Error && errObj.stack ? errObj.stack : "");

    // Never recurse on logging/alerting endpoints.
    if (
      context.includes("error-alert") ||
      rawMsg.includes("/rest/v1/error_log") ||
      rawMsg.includes("/functions/v1/error-alert")
    ) {
      return;
    }

    const message = sanitizeText(rawMsg || "Server error", 500);
    const stack = rawStack ? sanitizeText(rawStack, 3500) : null;
    const page = sanitizeText(opts.page ?? context, 120);
    const deviceId = sanitizeText(opts.deviceId ?? "server", 80) || "server";
    const appVersion = sanitizeText(opts.appVersion ?? getEnv("DENO_DEPLOYMENT_ID").slice(0, 12) ?? "", 40) || null;
    const fingerprint = computeFingerprint(source, context, message);
    const localDate = new Date().toISOString().slice(0, 10);

    const insertRes = await fetch(`${supabaseUrl}/rest/v1/error_log`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        Prefer: "return=representation",
      },
      body: JSON.stringify({
        device_id: deviceId,
        message,
        context,
        stack,
        local_date: localDate,
        source,
        severity,
        fingerprint,
        page,
        app_version: appVersion,
        status: "open",
        meta: sanitizeMeta(opts.meta),
      }),
    });

    if (!insertRes.ok) {
      console.error("[errorLogger] insert failed:", insertRes.status);
      return;
    }

    const rows = await insertRes.json().catch(() => []);
    const rowId = Array.isArray(rows) ? rows[0]?.id : undefined;

    // Trigger immediate alert processing (fire-and-forget, never fails caller).
    if (rowId != null) {
      const alertPromise = fetch(`${supabaseUrl}/functions/v1/error-alert`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify({ mode: "process", error_id: rowId }),
      }).catch(() => {});

      const er = (globalThis as unknown as { EdgeRuntime?: { waitUntil?: (p: Promise<unknown>) => void } }).EdgeRuntime;
      if (er && typeof er.waitUntil === "function") {
        er.waitUntil(alertPromise);
      } else {
        await alertPromise;
      }
    }
  } catch (e) {
    console.error("[errorLogger] internal failure:", String(e));
  } finally {
    _inLogger = false;
  }
}

export function installEdgeGlobalHandlers(functionName: string): void {
  if (_globalInstalled) return;
  _globalInstalled = true;
  try {
    globalThis.addEventListener("unhandledrejection", (event: PromiseRejectionEvent) => {
      try {
        event.preventDefault();
        void logServerError({
          source: "edge",
          context: `${functionName}:unhandled`,
          severity: "error",
          error: event.reason,
          page: functionName,
        });
      } catch {}
    });
    globalThis.addEventListener("error", (event: ErrorEvent) => {
      try {
        void logServerError({
          source: "edge",
          context: `${functionName}:uncaught`,
          severity: "critical",
          error: event.error ?? event.message,
          page: functionName,
        });
      } catch {}
    });
  } catch {}
}
