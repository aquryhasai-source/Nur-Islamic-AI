// Run: node --experimental-strip-types --test supabase/functions/create-subscription/tests/*.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PLAN_BY_REGION,
  DEFAULT_TOTAL_COUNT,
  buildCreateSubscriptionBody,
  resolvePlanId,
} from "../planConfig.ts";

test("resolvePlanId maps india and intl to default live plan IDs and allows env overrides", () => {
  assert.deepEqual(resolvePlanId("india"), { region: "india", planId: DEFAULT_PLAN_BY_REGION.india });
  assert.deepEqual(resolvePlanId("intl"), { region: "intl", planId: DEFAULT_PLAN_BY_REGION.intl });
  assert.deepEqual(
    resolvePlanId("india", { indiaPlanId: " plan_test_in " }),
    { region: "india", planId: "plan_test_in" },
  );
  assert.deepEqual(
    resolvePlanId("intl", { intlPlanId: "plan_test_intl" }),
    { region: "intl", planId: "plan_test_intl" },
  );
});

test("resolvePlanId rejects arbitrary regions or plan IDs", () => {
  assert.equal(resolvePlanId("free"), null);
  assert.equal(resolvePlanId("plan_U88KuECGXK5mir"), null);
  assert.equal(resolvePlanId(undefined), null);
});

test("buildCreateSubscriptionBody constructs expected Razorpay subscription payload", () => {
  assert.deepEqual(
    buildCreateSubscriptionBody({ planId: "plan_U88KuECGXK5mir", region: "india", deviceId: "dev_123" }),
    {
      plan_id: "plan_U88KuECGXK5mir",
      total_count: DEFAULT_TOTAL_COUNT,
      customer_notify: 1,
      notes: { device_id: "dev_123", region: "india" },
    },
  );
});
