// Pure Pro subscription access check (Deno & Node compatible).

export interface SubscriptionRowLike {
  status?: string | null;
  current_period_end?: string | null;
}

/**
 * Returns true if a license grants Pro access at `now`.
 * - Licenses without a subscription row are legacy lifetime / one-time grants.
 * - Active subscriptions grant access unless their period end has elapsed.
 * - Cancelled subscriptions keep access through the already-paid period end
 *   (refunds revoke the underlying license via `licenses.revoked_at`).
 */
export function isSubscriptionActive(subRow: SubscriptionRowLike | null | undefined, now = new Date()): boolean {
  if (!subRow) return true;
  const endMs = subRow.current_period_end ? Date.parse(subRow.current_period_end) : NaN;
  const hasFutureEnd = Number.isFinite(endMs) && endMs > now.getTime();
  if (subRow.status === "active") {
    return !subRow.current_period_end || hasFutureEnd;
  }
  if (subRow.status === "cancelled") {
    return hasFutureEnd;
  }
  return false;
}
