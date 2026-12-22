// errorLogger.js
// Unified, loop-safe, PII-scrubbed browser error logger + stale-chunk recovery for NŪR.
// Writes to the existing public.error_log table (no parallel logging system).

import { lazy } from "react";

const SUPABASE_URL = "https://dvcuisgpptxhjgiasqlp.supabase.co";
const SUPABASE_ANON =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2Y3Vpc2dwcHR4aGpnaWFzcWxwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzEzMTMsImV4cCI6MjA5MzIwNzMxM30.18-UGma8qHkfxcllgvnWY4QwXojL_ewvc983o_mciQg";

export const APP_VERSION = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";

const KNOWN_PAGE_HASHES = new Set([
  "chat",
  "quran",
  "hadith",
  "profile",
  "bookmarks",
  "qibla",
  "calendar",
  "recent",
  "getpro",
  "support",
  "about",
  "prayers",
  "feedback",
  "privacy",
  "terms",
]);

const CHUNK_RELOAD_KEY = "nur_chunk_reload_at";
const CHUNK_RELOAD_WINDOW_MS = 30_000;
const MAX_LOGS_PER_SESSION = 25;
const DEDUPE_WINDOW_MS = 60_000;

let _inLogger = false;
let _handlersInstalled = false;
let _sessionLogs = 0;
const _recentFingerprints = new Map();

function getDeviceId() {
  try {
    return localStorage.getItem("nur_device_id") || "unknown";
  } catch {
    return "unknown";
  }
}

