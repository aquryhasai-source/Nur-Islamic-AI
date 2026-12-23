// Run: node --experimental-strip-types --test supabase/functions/_shared/tests/errorCore.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  computeFingerprint,
  countTelegramByBucket,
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
      severity: "error",
    }).reason,
    "hourly_cap",
  );
  // Critical errors bypass the hourly cap...
  assert.equal(
    evaluateTelegramAlert({
      previousStatus: "open",
      lastAlertedAt: null,
      hourlyCount: 15,
      hourlyCap: 15,
      cooldownMs: 1_800_000,
      nowMs: now,
      severity: "critical",
    }).send,
    true,
  );
  // ...but still keep the per-error cooldown.
  assert.equal(
    evaluateTelegramAlert({
      previousStatus: "open",
      lastAlertedAt: new Date(now - 60_000).toISOString(),
      hourlyCount: 15,
      hourlyCap: 15,
      cooldownMs: 1_800_000,
      nowMs: now,
      severity: "critical",
    }).reason,
    "cooldown",
  );
  assert.equal(
    evaluateTelegramAlert({
      previousStatus: "open",
      lastAlertedAt: new Date(now - 2_000_000).toISOString(),
      hourlyCount: 15,
      hourlyCap: 15,
      cooldownMs: 1_800_000,
      nowMs: now,
      severity: "critical",
    }).send,
    true,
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

test("after 16 browser errors in an hour, browser is capped while server and critical still alert", () => {
  const now = 10_000_000;
  const hourlyCap = 15;
  const cooldownMs = 1_800_000;
  const dispatchLog = [];

  // Simulate 16 distinct browser errors arriving in the same hour.
  let browserSent = 0;
  let browserBlocked = 0;
  for (let i = 0; i < 16; i++) {
    const decision = evaluateTelegramAlert({
      previousStatus: null,
      lastAlertedAt: null,
      hourlyCount: countTelegramByBucket(dispatchLog, "browser"),
      hourlyCap,
      cooldownMs,
      nowMs: now + i * 1000,
      severity: "error",
    });
    if (decision.send) {
      browserSent++;
      dispatchLog.push({ meta: { source: "browser", severity: "error" } });
    } else {
      assert.equal(decision.reason, "hourly_cap");
      browserBlocked++;
    }
  }
  assert.equal(browserSent, 15);
  assert.equal(browserBlocked, 1);

  // A new server error must still alert (0 in non-browser bucket).
  const serverDecision = evaluateTelegramAlert({
    previousStatus: null,
    lastAlertedAt: null,
    hourlyCount: countTelegramByBucket(dispatchLog, "edge"),
    hourlyCap,
    cooldownMs,
    nowMs: now + 20_000,
    severity: "error",
  });
  assert.equal(serverDecision.send, true);
  dispatchLog.push({ meta: { source: "edge", severity: "error" } });

  // A critical error must still alert even if its own bucket is also full.
  for (let i = 0; i < 15; i++) {
    dispatchLog.push({ meta: { source: "edge", severity: "error" } });
  }
  assert.ok(countTelegramByBucket(dispatchLog, "edge") >= hourlyCap);
  const criticalDecision = evaluateTelegramAlert({
    previousStatus: null,
    lastAlertedAt: null,
    hourlyCount: countTelegramByBucket(dispatchLog, "edge"),
    hourlyCap,
    cooldownMs,
    nowMs: now + 30_000,
    severity: "critical",
  });
  assert.equal(criticalDecision.send, true);

  // Repeated critical error within cooldown is still suppressed.
  const criticalRepeat = evaluateTelegramAlert({
    previousStatus: "open",
    lastAlertedAt: new Date(now + 30_000).toISOString(),
    hourlyCount: countTelegramByBucket(dispatchLog, "edge"),
    hourlyCap,
    cooldownMs,
    nowMs: now + 60_000,
    severity: "critical",
  });
  assert.equal(criticalRepeat.send, false);
  assert.equal(criticalRepeat.reason, "cooldown");
});

test("timingSafeEqualStr compares securely", () => {
  assert.equal(timingSafeEqualStr("abc123", "abc123"), true);
  assert.equal(timingSafeEqualStr("abc123", "abc124"), false);
  assert.equal(timingSafeEqualStr("abc", "abcd"), false);
  assert.equal(timingSafeEqualStr("", ""), false);
});
