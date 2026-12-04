// Run: node --experimental-strip-types --test supabase/functions/nur-rp-webhook/tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PRO_PLANS,
  SUBSCRIPTION_LIFECYCLE_STATUS,
  buildSubscriptionUpdate,
  extractCustomerEmail,
  extractCustomerName,
  getAllowedPlanIds,
  toIsoFromUnixSeconds,
  validatePlanPayment,
  verifySignature,
} from "../subscription.ts";

test("getAllowedPlanIds defaults to India INR and International USD plans", () => {
  const ids = getAllowedPlanIds(undefined);
  assert.deepEqual(ids, ["plan_U88KuECGXK5mir", "plan_U88KYqwvkzzv6U"]);
  assert.deepEqual(getAllowedPlanIds("plan_a, plan_b "), ["plan_a", "plan_b"]);
  assert.equal(DEFAULT_PRO_PLANS.plan_U88KuECGXK5mir.currency, "INR");
  assert.equal(DEFAULT_PRO_PLANS.plan_U88KuECGXK5mir.minAmount, 9900);
  assert.equal(DEFAULT_PRO_PLANS.plan_U88KYqwvkzzv6U.currency, "USD");
  assert.equal(DEFAULT_PRO_PLANS.plan_U88KYqwvkzzv6U.minAmount, 299);
});

test("validatePlanPayment accepts valid INR ₹99 and USD $2.99 charges and rejects mismatches", () => {
  const allowed = getAllowedPlanIds(undefined);
  assert.equal(validatePlanPayment("plan_U88KuECGXK5mir", { status: "captured", currency: "INR", amount: 9900 }, allowed).ok, true);
  assert.equal(validatePlanPayment("plan_U88KYqwvkzzv6U", { status: "captured", currency: "USD", amount: 299 }, allowed).ok, true);
  assert.equal(validatePlanPayment("plan_U88KuECGXK5mir", undefined, allowed).ok, true);

  assert.deepEqual(validatePlanPayment("plan_other", { status: "captured", currency: "INR", amount: 9900 }, allowed), { ok: false, reason: "unknown_plan" });
  assert.deepEqual(validatePlanPayment("plan_U88KuECGXK5mir", { status: "failed", currency: "INR", amount: 9900 }, allowed), { ok: false, reason: "payment_status:failed" });
  assert.deepEqual(validatePlanPayment("plan_U88KuECGXK5mir", { status: "captured", currency: "USD", amount: 9900 }, allowed), { ok: false, reason: "currency_mismatch:USD" });
  assert.deepEqual(validatePlanPayment("plan_U88KYqwvkzzv6U", { status: "captured", currency: "USD", amount: 100 }, allowed), { ok: false, reason: "amount_too_low:100" });
});

test("extractCustomerEmail and extractCustomerName check payment, subscription, and invoice entities", () => {
  assert.equal(extractCustomerEmail({ payload: { payment: { entity: { email: " user@example.com " } } } }), "user@example.com");
  assert.equal(extractCustomerEmail({ payload: { subscription: { entity: { notes: { email: "note@example.com" } } } } }), "note@example.com");
  assert.equal(extractCustomerEmail({ payload: { subscription: { entity: { id: "sub_1" } } } }), undefined);
  assert.equal(extractCustomerName({ payload: { invoice: { entity: { customer_details: { name: "Amina" } } } } }), "Amina");
});

test("buildSubscriptionUpdate converts Unix seconds and maps lifecycle events to DB statuses", () => {
  assert.equal(toIsoFromUnixSeconds(1700000000), "2023-11-14T22:13:20.000Z");
  assert.equal(toIsoFromUnixSeconds(null), null);

  const patch = buildSubscriptionUpdate({ current_start: 1700000000, current_end: 1702592000 }, "active", "2026-01-01T00:00:00.000Z");
  assert.deepEqual(patch, {
    status: "active",
    updated_at: "2026-01-01T00:00:00.000Z",
    current_period_start: "2023-11-14T22:13:20.000Z",
    current_period_end: "2023-12-14T22:13:20.000Z",
  });

  assert.equal(SUBSCRIPTION_LIFECYCLE_STATUS["subscription.pending"], "past_due");
  assert.equal(SUBSCRIPTION_LIFECYCLE_STATUS["subscription.halted"], "halted");
  assert.equal(SUBSCRIPTION_LIFECYCLE_STATUS["subscription.cancelled"], "cancelled");
  assert.equal(SUBSCRIPTION_LIFECYCLE_STATUS["subscription.completed"], "expired");
});

test("verifySignature validates HMAC-SHA256 hex signature and fails closed", async () => {
  const secret = "test_secret_123";
  const body = JSON.stringify({ event: "subscription.charged" });
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
  const sig = Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, "0")).join("");

  assert.equal(await verifySignature(body, sig, secret), true);
  assert.equal(await verifySignature(body, "bad", secret), false);
  assert.equal(await verifySignature(body, sig, ""), false);
});
