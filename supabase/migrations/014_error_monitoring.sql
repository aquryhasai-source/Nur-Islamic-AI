-- 014_error_monitoring.sql
-- Additive-only migration for NŪR error monitoring, instant alerts, and /admin.
-- REVIEW BEFORE APPLYING TO PRODUCTION. Safe to re-run (idempotent).
--
-- Rollback (manual — only if reverting this feature):
--   select cron.unschedule(jobid) from cron.job where jobname in (
--     'error-alert-sweep', 'error-daily-digest', 'error-health-check', 'purge-alert-dispatch-log'
--   );
--   drop function if exists public.get_cron_health();
--   drop function if exists public.get_error_groups(text, text, text, text, integer);
--   drop function if exists public.set_error_group_status(text, text);
--   drop table if exists public.alert_dispatch_log;
--   drop table if exists public.error_alert_state;
--   -- (Restore previous limit_anon_log_insert() from 010_limit_anon_logging.sql)
--   -- (Extra columns on error_log are nullable/defaulted and harmless to leave.)

-- ── 1. Extend public.error_log (additive only) ───────────────────────────────
alter table public.error_log
  add column if not exists source      text not null default 'browser',
  add column if not exists severity    text not null default 'error',
  add column if not exists fingerprint text,
  add column if not exists page        text,
  add column if not exists app_version text,
  add column if not exists status      text not null default 'open',
  add column if not exists meta        jsonb not null default '{}'::jsonb,
  add column if not exists alerted_at  timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'error_log_source_chk' and conrelid = 'public.error_log'::regclass
  ) then
    alter table public.error_log
      add constraint error_log_source_chk
      check (source in ('browser', 'edge', 'vercel', 'cron', 'github', 'uptime', 'system')) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'error_log_severity_chk' and conrelid = 'public.error_log'::regclass
  ) then
    alter table public.error_log
      add constraint error_log_severity_chk
      check (severity in ('warning', 'error', 'critical')) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'error_log_status_chk' and conrelid = 'public.error_log'::regclass
  ) then
    alter table public.error_log
      add constraint error_log_status_chk
      check (status in ('open', 'fixed', 'ignored')) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'error_log_extra_len_chk' and conrelid = 'public.error_log'::regclass
  ) then
    alter table public.error_log
      add constraint error_log_extra_len_chk
      check (
        char_length(coalesce(fingerprint, '')) <= 160
        and char_length(coalesce(page, '')) <= 120
        and char_length(coalesce(app_version, '')) <= 40
        and pg_column_size(meta) <= 2048
      ) not valid;
  end if;
end $$;

-- Backfill existing historical rows as already-processed so enabling alerts
-- never floods Telegram with old Sept–Dec errors.
update public.error_log
   set alerted_at = coalesce(alerted_at, created_at, now())
 where alerted_at is null
   and created_at < now();

create index if not exists error_log_fingerprint_idx
  on public.error_log (fingerprint, created_at desc);

create index if not exists error_log_unalerted_idx
  on public.error_log (created_at asc)
  where alerted_at is null;

create index if not exists error_log_status_idx
  on public.error_log (status, created_at desc);

-- ── 2. Grouped error alert state (service_role only) ─────────────────────────
create table if not exists public.error_alert_state (
  fingerprint     text primary key,
  status          text not null default 'open' check (status in ('open', 'fixed', 'ignored')),
  source          text not null default 'browser',
  severity        text not null default 'error' check (severity in ('warning', 'error', 'critical')),
  sample_message  text,
  sample_page     text,
  sample_context  text,
  app_version     text,
  occurrences     integer not null default 1,
  reopen_count    integer not null default 0,
  first_seen_at   timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  last_alerted_at timestamptz,
  last_emailed_at timestamptz,
  fixed_at        timestamptz,
  updated_at      timestamptz not null default now()
);

alter table public.error_alert_state enable row level security;
revoke all on public.error_alert_state from anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'error_alert_state' and policyname = 'service role full access'
  ) then
    create policy "service role full access" on public.error_alert_state
      for all using (auth.role() = 'service_role') with check (auth.role() = 'service_role');
  end if;
