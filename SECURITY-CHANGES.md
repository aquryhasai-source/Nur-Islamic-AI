# Security changes — 2026-10-19

Server (already live in Supabase): atomic daily quota, rate limits, device key, licence device cap (3), strict payload
validation, role whitelist, CORS allowlist, locked cron functions (secret in Vault), signed payment webhooks that only
mint a licence for the ₹299 Pro link, refunds revoke licences, HTML-escaped emails, push signup via `push-subscribe`.

This zip (app side): device key header, push via `push-subscribe`, service worker hardening (cache v2, same-origin
GET only, safe notification URLs), `/api/hadith-reel` requires `NUR_INTERNAL_SECRET`, `/api/hadith-card` input caps,
no more ipapi.co lookups, security headers + CSP (Report-Only) in vercel.json, corrected Privacy page,
`@vercel/blob` ^2.8.2 + package-lock.json.

Deploy order: 1) set Vercel env `NUR_INTERNAL_SECRET` (see chat), 2) upload this project to GitHub, 3) let Vercel deploy.

Done: lockdown applied 2026-10-20 (Part A + Part B) — see `supabase/migrations/002_lockdown_applied_2026-10-20.sql`.

## 2026-12-10 re-check

- `/api/hadith-card` now requires the `x-nur-secret` header (`NUR_INTERNAL_SECRET`) and is no longer cached.
  `/api/hadith-reel` sends it. No new environment variable is needed.
- Migration `010_limit_anon_logging.sql`: size and rate limits on public inserts into `events` and `error_log`.
  Merging does not apply it; run it once in Supabase.
- `nur-rp-webhook`: the unlock code is emailed when the subscription is first saved, so a retry after a failed
  save still sends it. Merging does not deploy it; use the "Deploy edge function" action.
