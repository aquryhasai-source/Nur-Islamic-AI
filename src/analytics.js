// analytics.js
// Lightweight anonymous event tracking for NŪR.
// All data is anonymous. Device ID only. No personal information ever stored.
// Error tracking delegates to errorLogger.js so there is a single unified pipeline.

import { reportError } from "./errorLogger.js";

const SUPABASE_URL  = "https://dvcuisgpptxhjgiasqlp.supabase.co";
const SUPABASE_ANON = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2Y3Vpc2dwcHR4aGpnaWFzcWxwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzEzMTMsImV4cCI6MjA5MzIwNzMxM30.18-UGma8qHkfxcllgvnWY4QwXojL_ewvc983o_mciQg";

function getDeviceId() {
  try {
    return localStorage.getItem("nur_device_id") || "unknown";
  } catch {
    return "unknown";
  }
}

function getLocalDate() {
  try {
    return new Date().toLocaleDateString("en-CA");
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function _post(table, payload) {
  fetch(`${SUPABASE_URL}/rest/v1/${table}`, {
    method:  "POST",
    headers: {
      "Content-Type":  "application/json",
      "apikey":        SUPABASE_ANON,
      "Authorization": `Bearer ${SUPABASE_ANON}`,
      "Prefer":        "return=minimal",
    },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

export function trackEvent(event, properties = {}) {
  _post("events", {
    device_id:  getDeviceId(),
    event,
    properties,
    local_date: getLocalDate(),
  });
}

export function trackError(message, context = "", extra = {}) {
  reportError(message, {
    context,
    severity: extra.severity,
    stack: extra.stack,
    meta: extra.meta,
  });
}