function getLocalDate() {
  try {
    return new Date().toLocaleDateString("en-CA");
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function getCurrentPage() {
  try {
    const pathname = (window.location.pathname || "/").replace(/\/+$/, "") || "/";
    const rawHash = (window.location.hash || "").replace(/^#/, "").split("?")[0].trim().toLowerCase();
    if (rawHash && KNOWN_PAGE_HASHES.has(rawHash)) {
      return `${pathname}#${rawHash}`.slice(0, 120);
    }
    return pathname.slice(0, 120);
  } catch {
    return "/";
  }
}

// Strip secrets, tokens, emails, payment details, and URL query strings.
export function sanitizeText(input, maxLen = 500) {
  let s = String(input ?? "");
  if (!s) return "";
  // Redact URL query strings and non-whitelisted fragments.
  s = s.replace(/(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>#]*/gi, "$1");
  s = s.replace(/(https?:\/\/[^\s"'<>?#]+)#[^\s"'<>]*/gi, "$1");
  // Redact emails.
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]");
  // Redact JWTs, Bearer tokens, known API key prefixes.
  s = s.replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[jwt]");
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]");
  s = s.replace(/\b(sk|gsk|re|rzp|pk|rk|ls|whsec|ghp|gho|pat|sb_secret)[_-][A-Za-z0-9_-]{8,}/gi, "[key]");
  s = s.replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|authorization|x-device-key|x-cron-secret|x-nur-secret)\s*[:=]\s*["']?[^\s"',;&)]+/gi, "$1=[redacted]");
  // Redact card-like digit runs (13-19 digits, optional spaces/hyphens).
  s = s.replace(/\b(?:\d[ -]*?){13,19}\b/g, "[card]");
  // Redact potential UPI handles (word@bank).
  s = s.replace(/\b[a-zA-Z0-9._-]{2,}@(okaxis|okhdfcbank|okicici|oksbi|ybl|ibl|axl|paytm|upi|apl)\b/gi, "[upi]");
  return s.slice(0, maxLen);
}

const SENSITIVE_META_KEY_RE =
  /(email|password|token|secret|key|auth|cookie|query|question|prompt|message|reply|content|card|cvv|pan|upi|payment|billing|address|phone|license|unlock)/i;

function sanitizeMeta(meta) {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const out = {};
  let count = 0;
  for (const [k, v] of Object.entries(meta)) {
    if (count >= 12) break;
    const key = String(k).slice(0, 40);
    if (SENSITIVE_META_KEY_RE.test(key)) continue;
    if (typeof v === "boolean" || typeof v === "number") {
      if (typeof v === "number" && !Number.isFinite(v)) continue;
      out[key] = v;
      count++;
    } else if (typeof v === "string") {
      out[key] = sanitizeText(v, 160);
      count++;
    }
  }
  return out;
}

// Normalize message into a stable fingerprint (strips build hashes, UUIDs, numbers).
export function computeFingerprint(source, context, message) {
  const norm = sanitizeText(message, 240)
    .toLowerCase()
    // Strip Vite asset build hashes (e.g. GetProPage-Bpr8hI8I.js -> GetProPage-<hash>.js)
    .replace(/\/assets\/([a-z0-9_.-]+?)-[a-z0-9_-]{6,}\.(js|css|mjs)/gi, "/assets/$1-<hash>.$2")
    .replace(/\b([a-z0-9]+)-[a-z0-9_-]{8}\.(js|css|mjs)\b/gi, "$1-<hash>.$2")
    // Strip UUIDs
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
    // Strip long hex strings / ids
    .replace(/\b[0-9a-f]{10,}\b/gi, "<hex>")
    // Strip standalone numbers
    .replace(/\b\d+\b/g, "<n>")
    // Strip origins
    .replace(/https?:\/\/[^/\s]+/gi, "<host>")
    .replace(/\s+/g, " ")
    .trim();

  const ctx = String(context || "unknown").toLowerCase().replace(/[^a-z0-9_:/-]/g, "").slice(0, 40);
  const src = String(source || "browser").toLowerCase().replace(/[^a-z]/g, "").slice(0, 16);
  return `${src}:${ctx}:${norm}`.slice(0, 160);
}

export function isChunkLoadError(err) {
  const msg = String(err?.message ?? err ?? "");
  return (
    /failed to fetch dynamically imported module/i.test(msg) ||
    /importing a module script failed/i.test(msg) ||
    /loading chunk [\w-]+ failed/i.test(msg) ||
    /error loading dynamically imported module/i.test(msg) ||
    /expected a javascript module script/i.test(msg) ||
    /mime type.*text\/html/i.test(msg)
  );
}

export function clearChunkReloadGuard() {
  try {
    sessionStorage.removeItem(CHUNK_RELOAD_KEY);
  } catch {}
}

// Performs AT MOST ONE automatic reload per window to recover from stale post-deploy chunks.
export function tryReloadOnceForChunkError(context = "chunk_reload") {
  try {
    const last = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || "0");
    if (last && Date.now() - last < CHUNK_RELOAD_WINDOW_MS) {
      return false;
    }
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
    reportError("Reloading once after stale app chunk detected", {
      context,
      severity: "warning",
      meta: { action: "auto_reload" },
    });
    // Small delay so the best-effort beacon/fetch can leave the page before navigation.
    setTimeout(() => {
      try {
        window.location.reload();
      } catch {}
    }, 120);
    return true;
  } catch {
    return false;
  }
}

function shouldSkipSelf(msg, stack) {
  const hay = `${msg}\n${stack}`;
  return (
    hay.includes("/rest/v1/error_log") ||
    hay.includes("/rest/v1/events") ||
    hay.includes("/functions/v1/error-alert") ||
    hay.includes("/functions/v1/admin-api")
  );
}

export function reportError(errorOrMessage, options = {}) {
  if (_inLogger) return;
  _inLogger = true;
  try {
    if (_sessionLogs >= MAX_LOGS_PER_SESSION) return;

    const context = String(options.context || "app").slice(0, 100);
    const severity = options.severity === "warning" ? "warning" : "error";
    const page = sanitizeText(options.page || getCurrentPage(), 120);

    const rawMsg =
      typeof errorOrMessage === "string"
        ? errorOrMessage
        : errorOrMessage?.message || errorOrMessage?.reason?.message || String(errorOrMessage || "Unknown error");
    const rawStack =
      options.stack ??
      (errorOrMessage && typeof errorOrMessage === "object"
        ? errorOrMessage.stack || errorOrMessage.reason?.stack || ""
        : "");

    if (shouldSkipSelf(rawMsg, rawStack)) return;

    const message = sanitizeText(rawMsg || "Unknown error", 500);
    const stack = rawStack ? sanitizeText(rawStack, 1000) : null;
    const fingerprint = computeFingerprint("browser", context, message);

    const now = Date.now();
    const lastSent = _recentFingerprints.get(fingerprint) || 0;
    if (now - lastSent < DEDUPE_WINDOW_MS) return;
    _recentFingerprints.set(fingerprint, now);
    if (_recentFingerprints.size > 100) {
      const firstKey = _recentFingerprints.keys().next().value;
      if (firstKey) _recentFingerprints.delete(firstKey);
    }

    _sessionLogs++;

    const payload = {
      device_id: getDeviceId(),
      message,
      context,
      stack,
      local_date: getLocalDate(),
      source: "browser",
      severity,
      fingerprint,
      page,
      app_version: APP_VERSION,
      meta: sanitizeMeta(options.meta),
    };

    const body = JSON.stringify(payload);
    fetch(`${SUPABASE_URL}/rest/v1/error_log`, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON,
        Authorization: `Bearer ${SUPABASE_ANON}`,
        Prefer: "return=minimal",
      },
      body,
    }).catch(() => {});
  } catch {
    // Logger must never break the app.
  } finally {
    _inLogger = false;
  }
}

export function logApiFailure(context, info = {}) {
  const status = typeof info.status === "number" ? info.status : undefined;
  const endpoint = sanitizeText(info.endpoint || "api", 80);
  const detail = sanitizeText(info.error?.message || info.message || "", 200);
  const msg = status ? `${endpoint} failed (${status})${detail ? `: ${detail}` : ""}` : `${endpoint} failed${detail ? `: ${detail}` : ""}`;
  reportError(msg, {
    context,
    severity: status && status >= 400 && status < 500 ? "warning" : "error",
    stack: info.error?.stack || "",
    meta: {
      endpoint,
      status: status ?? -1,
    },
  });
}

// Wraps React.lazy imports so stale post-deploy chunks trigger one safe reload
// and any persistent failure reaches the ErrorBoundary cleanly.
export function lazyWithRetry(factory, chunkName = "page") {
  return lazy(() =>
    factory().catch((err) => {
      if (isChunkLoadError(err)) {
        const reloading = tryReloadOnceForChunkError(`lazy_${chunkName}`);
        if (reloading) {
          // Hold suspense briefly while the browser reloads instead of flashing an error screen.
          return new Promise(() => {});
        }
        reportError(err, {
          context: `lazy_failed_${chunkName}`,
          severity: "error",
          meta: { chunk: chunkName, reloaded_already: true },
        });
      }
      throw err;
    })
  );
}

export function installGlobalErrorHandlers() {
  if (_handlersInstalled || typeof window === "undefined") return;
  _handlersInstalled = true;

  // Phase 0: handle Vite dynamic-import preload failures (stale chunks after a deploy).
  window.addEventListener("vite:preloadError", (event) => {
    try {
      const payload = event?.payload;
      const reloading = tryReloadOnceForChunkError("vite_preload");
      if (reloading) {
        event.preventDefault();
        return;
      }
      reportError(payload || "Vite preload error after reload", {
        context: "vite_preload_failed",
        severity: "error",
        meta: { reloaded_already: true },
      });
    } catch {}
  });

  window.addEventListener("error", (event) => {
    try {
      // Skip noise from missing external resources like third-party images/fonts with no error object.
      const errObj = event?.error;
      const msg = event?.message || errObj?.message || "";
      if (!msg && !errObj) return;

      if (isChunkLoadError(errObj || msg)) {
        const reloading = tryReloadOnceForChunkError("window_error_chunk");
        if (reloading) return;
      }

      const loc = event?.filename ? ` (${sanitizeText(event.filename, 120)}:${event.lineno || 0}:${event.colno || 0})` : "";
      reportError(errObj || `${msg}${loc}`, {
        context: "global",
        stack: errObj?.stack || (loc ? `at${loc}` : ""),
      });
    } catch {}
  });

  window.addEventListener("unhandledrejection", (event) => {
    try {
      const reason = event?.reason;
      const msg = typeof reason === "string" ? reason : reason?.message || "Unhandled promise rejection";
      if (isChunkLoadError(reason || msg)) {
        const reloading = tryReloadOnceForChunkError("unhandled_chunk");
        if (reloading) return;
      }
      reportError(reason || msg, {
        context: "promise",
        stack: reason && typeof reason === "object" ? reason.stack || "" : "",
      });
    } catch {}
  });
}
