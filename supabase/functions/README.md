# Edge Functions (as deployed 2026-10-19)

| Folder | Deployed slug | verify_jwt | Who calls it |
|---|---|---|---|
| nur-proxy | nur-proxy | false | the app (checks Origin, device key, rate limits itself) |
| create-subscription | create-subscription | false | the app (Origin allowlist, device key, rate limits; mints per-customer Razorpay subscription URL) |
| push-subscribe | push-subscribe | false | the app (device key + endpoint allowlist) |
| send-feedback | send-feedback | false | the app (Origin allowlist + rate limit) |
| nur-rp-webhook | nur-rp-webhook | false | Razorpay (HMAC signature) |
| nur-ls-webhook | **hyper-function** | false | Lemon Squeezy (HMAC signature) |
| hyper-function | hyper-function | false | Lemon Squeezy (HMAC signature) — recovered deployed source; identical to nur-ls-webhook |
| send-push, send-prayer-alerts, post-daily-hadith-social | same | true | pg_cron only (x-cron-secret from Vault) |
| daily-hadith | daily-hadith | true | retired stub (410) — delete in dashboard |

Secrets (Supabase → Edge Functions → Secrets): GROQ_API_KEY, RESEND_API_KEY, FEEDBACK_RECIPIENT_EMAIL,
RAZORPAY_WEBHOOK_SECRET (required — webhook rejects everything without it), LS_WEBHOOK_SECRET, LS_API_KEY,
VAPID_*, META_*. Optional: NUR_REQUIRE_DEVICE_KEY=1 (set only after the new app version has been live a few days),
NUR_GLOBAL_DAILY_CAP (default 5000), RZP_PRO_PLAN_IDS (defaults to India ₹99 + Intl $2.99 plans),
optional legacy RZP_PRO_LINK_IDS / RZP_PRO_SHORT_URLS / RZP_PRO_AMOUNT_PAISE.
Hybrid search (Qdrant + Supabase lexical — see migration 007 and scripts/ingest/README.md): QDRANT_URL, QDRANT_API_KEY,
and one of GEMINI_API_KEY / OPENAI_API_KEY (optional: EMBEDDING_PROVIDER, EMBEDDING_MODEL, QDRANT_COLLECTION).
These MUST be set as Edge Function secrets — Vercel env vars are not visible to Edge Functions.
nur-proxy (v86+) reads these on every question: Quran and Hadith evidence comes from hybrid search over `islamic_texts`
(`searchService.ts` + `evidenceMap.ts`). If they are missing, search silently degrades to keyword-only; the proxy logs
`[RAG] search ... skipped=unconfigured` and records `retrieval` in the `ai_request` event so this is visible.
post-daily-hadith-social pings Qdrant (GET /collections) once a day, in the background, so the free cluster is not
suspended; it never throws and cannot fail the post.
Vercel env: NUR_INTERNAL_SECRET (must equal Vault secret `internal_secret`).
