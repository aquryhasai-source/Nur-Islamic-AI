-- 012_daily_hadith_cycle.sql
--
-- Replaces day-of-year modulo selection with an atomic, random, non-repeating
-- daily Hadith cycle stored in public.daily_hadith_picks.
--
-- Guarantees:
--   * Same Hadith returned for the same date across all consumers.
--   * Never changes the Hadith for a date that already has a saved Reel in
--     public.daily_reels or a recorded post in public.social_posts_sent.
--   * Cycles through all active rows in public.daily_hadiths before repeating.
--   * RLS enabled on new tables; no anon or authenticated access to tables or function.

alter table public.daily_hadiths
  add column if not exists active boolean not null default true;

create table if not exists public.daily_hadith_picks (
  pick_date  date    primary key,
  hadith_id  bigint  not null references public.daily_hadiths(id),
  cycle      integer not null default 1 check (cycle >= 0),
  created_at timestamptz not null default now()
);

alter table public.daily_hadith_picks enable row level security;
revoke all on public.daily_hadith_picks from anon, authenticated;

create or replace function public.get_daily_hadith(
  p_date date default (now() at time zone 'UTC')::date
)
returns table (
  id          bigint,
  hadith_text text,
  reference   text,
  pick_date   date
)
language plpgsql
volatile
security definer
set search_path = ''
as $function$
#variable_conflict use_column
declare
  v_date      date := coalesce(p_date, (now() at time zone 'UTC')::date);
  v_hadith_id bigint;
  v_cycle     integer;
  v_id        bigint;
  v_text      text;
  v_ref       text;
  v_pick_date date;
begin
  -- Fast path: return the already-recorded pick for this date.
  select d.id, d.hadith_text, d.reference, p.pick_date
    into v_id, v_text, v_ref, v_pick_date
  from public.daily_hadith_picks p
  join public.daily_hadiths d on d.id = p.hadith_id
  where p.pick_date = v_date;
  if found then
    id := v_id;
    hadith_text := v_text;
    reference := v_ref;
    pick_date := v_pick_date;
    return next;
    return;
  end if;

  -- Serialize concurrent first-time picks for the same date.
  perform pg_advisory_xact_lock(hashtext('public.daily_hadith_picks'));

  -- Re-check after acquiring the lock.
  select d.id, d.hadith_text, d.reference, p.pick_date
    into v_id, v_text, v_ref, v_pick_date
  from public.daily_hadith_picks p
  join public.daily_hadiths d on d.id = p.hadith_id
  where p.pick_date = v_date;
  if found then
    id := v_id;
    hadith_text := v_text;
    reference := v_ref;
    pick_date := v_pick_date;
    return next;
    return;
  end if;

  -- Never change the Hadith for a date that already has a saved video or was already posted.
  select r.hadith_id
    into v_hadith_id
  from public.daily_reels r
  join public.daily_hadiths d on d.id = r.hadith_id
  where r.post_date = v_date;

  if v_hadith_id is null then
    select s.hadith_id
      into v_hadith_id
    from public.social_posts_sent s
    join public.daily_hadiths d on d.id = s.hadith_id
    where s.post_date = v_date;
  end if;

  if v_hadith_id is not null then
    select coalesce(max(p.cycle) filter (where p.cycle >= 1), 1)
      into v_cycle
    from public.daily_hadith_picks p;

    insert into public.daily_hadith_picks (pick_date, hadith_id, cycle)
    values (v_date, v_hadith_id, v_cycle)
    on conflict on constraint daily_hadith_picks_pkey do nothing;

    select d.id, d.hadith_text, d.reference, p.pick_date
      into v_id, v_text, v_ref, v_pick_date
    from public.daily_hadith_picks p
    join public.daily_hadiths d on d.id = p.hadith_id
    where p.pick_date = v_date;
    id := v_id;
    hadith_text := v_text;
    reference := v_ref;
    pick_date := v_pick_date;
    return next;
    return;
  end if;

  -- Pick a random active Hadith not yet used in the current cycle (matching by id or reference,
  -- so retired rows already posted/seeded for this cycle prevent their new row from repeating).
  select coalesce(max(p.cycle) filter (where p.cycle >= 1), 1)
    into v_cycle
  from public.daily_hadith_picks p;

  select d.id
    into v_hadith_id
  from public.daily_hadiths d
  where d.active = true
    and not exists (
      select 1
      from public.daily_hadith_picks p
      join public.daily_hadiths used_d on used_d.id = p.hadith_id
      where p.cycle = v_cycle
        and (p.hadith_id = d.id or used_d.reference = d.reference)
    )
  order by random()
  limit 1;

  -- Start a new cycle only when the active pool is exhausted.
  if v_hadith_id is null then
    v_cycle := coalesce(v_cycle, 0) + 1;
    select d.id
      into v_hadith_id
    from public.daily_hadiths d
    where d.active = true
    order by random()
    limit 1;
  end if;

  if v_hadith_id is null then
    raise exception 'No active rows in public.daily_hadiths';
  end if;

  insert into public.daily_hadith_picks (pick_date, hadith_id, cycle)
  values (v_date, v_hadith_id, v_cycle);

  select d.id, d.hadith_text, d.reference, p.pick_date
    into v_id, v_text, v_ref, v_pick_date
  from public.daily_hadith_picks p
  join public.daily_hadiths d on d.id = p.hadith_id
  where p.pick_date = v_date;

  id := v_id;
  hadith_text := v_text;
  reference := v_ref;
  pick_date := v_pick_date;
  return next;
