// _shared/errorCore.ts
// Pure TypeScript utilities for sanitizing, fingerprinting, escaping, and alert gating.
// Zero runtime globals so Node tests and Deno Edge Functions share the exact same logic.

export type ErrorSource = "browser" | "edge" | "vercel" | "cron" | "github" | "uptime" | "system";
export type ErrorSeverity = "warning" | "error" | "critical";
export type ErrorStatus = "open" | "fixed" | "ignored";

const VALID_SOURCES = new Set<string>(["browser", "edge", "vercel", "cron", "github", "uptime", "system"]);
const VALID_SEVERITIES = new Set<string>(["warning", "error", "critical"]);
const VALID_STATUSES = new Set<string>(["open", "fixed", "ignored"]);

export function normalizeSource(v: unknown): ErrorSource {
  const s = String(v ?? "browser").toLowerCase();
  return (VALID_SOURCES.has(s) ? s : "browser") as ErrorSource;
}

export function normalizeSeverity(v: unknown): ErrorSeverity {
  const s = String(v ?? "error").toLowerCase();
  return (VALID_SEVERITIES.has(s) ? s : "error") as ErrorSeverity;
}

export function normalizeStatus(v: unknown): ErrorStatus {
  const s = String(v ?? "open").toLowerCase();
  return (VALID_STATUSES.has(s) ? s : "open") as ErrorStatus;
}