end $$;

-- ── 3. Alert dispatch ledger (rate caps, digest dedupe; service_role only) ───
create table if not exists public.alert_dispatch_log (
  id          bigint generated always as identity primary key,
  channel     text not null check (channel in ('telegram', 'email', 'digest', 'health')),
  kind        text not null,
  fingerprint text,
  sent_at     timestamptz not null default now(),
  meta        jsonb not null default '{}'::jsonb
);

create index if not exists alert_dispatch_log_channel_sent_idx
  on public.alert_dispatch_log (channel, sent_at desc);

alter table public.alert_dispatch_log enable row level security;
revoke all on public.alert_dispatch_log from anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'alert_dispatch_log' and policyname = 'service role full access'
  ) then
    create policy "service role full access" on public.alert_dispatch_log
      for all using (auth.role() = 'service_role') with check (auth.role() = 'service_role');
  end if;
end $$;

-- ── 4. Extend public anon insert guard (preserves 010 limits + locks fields) ─
create or replace function public.limit_anon_log_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  headers json := nullif(current_setting('request.headers', true), '')::json;
  ip text := coalesce(headers->>'cf-connecting-ip', split_part(headers->>'x-forwarded-for', ',', 1), 'unknown');
  ip_key text := encode(sha256(convert_to(ip || coalesce(public.get_internal_secret(), ''), 'UTF8')), 'hex');
  daily_max int;
begin
  -- Size limits.
  if char_length(coalesce(new.device_id, '')) > 80 or char_length(coalesce(new.local_date, '')) > 10 then
    return null;
  end if;

  if tg_table_name = 'events' then
    if char_length(coalesce(new.event, '')) > 80 or octet_length(coalesce(new.properties::text, '')) > 1024 then
      return null;
    end if;
    daily_max := 1500;
  else
    new.message     := left(coalesce(new.message, 'Unknown error'), 500);
    new.context     := left(coalesce(new.context, ''), 100);
    new.stack       := case when new.stack is null then null else left(new.stack, 1000) end;
    new.page        := case when new.page is null then null else left(new.page, 120) end;
    new.app_version := case when new.app_version is null then null else left(new.app_version, 40) end;
    new.fingerprint := case when new.fingerprint is null then null else left(new.fingerprint, 160) end;

    -- Anon callers can never spoof server sources, mark errors fixed, skip alerting,
    -- or trigger critical instant emails.
    new.source      := 'browser';
    new.status      := 'open';
    new.alerted_at  := null;
    if new.severity not in ('warning', 'error') then
      new.severity := 'error';
    end if;

    if new.meta is null or octet_length(new.meta::text) > 1024 then
      new.meta := '{}'::jsonb;
    end if;

    daily_max := 200;
  end if;

  -- Don't let the caller pick the timestamp: a future date would dodge retention.
  new.created_at := now();

  -- Per-network cap first, then global daily cap.
  if not public.hit_rate_limit('log:' || tg_table_name || ':' || ip_key, 3600, 120) then
    return null;
  end if;
  if not public.hit_rate_limit('log:' || tg_table_name || ':all', 86400, daily_max) then
    return null;
  end if;
  return new;
end $$;

revoke all on function public.limit_anon_log_insert() from public, anon, authenticated;

