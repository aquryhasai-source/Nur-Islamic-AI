// Pure Razorpay subscription creation helpers (Deno & Node compatible).

export const DEFAULT_PLAN_BY_REGION = {
  india: "plan_U88KuECGXK5mir",
  intl: "plan_U88KYqwvkzzv6U",
} as const;

export type CheckoutRegion = keyof typeof DEFAULT_PLAN_BY_REGION;

export const DEFAULT_TOTAL_COUNT = 120; // 10 years of monthly cycles

export function resolvePlanId(
  region: unknown,
  env: { indiaPlanId?: string; intlPlanId?: string } = {},
): { region: CheckoutRegion; planId: string } | null {
  if (region !== "india" && region !== "intl") return null;
  const planId = region === "india"
    ? (env.indiaPlanId?.trim() || DEFAULT_PLAN_BY_REGION.india)
    : (env.intlPlanId?.trim() || DEFAULT_PLAN_BY_REGION.intl);
  return { region, planId };
}

export function buildCreateSubscriptionBody(opts: {
  planId: string;
  region: CheckoutRegion;
  deviceId: string;
  totalCount?: number;
}) {
  return {
    plan_id: opts.planId,
    total_count: opts.totalCount ?? DEFAULT_TOTAL_COUNT,
    customer_notify: 1,
    notes: {
      device_id: opts.deviceId,
      region: opts.region,
    },
  };
}