// Escape untrusted text for Telegram HTML parse_mode and HTML emails.
export function escapeHtml(input: unknown): string {
  return String(input ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Strip API keys, tokens, URL query strings, emails, payment details, and secrets.
export function sanitizeText(input: unknown, maxLen = 500): string {
  let s = String(input ?? "");
  if (!s) return "";
  s = s.replace(/(https?:\/\/[^\s"'<>?#]+)\?[^\s"'<>#]*/gi, "$1");
  s = s.replace(/(https?:\/\/[^\s"'<>?#]+)#[^\s"'<>]*/gi, "$1");
  s = s.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]");
  s = s.replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, "[jwt]");
  s = s.replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer [redacted]");
  s = s.replace(/access_token=[^&\s"')\\]+/gi, "access_token=[redacted]");
  s = s.replace(/\b(sk|gsk|re|rzp|pk|rk|ls|whsec|ghp|gho|pat|sb_secret)[_-][A-Za-z0-9_-]{8,}/gi, "[key]");
  s = s.replace(
    /\b(api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|authorization|x-device-key|x-cron-secret|x-nur-secret|x-signature)\s*[:=]\s*["']?[^\s"',;&)]+/gi,
    "$1=[redacted]",
  );
  s = s.replace(/\b(?:\d[ -]*?){13,19}\b/g, "[card]");
  s = s.replace(/\b[a-zA-Z0-9._-]{2,}@(okaxis|okhdfcbank|okicici|oksbi|ybl|ibl|axl|paytm|upi|apl)\b/gi, "[upi]");
  return s.slice(0, maxLen);
}

const SENSITIVE_META_KEY_RE =
  /(email|password|token|secret|key|auth|cookie|query|question|prompt|message|reply|content|card|cvv|pan|upi|payment|billing|address|phone|license|unlock)/i;

export function sanitizeMeta(meta: unknown): Record<string, string | number | boolean> {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return {};
  const out: Record<string, string | number | boolean> = {};
  let count = 0;
  for (const [k, v] of Object.entries(meta as Record<string, unknown>)) {
    if (count >= 12) break;
    const key = String(k).slice(0, 40);
    if (SENSITIVE_META_KEY_RE.test(key)) continue;
    if (typeof v === "boolean") {
      out[key] = v;
      count++;
    } else if (typeof v === "number" && Number.isFinite(v)) {
      out[key] = v;
      count++;
    } else if (typeof v === "string") {
      out[key] = sanitizeText(v, 160);
      count++;
    }
  }
  return out;
}

// Group identical errors even when Vite build hashes, UUIDs, IDs, or numbers differ.
export function computeFingerprint(source: unknown, context: unknown, message: unknown): string {
  const norm = sanitizeText(message, 240)
    .toLowerCase()
    .replace(/\/assets\/([a-z0-9_.-]+?)-[a-z0-9_-]{6,}\.(js|css|mjs)/gi, "/assets/$1-<hash>.$2")
    .replace(/\b([a-z0-9]+)-[a-z0-9_-]{8}\.(js|css|mjs)\b/gi, "$1-<hash>.$2")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, "<uuid>")
    .replace(/\b[0-9a-f]{10,}\b/gi, "<hex>")
    .replace(/\b\d+\b/g, "<n>")
    .replace(/https?:\/\/[^/\s]+/gi, "<host>")
    .replace(/\s+/g, " ")
    .trim();

  const ctx = String(context || "unknown").toLowerCase().replace(/[^a-z0-9_:/-]/g, "").slice(0, 40);
  const src = normalizeSource(source);
  return `${src}:${ctx}:${norm}`.slice(0, 160);
}

export function timingSafeEqualStr(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export interface TelegramGateInput {
  previousStatus: ErrorStatus | null;
  lastAlertedAt: string | null;
  hourlyCount: number;
  hourlyCap: number;
  cooldownMs: number;
  nowMs: number;
  severity: ErrorSeverity;
}

export function countTelegramByBucket(
  rows: ReadonlyArray<{ meta?: Record<string, unknown> | null }>,
  source: ErrorSource,
): number {
  const isBrowser = source === "browser";
  let count = 0;
  for (const row of rows) {
    const rowSource = row?.meta?.source;
    const rowIsBrowser = rowSource === "browser";
    if (isBrowser ? rowIsBrowser : !rowIsBrowser) count++;
  }
  return count;
}

export function evaluateTelegramAlert(input: TelegramGateInput): {
  send: boolean;
  reopened: boolean;
  reason: string;
} {
  const { previousStatus, lastAlertedAt, hourlyCount, hourlyCap, cooldownMs, nowMs, severity } = input;
  if (previousStatus === "ignored") {
    return { send: false, reopened: false, reason: "ignored" };
  }
  // Critical alerts bypass the hourly cap but still honor the per-error cooldown below.
  if (severity !== "critical" && hourlyCount >= hourlyCap) {
    return { send: false, reopened: previousStatus === "fixed", reason: "hourly_cap" };
  }
  if (previousStatus === "fixed") {
    return { send: true, reopened: true, reason: "reopened" };
  }
  if (!lastAlertedAt) {
    return { send: true, reopened: false, reason: "new" };
  }
  const lastMs = Date.parse(lastAlertedAt);
  if (Number.isFinite(lastMs) && nowMs - lastMs >= cooldownMs) {
    return { send: true, reopened: false, reason: severity === "critical" ? "critical_repeat" : "cooldown_elapsed" };
  }
  return { send: false, reopened: false, reason: "cooldown" };
}

export interface EmailGateInput {
  severity: ErrorSeverity;
  lastEmailedAt: string | null;
  dailyCount: number;
  dailyCap: number;
  cooldownMs: number;
  nowMs: number;
  previousStatus: ErrorStatus | null;
}

export function evaluateCriticalEmail(input: EmailGateInput): { send: boolean; reason: string } {
  const { severity, lastEmailedAt, dailyCount, dailyCap, cooldownMs, nowMs, previousStatus } = input;
  if (severity !== "critical") return { send: false, reason: "not_critical" };
  if (previousStatus === "ignored") return { send: false, reason: "ignored" };
  if (dailyCount >= dailyCap) return { send: false, reason: "daily_cap" };
  if (!lastEmailedAt || previousStatus === "fixed") return { send: true, reason: "critical" };
  const lastMs = Date.parse(lastEmailedAt);
  if (Number.isFinite(lastMs) && nowMs - lastMs >= cooldownMs) {
    return { send: true, reason: "critical_repeat" };
  }
  return { send: false, reason: "email_cooldown" };
}

export interface TelegramAlertPayload {
  severity: ErrorSeverity;
  source: ErrorSource;
  message: string;
  page?: string | null;
  context?: string | null;
  count: number;
  devicesAffected: number;
  fingerprint: string;
  reopened?: boolean;
  adminBaseUrl?: string;
}

export function formatTelegramAlertHtml(info: TelegramAlertPayload): string {
  const badge =
    info.severity === "critical"
      ? "CRITICAL"
      : info.severity === "warning"
      ? "WARNING"
      : "ERROR";
  const prefix = info.reopened ? "REOPENED " : "";
  const icon = info.severity === "critical" ? "🚨" : info.severity === "warning" ? "⚠️" : "❗";
  const base = (info.adminBaseUrl || "https://nurislamicai.app/admin").replace(/\/+$/, "");
  const link = `${base}?fp=${encodeURIComponent(info.fingerprint)}`;

  const lines = [
    `${icon} <b>${prefix}${badge}</b> · <code>${escapeHtml(info.source)}</code>`,
    ``,
    `<b>Message:</b> ${escapeHtml(sanitizeText(info.message, 400))}`,
    info.page ? `<b>Page:</b> <code>${escapeHtml(sanitizeText(info.page, 120))}</code>` : null,
    info.context ? `<b>Context:</b> <code>${escapeHtml(sanitizeText(info.context, 100))}</code>` : null,
    `<b>Count:</b> ${Number(info.count) || 1} · <b>Devices:</b> ${Number(info.devicesAffected) || 0}`,
    ``,
    `<a href="${escapeHtml(link)}">Open in NŪR Admin</a>`,
  ].filter((l) => l !== null);

  return lines.join("\n");
}
