# NŪR External Uptime Monitor (Cloudflare Worker, Free Tier)

Runs every 5 minutes **outside** Supabase and Vercel, checking:
1. `https://nurislamicai.app/`
2. `https://nurislamicai.app/app`
3. `https://dvcuisgpptxhjgiasqlp.supabase.co/functions/v1/nur-proxy` (`OPTIONS` ping — zero LLM/DB cost)

Alerts both **Telegram** and **Resend email** (`noreply@nurislamicai.app`) directly on downtime, with 2-strike confirmation (when KV is bound), 30-minute cooldown, a 6/day email cap, and a recovery message.

## Setup (one-time, free tier)
1. `cd infra/uptime-worker`
2. *(Recommended for 2-strike confirmation & cooldown)* Create a free KV namespace:
   ```bash
   npx wrangler kv namespace create UPTIME_STATE
   ```
   Paste the returned `id` into `wrangler.toml` and uncomment the `[[kv_namespaces]]` block.
3. Enter your secrets (never commit them):
   ```bash
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_CHAT_ID
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put ALERT_EMAIL_TO
   ```
4. Deploy:
   ```bash
   npx wrangler deploy
   ```
