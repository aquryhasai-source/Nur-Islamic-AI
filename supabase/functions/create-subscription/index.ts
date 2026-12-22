import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { buildCreateSubscriptionBody, resolvePlanId } from "./planConfig.ts";
import { installEdgeGlobalHandlers, logServerError } from "../_shared/errorLogger.ts";

installEdgeGlobalHandlers("create-subscription");

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RAZORPAY_KEY_ID = Deno.env.get("RAZORPAY_KEY_ID") ?? "";
const RAZORPAY_KEY_SECRET = Deno.env.get("RAZORPAY_KEY_SECRET") ?? "";
const REQUIRE_DEVICE_KEY = Deno.env.get("NUR_REQUIRE_DEVICE_KEY") === "1";

const INDIA_PLAN_ID = Deno.env.get("RZP_INDIA_PLAN_ID") ?? "";
const INTL_PLAN_ID = Deno.env.get("RZP_INTL_PLAN_ID") ?? "";

const ALLOWED_ORIGINS = new Set([
  "https://nurislamicai.app",
  "http://localhost:5173",
  "http://localhost:4173",
]);

function corsFor(req: Request) {
  const o = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ALLOWED_ORIGINS.has(o) ? o : "https://nurislamicai.app",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey, X-Device-Key",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}

async function hmacShort(value: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(SUPABASE_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return Array.from(new Uint8Array(mac)).slice(0, 12).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(d)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req: Request) => {
  const C = corsFor(req);
  const reply = (obj: unknown, status = 200) =>
    new Response(JSON.stringify(obj), { status, headers: { ...C, "Content-Type": "application/json" } });

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: C });
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);

  const origin = req.headers.get("origin");
  if (origin && !ALLOWED_ORIGINS.has(origin)) return reply({ error: "Forbidden" }, 403);

  if (!RAZORPAY_KEY_ID || !RAZORPAY_KEY_SECRET) {
    console.error("[create-subscription] Missing Razorpay API credentials");
    await logServerError({
      source: "edge",
      context: "payment_missing_credentials",
      severity: "critical",
      message: "Missing Razorpay API credentials in create-subscription",
      page: "create-subscription",
    });
    return reply({ error: "Payments are temporarily unavailable." }, 503);
  }

  try {
    const raw = await req.text();
    if (raw.length > 4096) return reply({ error: "Request too large" }, 413);

    let body: any;
    try { body = JSON.parse(raw); } catch { return reply({ error: "Invalid request" }, 400); }

    const { device_id, region } = body ?? {};
    if (typeof device_id !== "string" || !/^[A-Za-z0-9_-]{8,80}$/.test(device_id)) {
      return reply({ error: "Missing device_id" }, 400);
    }

    const resolved = resolvePlanId(region, { indiaPlanId: INDIA_PLAN_ID, intlPlanId: INTL_PLAN_ID });
    if (!resolved) {
      return reply({ error: "Invalid plan region" }, 400);
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

    const deviceKey = req.headers.get("x-device-key") ?? "";
    if (deviceKey) {
      if (!/^[A-Za-z0-9_-]{32,128}$/.test(deviceKey)) return reply({ error: "Device verification failed" }, 403);
      const { data: bind } = await supabase.rpc("bind_device_key", {
        p_device: device_id,
        p_key_hash: await sha256Hex(deviceKey),
      });
      if (bind === "mismatch") return reply({ error: "Device verification failed" }, 403);
    } else if (REQUIRE_DEVICE_KEY) {
      return reply({ error: "Please refresh the app to continue." }, 403);
    }

    const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
    const ipH = await hmacShort(ip);
    const [ipLim, devLim] = await Promise.all([
      supabase.rpc("hit_rate_limit", { p_key: `sub:ip:${ipH}`, p_window_seconds: 3600, p_max: 10 }),
      supabase.rpc("hit_rate_limit", { p_key: `sub:dev:${device_id}`, p_window_seconds: 3600, p_max: 6 }),
    ]);
    if (ipLim.data === false || devLim.data === false) {
      return reply({ error: "Too many checkout attempts. Please wait a bit and try again." }, 429);
    }

    const rzpRes = await fetch("https://api.razorpay.com/v1/subscriptions", {
      method: "POST",
      headers: {
        Authorization: `Basic ${btoa(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`)}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(buildCreateSubscriptionBody({
        planId: resolved.planId,
        region: resolved.region,
        deviceId: device_id,
      })),
    });

    const rzpJson = await rzpRes.json().catch(() => ({}));
    if (!rzpRes.ok || !rzpJson?.short_url || !rzpJson?.id) {
      console.error("[create-subscription] Razorpay error:", rzpRes.status, JSON.stringify(rzpJson).slice(0, 300));
      await logServerError({
        source: "edge",
        context: "payment_checkout_api_error",
        severity: "critical",
        message: `Razorpay subscription creation failed (HTTP ${rzpRes.status})`,
        page: "create-subscription",
        meta: { status: rzpRes.status },
      });
      return reply({ error: "Could not start checkout right now. Please try again." }, 502);
    }

    return reply({
      subscription_id: rzpJson.id,
      short_url: rzpJson.short_url,
    });
  } catch (err: any) {
    console.error("[create-subscription] Fatal:", err?.message ?? err);
    await logServerError({
      source: "edge",
      context: "create-subscription_fatal",
      severity: "critical",
      error: err,
      page: "create-subscription",
    });
    return reply({ error: "Something went wrong. Please try again." }, 500);
  }
});