-- ── 5. Admin & health RPC helpers (service_role only) ────────────────────────
create or replace function public.get_cron_health()
returns table (
  jobid          bigint,
  jobname        text,
  schedule       text,
  active         boolean,
  last_run_at    timestamptz,
  last_status    text,
  last_message   text,
  recent_failures bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    j.jobid,
    j.jobname,
    j.schedule,
    j.active,
    lr.start_time as last_run_at,
    lr.status as last_status,
    left(coalesce(lr.return_message, ''), 300) as last_message,
    coalesce(rf.fail_count, 0) as recent_failures
  from cron.job j
  left join lateral (
    select d.start_time, d.status, d.return_message
    from cron.job_run_details d
    where d.jobid = j.jobid
    order by d.start_time desc
    limit 1
  ) lr on true
  left join lateral (
    select count(*) as fail_count
    from cron.job_run_details d
    where d.jobid = j.jobid
      and d.status <> 'succeeded'
      and d.start_time >= now() - interval '24 hours'
  ) rf on true
  order by j.jobname;
$$;

revoke all on function public.get_cron_health() from public, anon, authenticated;
grant execute on function public.get_cron_health() to service_role;

create or replace function public.get_error_groups(
  p_status   text default null,
  p_severity text default null,
  p_source   text default null,
  p_search   text default null,
  p_limit    integer default 100
)
returns table (
  fingerprint    text,
  status         text,
  source         text,
  severity       text,
  message        text,
  context        text,
  page           text,
  app_version    text,
  stack          text,
  meta           jsonb,
  occurrences    bigint,
  unique_devices bigint,
  reopen_count   integer,
  first_seen_at  timestamptz,
  last_seen_at   timestamptz,
  fixed_at       timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  with grouped as (
    select
      coalesce(nullif(e.fingerprint, ''), 'legacy:' || left(coalesce(e.context, 'unknown'), 40) || ':' || left(e.message, 80)) as fp,
      count(*)::bigint as occ,
      count(distinct nullif(e.device_id, 'unknown'))::bigint as devices,
      min(e.created_at) as first_seen,
      max(e.created_at) as last_seen,
      (array_agg(e.id order by e.created_at desc, e.id desc))[1] as latest_id
    from public.error_log e
    group by 1
  )
  select
    g.fp as fingerprint,
    coalesce(s.status, l.status, 'open') as status,
    coalesce(l.source, s.source, 'browser') as source,
    coalesce(s.severity, l.severity, 'error') as severity,
    coalesce(l.message, s.sample_message, '') as message,
    coalesce(l.context, s.sample_context, '') as context,
    coalesce(l.page, s.sample_page, '') as page,
    coalesce(l.app_version, s.app_version, '') as app_version,
    l.stack,
    coalesce(l.meta, '{}'::jsonb) as meta,
    g.occ as occurrences,
    g.devices as unique_devices,
    coalesce(s.reopen_count, 0) as reopen_count,
    g.first_seen as first_seen_at,
    g.last_seen as last_seen_at,
    s.fixed_at
  from grouped g
  join public.error_log l on l.id = g.latest_id
  left join public.error_alert_state s on s.fingerprint = g.fp
  where (p_status is null or p_status = '' or coalesce(s.status, l.status, 'open') = p_status)
    and (p_severity is null or p_severity = '' or coalesce(s.severity, l.severity, 'error') = p_severity)
    and (p_source is null or p_source = '' or coalesce(l.source, s.source, 'browser') = p_source)
    and (
      p_search is null or p_search = ''
      or l.message ilike '%' || p_search || '%'
      or coalesce(l.context, '') ilike '%' || p_search || '%'
      or coalesce(l.page, '') ilike '%' || p_search || '%'
      or g.fp ilike '%' || p_search || '%'
    )
  order by
    case coalesce(s.status, l.status, 'open') when 'open' then 0 when 'fixed' then 1 else 2 end,
    case coalesce(s.severity, l.severity, 'error') when 'critical' then 0 when 'error' then 1 else 2 end,
    g.last_seen desc
  limit least(greatest(coalesce(p_limit, 100), 1), 250);
$$;

revoke all on function public.get_error_groups(text, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.get_error_groups(text, text, text, text, integer) to service_role;

create or replace function public.set_error_group_status(p_fingerprint text, p_status text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sample record;
begin
  if p_fingerprint is null or length(trim(p_fingerprint)) = 0 then
    return false;
  end if;
  if p_status not in ('open', 'fixed', 'ignored') then
    return false;
  end if;

  select * into v_sample
    from public.error_log e
   where coalesce(nullif(e.fingerprint, ''), 'legacy:' || left(coalesce(e.context, 'unknown'), 40) || ':' || left(e.message, 80)) = p_fingerprint
   order by e.created_at desc, e.id desc
   limit 1;

  insert into public.error_alert_state (
    fingerprint, status, source, severity, sample_message, sample_page, sample_context, app_version,
    fixed_at, updated_at
  )
  values (
    p_fingerprint,
    p_status,
    coalesce(v_sample.source, 'browser'),
    coalesce(v_sample.severity, 'error'),
    coalesce(v_sample.message, ''),
    v_sample.page,
    v_sample.context,
    v_sample.app_version,
    case when p_status = 'fixed' then now() else null end,
    now()
  )
  on conflict (fingerprint) do update set
    status     = excluded.status,
    fixed_at   = case when excluded.status = 'fixed' then now() else null end,
    updated_at = now();

  update public.error_log
     set status = p_status
   where coalesce(nullif(fingerprint, ''), 'legacy:' || left(coalesce(context, 'unknown'), 40) || ':' || left(message, 80)) = p_fingerprint;

  return true;
end $$;

revoke all on function public.set_error_group_status(text, text) from public, anon, authenticated;
grant execute on function public.set_error_group_status(text, text) to service_role;

-- ── 6. pg_cron jobs (guarded & idempotent) ───────────────────────────────────
-- Note: verify anon key JWT stays valid; uses Vault secret `cron_secret`.
do $block$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    -- Every minute: ONLY invokes error-alert if there is at least one unalerted row.
    if not exists (select 1 from cron.job where jobname = 'error-alert-sweep') then
      perform cron.schedule(
        'error-alert-sweep',
        '* * * * *',
        $cmd$
        select net.http_post(
          url := 'https://dvcuisgpptxhjgiasqlp.supabase.co/functions/v1/error-alert',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
            'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2Y3Vpc2dwcHR4aGpnaWFzcWxwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzEzMTMsImV4cCI6MjA5MzIwNzMxM30.18-UGma8qHkfxcllgvnWY4QwXojL_ewvc983o_mciQg'
          ),
          body := jsonb_build_object('mode', 'sweep')
        )
        where exists (select 1 from public.error_log where alerted_at is null limit 1);
        $cmd$
      );
    end if;

    -- Daily 03:00 UTC (08:30 IST): summary email via Resend.
    if not exists (select 1 from cron.job where jobname = 'error-daily-digest') then
      perform cron.schedule(
        'error-daily-digest',
        '0 3 * * *',
        $cmd$
        select net.http_post(
          url := 'https://dvcuisgpptxhjgiasqlp.supabase.co/functions/v1/error-alert',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
            'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2Y3Vpc2dwcHR4aGpnaWFzcWxwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzEzMTMsImV4cCI6MjA5MzIwNzMxM30.18-UGma8qHkfxcllgvnWY4QwXojL_ewvc983o_mciQg'
          ),
          body := jsonb_build_object('mode', 'digest')
        );
        $cmd$
      );
    end if;

    -- Daily 04:00 UTC (09:30 IST): check daily reel posted on time + failed cron jobs.
    if not exists (select 1 from cron.job where jobname = 'error-health-check') then
      perform cron.schedule(
        'error-health-check',
        '0 4 * * *',
        $cmd$
        select net.http_post(
          url := 'https://dvcuisgpptxhjgiasqlp.supabase.co/functions/v1/error-alert',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
            'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2Y3Vpc2dwcHR4aGpnaWFzcWxwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzEzMTMsImV4cCI6MjA5MzIwNzMxM30.18-UGma8qHkfxcllgvnWY4QwXojL_ewvc983o_mciQg'
          ),
          body := jsonb_build_object('mode', 'health')
        );
        $cmd$
      );
    end if;

    -- Retention for alert_dispatch_log (30 days).
    if not exists (select 1 from cron.job where jobname = 'purge-alert-dispatch-log') then
      perform cron.schedule(
        'purge-alert-dispatch-log',
        '35 3 * * *',
        $sql$delete from public.alert_dispatch_log where sent_at < now() - interval '30 days'$sql$
      );
    end if;
  end if;
end $block$;
