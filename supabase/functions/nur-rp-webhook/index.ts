import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import {
  DEFAULT_PRO_PLANS,
  SUBSCRIPTION_LIFECYCLE_STATUS,
  buildSubscriptionUpdate,
  extractCustomerEmail,
  extractCustomerName,
  extractRefundTargets,
  getAllowedPlanIds,
  parseCsvEnv,
  resolveSubscriptionFromRazorpayApi,
  saveSubscription,
  validatePlanPayment,
  verifySignature,
} from "./subscription.ts";
import { installEdgeGlobalHandlers, logServerError } from "../_shared/errorLogger.ts";

installEdgeGlobalHandlers("nur-rp-webhook");

const RAZORPAY_WEBHOOK_SECRET = Deno.env.get("RAZORPAY_WEBHOOK_SECRET") ?? "";
const RAZORPAY_KEY_ID = Deno.env.get("RAZORPAY_KEY_ID") ?? "";
const RAZORPAY_KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const OWNER_EMAIL = Deno.env.get("FEEDBACK_RECIPIENT_EMAIL") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

// Sender must be on the domain verified in Resend (nurislamicai.app). Replies go to support@.
const FROM_ADDRESS = Deno.env.get("RESEND_FROM_EMAIL") ?? "noreply@nurislamicai.app";
const REPLY_TO = Deno.env.get("SUPPORT_REPLY_TO") ?? "support@nurislamicai.app";

// Allowed Razorpay Pro Subscription Plan IDs (India ₹99/mo + International $2.99/mo).
const PRO_PLAN_IDS = getAllowedPlanIds(Deno.env.get("RZP_PRO_PLAN_IDS"));

// Legacy one-time payment link allowlist (disabled by default; opt-in via env if needed).
const PRO_LINK_IDS = parseCsvEnv(Deno.env.get("RZP_PRO_LINK_IDS"));
const PRO_SHORT_URLS = parseCsvEnv(Deno.env.get("RZP_PRO_SHORT_URLS"));
const PRO_AMOUNT_PAISE = parseInt(Deno.env.get("RZP_PRO_AMOUNT_PAISE") ?? "9900", 10);

const J = { "Content-Type": "application/json" };
const reply = (obj: unknown, status = 200) =>
  new Response(JSON.stringify(obj), { status, headers: J });

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function generateCode(): string {
  const uuid = crypto.randomUUID().replace(/-/g, "").toUpperCase();
  return `NUR-${uuid.slice(0, 4)}-${uuid.slice(4, 8)}-${uuid.slice(8, 12)}`;
}

async function sendEmail(to: string, subject: string, html: string): Promise<void> {
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: `NUR <${FROM_ADDRESS}>`, to: [to], reply_to: [REPLY_TO], subject, html }),
  });
  if (!res.ok) throw new Error(`Resend ${res.status}`);
}

async function alertOwner(subject: string, detail: string) {
  if (!OWNER_EMAIL || !RESEND_API_KEY) return;
  try { await sendEmail(OWNER_EMAIL, `[NUR] ${subject}`, `<p>${esc(detail)}</p>`); } catch (e) {
    console.error("owner alert failed:", String(e));
  }
}

