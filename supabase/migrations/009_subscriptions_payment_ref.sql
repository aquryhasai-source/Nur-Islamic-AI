-- 009_subscriptions_payment_ref.sql
-- Store latest payment_id and invoice_id on subscriptions so refund webhooks
-- (whose Razorpay payloads omit subscription_id) can reliably revoke the subscription license.

ALTER TABLE public.subscriptions
  ADD COLUMN IF NOT EXISTS last_payment_id text,
  ADD COLUMN IF NOT EXISTS last_invoice_id text;

CREATE INDEX IF NOT EXISTS subscriptions_last_payment_id_idx
  ON public.subscriptions (last_payment_id) WHERE last_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS subscriptions_last_invoice_id_idx
  ON public.subscriptions (last_invoice_id) WHERE last_invoice_id IS NOT NULL;
