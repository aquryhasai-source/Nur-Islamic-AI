// Pure Razorpay subscription & webhook helpers (Deno & Node compatible).

export interface PlanSpec {
  currency: "INR" | "USD";
  minAmount: number; // smallest currency unit (paise / cents)
  billingPeriod: "monthly" | "annual";
  label: string;
}

export const DEFAULT_PRO_PLANS: Record<string, PlanSpec> = {
  plan_U88KuECGXK5mir: {
    currency: "INR",
    minAmount: 9900,
    billingPeriod: "monthly",
    label: "India Monthly (₹99)",
  },
  plan_U88KYqwvkzzv6U: {
    currency: "USD",
    minAmount: 299,
    billingPeriod: "monthly",
    label: "International Monthly ($2.99)",
  },
};

export type SubscriptionStatus = "active" | "past_due" | "halted" | "cancelled" | "expired";

export const SUBSCRIPTION_LIFECYCLE_STATUS: Record<string, SubscriptionStatus> = {
  "subscription.pending": "past_due",
  "subscription.halted": "halted",
  "subscription.paused": "halted",
  "subscription.resumed": "active",
  "subscription.cancelled": "cancelled",
  "subscription.completed": "expired",
  "subscription.expired": "expired",
};

export function parseCsvEnv(raw: string | undefined): string[] {
  return (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

export function getAllowedPlanIds(rawEnv: string | undefined): string[] {
  const fromEnv = parseCsvEnv(rawEnv);
  return fromEnv.length > 0 ? fromEnv : Object.keys(DEFAULT_PRO_PLANS);
}

export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  if (x.length !== y.length) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

export async function verifySignature(body: string, signature: string, secret: string): Promise<boolean> {
  if (!secret || !signature) return false; // fail closed
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(body));
    const hex = Array.from(new Uint8Array(mac)).map((b) => b.toString(16).padStart(2, "0")).join("");
    return timingSafeEqual(hex, signature);
  } catch {
    return false;
  }
}

export function toIsoFromUnixSeconds(sec: unknown): string | null {
  if (typeof sec !== "number" || !Number.isFinite(sec) || sec <= 0) return null;
  return new Date(sec * 1000).toISOString();
}

export function extractCustomerEmail(payload: any): string | undefined {
  const candidates = [
    payload?.payload?.payment?.entity?.email,
    payload?.payload?.subscription?.entity?.customer_email,
    payload?.payload?.subscription?.entity?.notes?.email,
    payload?.payload?.invoice?.entity?.customer_details?.email,
    payload?.payload?.payment_link?.entity?.customer?.email,
  ];
  for (const c of candidates) {
    if (typeof c === "string") {
      const trimmed = c.trim();
      if (trimmed.includes("@")) return trimmed;
    }
  }
  return undefined;
}

export function extractCustomerName(payload: any): string {
  const candidates = [
    payload?.payload?.payment?.entity?.notes?.name,
    payload?.payload?.subscription?.entity?.notes?.name,
    payload?.payload?.invoice?.entity?.customer_details?.name,
    payload?.payload?.payment_link?.entity?.customer?.name,
  ];
  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) return c.trim();
  }
  return "";
}

export function validatePlanPayment(
  planId: string | undefined,
  payment: any,
  allowedPlanIds: string[],
): { ok: true; spec?: PlanSpec } | { ok: false; reason: string } {
  if (!planId || !allowedPlanIds.includes(planId)) {
    return { ok: false, reason: "unknown_plan" };
  }
  const spec = DEFAULT_PRO_PLANS[planId];
  if (payment) {
    if (payment.status !== "captured") {
      return { ok: false, reason: `payment_status:${payment.status ?? "unknown"}` };
    }
    if (spec) {
      if (payment.currency !== spec.currency) {
        return { ok: false, reason: `currency_mismatch:${payment.currency ?? "unknown"}` };
      }
      if (typeof payment.amount !== "number" || payment.amount < spec.minAmount) {
        return { ok: false, reason: `amount_too_low:${payment.amount ?? "unknown"}` };
      }
    }
  }
  return { ok: true, spec };
}

