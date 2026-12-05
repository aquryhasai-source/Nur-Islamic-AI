// Run: node --experimental-strip-types --test supabase/functions/nur-proxy/tests/proAccess.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { isSubscriptionActive } from "../proAccess.ts";

const NOW = new Date("2026-12-06T00:00:00.000Z");
const FUTURE = "2026-12-20T00:00:00.000Z";
const PAST = "2026-11-20T00:00:00.000Z";

test("legacy lifetime licenses without a subscription row remain active", () => {
  assert.equal(isSubscriptionActive(undefined, NOW), true);
  assert.equal(isSubscriptionActive(null, NOW), true);
});

test("active subscriptions require unexpired period end when set", () => {
  assert.equal(isSubscriptionActive({ status: "active", current_period_end: FUTURE }, NOW), true);
  assert.equal(isSubscriptionActive({ status: "active", current_period_end: null }, NOW), true);
  assert.equal(isSubscriptionActive({ status: "active", current_period_end: PAST }, NOW), false);
});

test("cancelled subscriptions stay valid only until current_period_end", () => {
  assert.equal(isSubscriptionActive({ status: "cancelled", current_period_end: FUTURE }, NOW), true);
  assert.equal(isSubscriptionActive({ status: "cancelled", current_period_end: PAST }, NOW), false);
  assert.equal(isSubscriptionActive({ status: "cancelled", current_period_end: null }, NOW), false);
});

test("past_due, halted, and expired subscriptions deny Pro access", () => {
  assert.equal(isSubscriptionActive({ status: "past_due", current_period_end: FUTURE }, NOW), false);
  assert.equal(isSubscriptionActive({ status: "halted", current_period_end: FUTURE }, NOW), false);
  assert.equal(isSubscriptionActive({ status: "expired", current_period_end: FUTURE }, NOW), false);
});
