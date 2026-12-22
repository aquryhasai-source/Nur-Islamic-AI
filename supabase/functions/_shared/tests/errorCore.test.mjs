// Run: node --experimental-strip-types --test supabase/functions/_shared/tests/errorCore.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFingerprint,
  escapeHtml,
  evaluateCriticalEmail,
  evaluateTelegramAlert,
  formatTelegramAlertHtml,
  sanitizeMeta,
  sanitizeText,
  timingSafeEqualStr,
} from "../errorCore.ts";

test("fingerprint collapses Vite build hashes from real GetProPage errors", () => {
  const fp1 = computeFingerprint(
    "browser",
    "global",
    "Uncaught TypeError: Failed to fetch dynamically imported module: https://nurislamicai.app/assets/GetProPage-DoN-G4H4.js",
  );
  const fp2 = computeFingerprint(
    "browser",
    "global",
    "Uncaught TypeError: Failed to fetch dynamically imported module: https://nurislamicai.app/assets/GetProPage-Bpr8hI8I.js",
  );
  assert.equal(fp1, fp2);
  assert.match(fp1, /getpropage-<hash>\.js/);
});

test("fingerprint strips UUIDs, hex IDs, and numbers", () => {
  const a = computeFingerprint("edge", "webhook", "Order 12345 failed for 550e8400-e29b-41d4-a716-446655440000");
  const b = computeFingerprint("edge", "webhook", "Order 99999 failed for 111e8400-e29b-41d4-a716-446655449999");
  assert.equal(a, b);
});

test("sanitizeText strips query strings, emails, API keys, JWTs, cards, and UPI", () => {
  const raw =
    "Call https://nurislamicai.app/api?secret=abc&foo=1 by user@example.com with Bearer eyJhbGciOiJIUzI1NiJ9.abcdefghij.klmnopqrst sk-1234567890abcdef card 4111-1111-1111-1111 upi name@okicici";
  const clean = sanitizeText(raw, 500);
  assert.ok(!clean.includes("?secret=abc"));
  assert.ok(!clean.includes("user@example.com"));
  assert.ok(!clean.includes("eyJhbGciOiJIUzI1NiJ9"));
  assert.ok(!clean.includes("sk-1234567890abcdef"));
  assert.ok(!clean.includes("4111-1111-1111-1111"));
  assert.ok(!clean.includes("name@okicici"));
  assert.ok(clean.includes("[email]"));
  assert.ok(clean.includes("[card]"));
  assert.ok(clean.includes("[upi]"));
});

test("sanitizeMeta drops sensitive keys", () => {
  const meta = sanitizeMeta({
    status: 500,
    model: "gpt-oss-120b",
    email: "secret@example.com",
    question: "private user question",
    token: "abc",
    payment_id: "pay_123",
  });
  assert.deepEqual(meta, { status: 500, model: "gpt-oss-120b" });
});

test("escapeHtml escapes Telegram HTML injection", () => {
  assert.equal(
    escapeHtml('<script>alert("xss")</script> & \'test\''),
    "&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt; &amp; &#39;test&#39;",
  );
});

test("evaluateTelegramAlert handles new, cooldown, cap, ignored, and reopen", () => {
  const now = 10_000_000;
  assert.equal(
    evaluateTelegramAlert({
      previousStatus: null,
      lastAlertedAt: null,
      hourlyCount: 0,
      hourlyCap: 15,
      cooldownMs: 1_800_000,
      nowMs: now,
      severity: "error",
    }).send,
    true,
  );
  assert.equal(
    evaluateTelegramAlert({
      previousStatus: "open",
      lastAlertedAt: new Date(now - 60_000).toISOString(),
      hourlyCount: 1,
      hourlyCap: 15,
      cooldownMs: 1_800_000,
      nowMs: now,
      severity: "error",
    }).send,
    false,
  );
  assert.equal(
    evaluateTelegramAlert({
      previousStatus: "open",
      lastAlertedAt: null,
      hourlyCount: 15,
      hourlyCap: 15,
      cooldownMs: 1_800_000,
      nowMs: now,
      severity: "critical",
    }).reason,
    "hourly_cap",
  );
  assert.equal(
    evaluateTelegramAlert({
      previousStatus: "ignored",
      lastAlertedAt: null,
      hourlyCount: 0,
      hourlyCap: 15,
      cooldownMs: 1_800_000,
      nowMs: now,
      severity: "error",
    }).send,
    false,
  );
  const reopened = evaluateTelegramAlert({
    previousStatus: "fixed",
    lastAlertedAt: new Date(now - 60_000).toISOString(),
    hourlyCount: 2,
    hourlyCap: 15,
    cooldownMs: 1_800_000,
    nowMs: now,
    severity: "error",
  });
  assert.equal(reopened.send, true);
  assert.equal(reopened.reopened, true);
});

test("evaluateCriticalEmail enforces severity and daily cap", () => {
  const now = 10_000_000;
  assert.equal(
    evaluateCriticalEmail({
      severity: "error",
      lastEmailedAt: null,
      dailyCount: 0,
      dailyCap: 15,
      cooldownMs: 3_600_000,
      nowMs: now,
      previousStatus: null,
    }).send,
    false,
  );
  assert.equal(
    evaluateCriticalEmail({
      severity: "critical",
      lastEmailedAt: null,
      dailyCount: 15,
      dailyCap: 15,
      cooldownMs: 3_600_000,
      nowMs: now,
      previousStatus: null,
    }).send,
    false,
  );
  assert.equal(
    evaluateCriticalEmail({
      severity: "critical",
      lastEmailedAt: null,
      dailyCount: 2,
      dailyCap: 15,
      cooldownMs: 3_600_000,
      nowMs: now,
      previousStatus: null,
    }).send,
    true,
  );
});

test("formatTelegramAlertHtml escapes untrusted error text", () => {
  const html = formatTelegramAlertHtml({
    severity: "critical",
    source: "browser",
    message: "<b>boom</b>",
    page: "/app#getpro",
    count: 3,
    devicesAffected: 2,
    fingerprint: "browser:global:boom",
    reopened: true,
  });
  assert.ok(html.includes("REOPENED CRITICAL"));
  assert.ok(html.includes("&lt;b&gt;boom&lt;/b&gt;"));
  assert.ok(html.includes("https://nurislamicai.app/admin?fp="));
});

test("timingSafeEqualStr compares securely", () => {
  assert.equal(timingSafeEqualStr("abc123", "abc123"), true);
  assert.equal(timingSafeEqualStr("abc123", "abc124"), false);
  assert.equal(timingSafeEqualStr("abc", "abcd"), false);
  assert.equal(timingSafeEqualStr("", ""), false);
});