export function buildSubscriptionUpdate(
  sub: any,
  status: SubscriptionStatus,
  nowIso = new Date().toISOString(),
  payment?: any,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {
    status,
    updated_at: nowIso,
  };
  const start = toIsoFromUnixSeconds(sub?.current_start);
  const end = toIsoFromUnixSeconds(sub?.current_end) ?? toIsoFromUnixSeconds(sub?.charge_at);
  if (start) patch.current_period_start = start;
  if (end) patch.current_period_end = end;
  if (typeof payment?.id === "string" && payment.id.trim()) patch.last_payment_id = payment.id.trim();
  if (typeof payment?.invoice_id === "string" && payment.invoice_id.trim()) patch.last_invoice_id = payment.invoice_id.trim();
  return patch;
}

export function extractRefundTargets(payload: any): { paymentId?: string; invoiceId?: string; subscriptionId?: string } {
  const refund = payload?.payload?.refund?.entity;
  const payment = payload?.payload?.payment?.entity;
  const subscription = payload?.payload?.subscription?.entity;
  const rawPid = refund?.payment_id ?? payment?.id;
  const paymentId = typeof rawPid === "string" && rawPid.trim() ? rawPid.trim() : undefined;
  const rawInv = payment?.invoice_id ?? refund?.invoice_id;
  const invoiceId = typeof rawInv === "string" && rawInv.trim() ? rawInv.trim() : undefined;
  const rawSub = payment?.subscription_id ?? subscription?.id ?? refund?.notes?.subscription_id ?? payment?.notes?.subscription_id;
  const subscriptionId = typeof rawSub === "string" && rawSub.trim() ? rawSub.trim() : undefined;
  return { paymentId, invoiceId, subscriptionId };
}

/**
 * Fallback lookup against Razorpay REST API when a refund webhook payload omits subscription_id.
 * Razorpay subscription payments link through invoice_id -> invoice.subscription_id.
 */
export async function resolveSubscriptionFromRazorpayApi(opts: {
  paymentId?: string;
  invoiceId?: string;
  keyId?: string;
  keySecret?: string;
  fetchImpl?: typeof fetch;
}): Promise<string | undefined> {
  const { paymentId, invoiceId, keyId, keySecret } = opts;
  if (!keyId || !keySecret || (!paymentId && !invoiceId)) return undefined;
  const doFetch = opts.fetchImpl ?? fetch;
  const auth = `Basic ${btoa(`${keyId}:${keySecret}`)}`;
  const headers = { Authorization: auth };

  try {
    let invId = invoiceId;
    if (!invId && paymentId) {
      const pRes = await doFetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}`, { headers });
      if (pRes.ok) {
        const pJson = await pRes.json();
        if (typeof pJson?.subscription_id === "string" && pJson.subscription_id.trim()) return pJson.subscription_id.trim();
        if (typeof pJson?.invoice_id === "string" && pJson.invoice_id.trim()) invId = pJson.invoice_id.trim();
      }
    }
    if (invId) {
      const iRes = await doFetch(`https://api.razorpay.com/v1/invoices/${encodeURIComponent(invId)}`, { headers });
      if (iRes.ok) {
        const iJson = await iRes.json();
        if (typeof iJson?.subscription_id === "string" && iJson.subscription_id.trim()) return iJson.subscription_id.trim();
      }
    }
  } catch {
    // Non-fatal: caller falls back to owner alert if subscription still cannot be resolved.
  }
  return undefined;
}

/**
 * Saves the subscription row and reports whether this call created it. The unique subscription_id makes
 * that atomic, so the unlock-code email goes out exactly once, including when an earlier attempt created
 * the licence but failed here and Razorpay retried.
 */
export async function saveSubscription(
  db: any,
  row: Record<string, unknown> & { subscription_id: string },
): Promise<{ created: boolean; error?: { message: string } }> {
  const { error: insertError } = await db.from("subscriptions").insert(row);
  if (!insertError) return { created: true };
  if (insertError.code !== "23505") return { created: false, error: insertError };
  const { error } = await db.from("subscriptions").update(row).eq("subscription_id", row.subscription_id);
  return error ? { created: false, error } : { created: false };
}