function codeEmailHtml(code: string, name: string): string {
  const n = name ? `, <strong style="color:#c9a84c">${esc(name)}</strong>` : "";
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#f5f5f5;font-family:'Segoe UI',Arial,sans-serif;">
  <div style="max-width:520px;margin:40px auto;background:#0d1f14;border-radius:20px;overflow:hidden;">
    <div style="padding:32px 32px 20px;text-align:center;border-bottom:1px solid rgba(201,168,76,0.2);">
      <div style="font-size:32px;color:#c9a84c;letter-spacing:4px;font-weight:700;margin-bottom:4px;">NŪR</div>
      <div style="color:rgba(201,168,76,0.5);font-size:12px;letter-spacing:2px;text-transform:uppercase;">Islamic Knowledge Assistant</div>
    </div>
    <div style="padding:32px;">
      <p style="color:rgba(255,255,255,0.7);font-size:15px;margin:0 0 8px;">As-salamu alaykum${n},</p>
      <p style="color:rgba(255,255,255,0.6);font-size:14px;line-height:1.7;margin:0 0 28px;">Jazakallahu Khairan for supporting NŪR! Your Pro subscription is active and your unlock code is ready.</p>
      <div style="background:rgba(201,168,76,0.08);border:1px solid rgba(201,168,76,0.3);border-radius:14px;padding:24px;text-align:center;margin-bottom:28px;">
        <div style="color:rgba(201,168,76,0.5);font-size:11px;letter-spacing:2px;text-transform:uppercase;margin-bottom:12px;">Your Unlock Code</div>
        <div style="color:#c9a84c;font-size:26px;font-weight:700;letter-spacing:4px;font-family:monospace;">${esc(code)}</div>
      </div>
      <div style="background:rgba(255,255,255,0.04);border-radius:12px;padding:20px;margin-bottom:24px;">
        <p style="color:rgba(201,168,76,0.7);font-size:13px;font-weight:700;margin:0 0 12px;">How to activate:</p>
        <ol style="color:rgba(255,255,255,0.6);font-size:13px;line-height:2;margin:0;padding-left:18px;">
          <li>Open the NŪR app</li><li>Tap the ☰ menu (top left)</li>
          <li>Find <strong style="color:#c9a84c">Unlock Pro</strong> and paste your code</li>
          <li>Tap <strong style="color:#c9a84c">Activate Pro Access</strong></li>
        </ol>
      </div>
      <p style="color:rgba(255,255,255,0.3);font-size:12px;line-height:1.7;text-align:center;margin:0;">Keep this email safe — you'll need this code if you reinstall the app. Your code works on up to 3 devices.</p>
    </div>
    <div style="padding:20px 32px;border-top:1px solid rgba(201,168,76,0.1);text-align:center;">
      <div style="color:#c9a84c;font-size:16px;margin-bottom:4px;">وَمَا تَوْفِيقِي إِلَّا بِاللَّهِ</div>
      <div style="color:rgba(201,168,76,0.3);font-size:11px;">"My success is only through Allah"</div>
    </div>
  </div></body></html>`;
}

async function deliverUnlockEmail(email: string, code: string, name: string, refId: string) {
  try {
    await sendEmail(email, "🌙 Your NŪR Pro Unlock Code", codeEmailHtml(code, name));
  } catch (e) {
    // Licence exists; the email did not go. Tell the owner so it can be sent manually. Don't 500 (would retry-spam).
    console.error("email failed:", String(e));
    await logServerError({
      source: "edge",
      context: "payment_unlock_email_failed",
      severity: "critical",
      error: e,
      page: "nur-rp-webhook",
    });
    await alertOwner("Unlock-code email failed", `Ref ${refId} for ${email}: licence created but the email could not be delivered. Send it manually. Code: ${code}`);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

  try {
    const rawBody = await req.text();
    if (!(await verifySignature(rawBody, req.headers.get("X-Razorpay-Signature") ?? "", RAZORPAY_WEBHOOK_SECRET))) {
      console.error("Invalid Razorpay webhook signature");
      return reply({ error: "Invalid signature" }, 401);
    }

    const payload = JSON.parse(rawBody);
    const event: string = payload.event;
    const payment = payload.payload?.payment?.entity;
    const paymentLink = payload.payload?.payment_link?.entity;
    const subscription = payload.payload?.subscription?.entity;
    const refund = payload.payload?.refund?.entity;

    // ── Refunds: revoke the licence minted by that payment / subscription ──
    if (event === "refund.processed" || event === "refund.created" || event === "payment.refunded") {
      const { paymentId: pid, invoiceId, subscriptionId: directSubId } = extractRefundTargets(payload);
      let subId = directSubId;
      if (!subId && pid) {
        const { data: byPay } = await supabase.from("subscriptions")
          .select("subscription_id").eq("last_payment_id", pid).maybeSingle();
        if (byPay?.subscription_id) subId = byPay.subscription_id;
      }
      if (!subId && invoiceId) {
        const { data: byInv } = await supabase.from("subscriptions")
          .select("subscription_id").eq("last_invoice_id", invoiceId).maybeSingle();
        if (byInv?.subscription_id) subId = byInv.subscription_id;
      }
      if (!subId) {
        subId = await resolveSubscriptionFromRazorpayApi({
          paymentId: pid,
          invoiceId,
          keyId: RAZORPAY_KEY_ID,
          keySecret: RAZORPAY_KEY_SECRET,
        });
      }
      const nowIso = new Date().toISOString();
      let revoked = false;

      if (pid) {
        const { data } = await supabase.from("licenses")
          .update({ revoked_at: nowIso })
          .eq("stripe_payment_id", `rp_${pid}`).is("revoked_at", null).select("id");
        if (data?.length) revoked = true;
      }

      if (subId) {
        const { data } = await supabase.from("licenses")
          .update({ revoked_at: nowIso })
          .eq("stripe_payment_id", `rp_sub_${subId}`).is("revoked_at", null).select("id");
        if (data?.length) revoked = true;
        await supabase.from("subscriptions")
          .update({ status: "cancelled", updated_at: nowIso })
          .eq("subscription_id", subId);
      }

      if (revoked) {
        await alertOwner("Licence revoked after refund", `Payment ${pid ?? "?"}${subId ? ` (subscription ${subId})` : ""} was refunded; its licence was revoked.`);
      } else if (pid) {
        await alertOwner("Refund received — check subscription status", `Refund ${refund?.id ?? "?"} for payment ${pid} did not match a one-time licence directly. If this was a Pro subscription payment, verify cancellation in Razorpay.`);
      }
      return reply({ received: true, event });
    }

    // ── Razorpay Subscriptions: activation & recurring charges ─────────────
    if (event === "subscription.activated" || event === "subscription.charged") {
      const subId: string | undefined = subscription?.id;
      const planId: string | undefined = subscription?.plan_id;
      if (!subId || !planId) {
        console.error("Missing subscription id or plan_id in Razorpay payload");
        return reply({ error: "Missing subscription data" }, 400);
      }

      const check = validatePlanPayment(planId, payment, PRO_PLAN_IDS);
      if (!check.ok) {
        console.warn("Subscription event ignored:", check.reason, subId, planId);
        if (check.reason === "unknown_plan" || check.reason.startsWith("currency_") || check.reason.startsWith("amount_")) {
          await logServerError({
            source: "edge",
            context: "payment_validation_failed",
            severity: "critical",
            message: `Subscription event failed validation (${check.reason})`,
            page: "nur-rp-webhook",
            meta: { reason: check.reason },
          });
          await alertOwner(
            "Subscription received but no licence issued",
            `Subscription ${subId} (plan ${planId}) failed validation (${check.reason}).`,
          );
        }
        return reply({ received: true, ignored: check.reason });
      }

      const key = `rp_sub_${subId}`;
      let { data: row } = await supabase.from("licenses")
        .select("id, unlock_code, revoked_at, email")
        .eq("stripe_payment_id", key).maybeSingle();

      const email = extractCustomerEmail(payload);
      const name = extractCustomerName(payload);

      if (!row) {
        if (!email) {
          if (event === "subscription.activated") {
            // Razorpay often sends subscription.activated without payment/email right before subscription.charged.
            console.log("subscription.activated without email; awaiting subscription.charged:", subId);
            return reply({ received: true, waiting_for_email: true });
          }
          console.error("Missing email on subscription.charged:", subId);
          await logServerError({
            source: "edge",
            context: "payment_missing_email",
            severity: "critical",
            message: "Subscription charged without customer email in webhook payload",
            page: "nur-rp-webhook",
          });
          await alertOwner("Subscription charged without email", `Subscription ${subId} (${planId}) was charged but no customer email was present in the payload.`);
          return reply({ error: "Missing customer email" }, 400);
        }

        const { error: dbError } = await supabase.from("licenses").insert({
          email, unlock_code: generateCode(), stripe_payment_id: key, used_by: [],
        });
        if (dbError && dbError.code !== "23505") {
          console.error("Supabase licenses insert error:", dbError.message);
          await logServerError({
            source: "edge",
            context: "payment_license_db_error",
            severity: "critical",
            message: `Licenses insert failed after payment: ${dbError.message}`,
            page: "nur-rp-webhook",
          });
          return reply({ error: "DB error" }, 500);
        }
        ({ data: row } = await supabase.from("licenses")
          .select("id, unlock_code, revoked_at, email")
          .eq("stripe_payment_id", key).maybeSingle());
      }

      if (!row || row.revoked_at) return reply({ received: true });

      const subPatch = buildSubscriptionUpdate(subscription, "active", undefined, payment);
      const planPeriod = DEFAULT_PRO_PLANS[planId]?.billingPeriod ?? "monthly";
      const { created, error: subErr } = await saveSubscription(supabase, {
        license_id: row.id,
        subscription_id: subId,
        plan: planPeriod,
        ...subPatch,
      });

      if (subErr) {
        console.error("Supabase subscriptions save error:", subErr.message);
        await logServerError({
          source: "edge",
          context: "payment_subscription_db_error",
          severity: "critical",
          message: `Subscription save failed after payment: ${subErr.message}`,
          page: "nur-rp-webhook",
        });
        return reply({ error: "DB error" }, 500); // Razorpay will retry
      }

      // Send the code when the subscription is first recorded, not when the licence is first created:
      // a retry after a failed save finds the licence already there but has not emailed it yet.
      const to = email || row.email;
      if (created && to) {
        await deliverUnlockEmail(to, row.unlock_code, name, subId);
      }
      return reply({ success: true, event, subscription_id: subId });
    }

    // ── Razorpay Subscriptions: lifecycle status transitions ───────────────
    const lifecycleStatus = SUBSCRIPTION_LIFECYCLE_STATUS[event];
    if (lifecycleStatus) {
      const subId: string | undefined = subscription?.id;
      if (!subId) return reply({ received: true, skipped: "missing-sub-id" });

      const patch = buildSubscriptionUpdate(subscription, lifecycleStatus);
      const { error: subErr } = await supabase.from("subscriptions")
        .update(patch)
        .eq("subscription_id", subId);
      if (subErr) {
        console.error("Supabase subscriptions update error:", subErr.message);
        return reply({ error: "DB error" }, 500);
      }
      return reply({ received: true, event, status: lifecycleStatus });
    }

    // ── Legacy one-time Payment Links (disabled unless env allowlist set) ──
    if (event !== "payment_link.paid") return reply({ received: true, skipped: event });

    if (PRO_LINK_IDS.length === 0 && PRO_SHORT_URLS.length === 0) {
      return reply({ received: true, ignored: "payment-links-disabled" });
    }

    const paymentId: string | undefined = payment?.id;
    const email: string | undefined = payment?.email;
    const name: string = paymentLink?.customer?.name || "";

    if (!paymentId || !email) {
      console.error("Missing paymentId or email in Razorpay payload");
      return reply({ error: "Missing payment data" }, 400);
    }

    const linkOk = PRO_LINK_IDS.includes(paymentLink?.id ?? "") || PRO_SHORT_URLS.includes(paymentLink?.short_url ?? "");
    const amountOk = payment?.amount === PRO_AMOUNT_PAISE && payment?.currency === "INR" && payment?.status === "captured";
    if (!linkOk || !amountOk) {
      console.warn("payment_link.paid ignored (not the Pro link/amount):", paymentId);
      await alertOwner(
        "Payment received but no licence issued",
        `Payment ${paymentId} (${payment?.amount ?? "?"} ${payment?.currency ?? ""}) did not match the Pro link/amount, so no unlock code was created.`,
      );
      return reply({ received: true, ignored: "not-pro-link" });
    }

    const key = `rp_${paymentId}`;
    let { data: row } = await supabase.from("licenses").select("unlock_code, revoked_at").eq("stripe_payment_id", key).maybeSingle();
    if (!row) {
      const { error: dbError } = await supabase.from("licenses").insert({
        email, unlock_code: generateCode(), stripe_payment_id: key, used_by: [],
      });
      if (dbError && dbError.code !== "23505") {
        console.error("Supabase insert error:", dbError.message);
        return reply({ error: "DB error" }, 500);
      }
      ({ data: row } = await supabase.from("licenses").select("unlock_code, revoked_at").eq("stripe_payment_id", key).maybeSingle());
    }
    if (!row || row.revoked_at) return reply({ received: true });

    await deliverUnlockEmail(email, row.unlock_code, name, paymentId);
    return reply({ success: true });
  } catch (err) {
    console.error("Razorpay webhook error:", String(err));
    await logServerError({
      source: "edge",
      context: "nur-rp-webhook_fatal",
      severity: "critical",
      error: err,
      page: "nur-rp-webhook",
    });
    return reply({ error: "Internal error" }, 500);
  }
});