end;
$function$;

revoke all on function public.get_daily_hadith(date) from public, anon, authenticated;
grant execute on function public.get_daily_hadith(date) to service_role;

-- Seed already-posted / already-queued dates into cycle 1 so they cannot repeat in the first cycle
-- and their historical dates keep their exact hadith_id.
insert into public.daily_hadith_picks (pick_date, hadith_id, cycle)
select r.post_date, r.hadith_id, 1
from public.daily_reels r
join public.daily_hadiths d on d.id = r.hadith_id
on conflict (pick_date) do nothing;

insert into public.daily_hadith_picks (pick_date, hadith_id, cycle)
select s.post_date, s.hadith_id, 1
from public.social_posts_sent s
join public.daily_hadiths d on d.id = s.hadith_id
on conflict (pick_date) do nothing;

-- Update the push pg_cron job to use public.get_daily_hadith(local_date) instead of doy % count.
do $block$
declare
  v_jobid bigint;
begin
  select jobid into v_jobid
  from cron.job
  where jobname = 'daily-hadith-push-9am-local';

  if v_jobid is not null then
    perform cron.alter_job(
      v_jobid,
      command := $cmd$
  select net.http_post(
    url := 'https://dvcuisgpptxhjgiasqlp.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImR2Y3Vpc2dwcHR4aGpnaWFzcWxwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3Nzc2MzEzMTMsImV4cCI6MjA5MzIwNzMxM30.18-UGma8qHkfxcllgvnWY4QwXojL_ewvc983o_mciQg'
    ),
    body := jsonb_build_object(
      'device_id', ps.device_id,
      'title', 'Hadith of the Day',
      'body', dh.hadith_text || ' — ' || dh.reference,
      'url', '/'
    )
  )
  from push_subscriptions ps
  cross join lateral public.get_daily_hadith(
    (now() at time zone coalesce(nullif(ps.timezone, ''), 'UTC'))::date
  ) dh
  where extract(hour from (now() at time zone coalesce(nullif(ps.timezone, ''), 'UTC'))) = 9
    and extract(minute from (now() at time zone coalesce(nullif(ps.timezone, ''), 'UTC'))) < 15;
  $cmd$
    );
  end if;
end $block$;
