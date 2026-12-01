-- 008_subscriptions.sql
-- Subscriptions schema for monthly/recurring plans (Razorpay Subscriptions / Stripe)
-- Adds a subscriptions table linked to licenses and enables expiry enforcement.

CREATE TABLE IF NOT EXISTS public.subscriptions (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  license_id      uuid REFERENCES public.licenses(id) ON DELETE CASCADE,
  subscription_id text NOT NULL UNIQUE,     -- processor subscription ID (e.g. sub_...)
  plan            text NOT NULL DEFAULT 'monthly', -- 'monthly' | 'annual'
  status          text NOT NULL CHECK (status IN ('active', 'past_due', 'halted', 'cancelled', 'expired')),
  current_period_start timestamptz,
  current_period_end   timestamptz,
  created_at      timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
  updated_at      timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Index for fast lookup by license or subscription ID
CREATE INDEX IF NOT EXISTS subscriptions_license_id_idx ON public.subscriptions (license_id);
CREATE INDEX IF NOT EXISTS subscriptions_status_idx ON public.subscriptions (status);

-- Enable RLS
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                 AND tablename = 'subscriptions' AND policyname = 'service role full access') THEN
    CREATE POLICY "service role full access" ON public.subscriptions
      FOR ALL
      USING (auth.role() = 'service_role')
      WITH CHECK (auth.role() = 'service_role');
  END IF;
END $$;

REVOKE ALL ON public.subscriptions FROM anon, authenticated;

COMMENT ON TABLE public.subscriptions IS
  'Tracks recurring subscriptions (Razorpay Subscriptions) linked to licenses for monthly/annual Pro access.';
