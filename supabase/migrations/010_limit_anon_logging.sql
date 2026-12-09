-- 010_limit_anon_logging.sql
-- The public (anon) key can insert into events and error_log. Without limits, anyone could fill the
-- database until it turns read-only. This caps row size, rows per network and rows per day for anon
-- inserts only; edge functions (service_role) are unaffected. Rows over a limit are silently dropped,
-- so the app never sees an error.
--
-- Rollback:
--   drop trigger limit_anon_insert on public.events;
--   drop trigger limit_anon_insert on public.error_log;
--   drop function public.limit_anon_log_insert();
--   select cron.unschedule('purge-error-log');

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
  -- Size limits. The app sends a 36-character device id, a 10-character date and small properties.
  if char_length(coalesce(new.device_id, '')) > 80 or char_length(coalesce(new.local_date, '')) > 10 then
    return null;
  end if;

  if tg_table_name = 'events' then
    if char_length(coalesce(new.event, '')) > 80 or octet_length(coalesce(new.properties::text, '')) > 1024 then
      return null;
    end if;
    daily_max := 1500;  -- busiest day so far was 366 rows, including server-side ones
  else
    new.message := left(new.message, 500);
    new.context := left(new.context, 100);
    new.stack := left(new.stack, 1000);
    daily_max := 200;
  end if;

  -- Don't let the caller pick the timestamp: a future date would dodge the 90-day purge.
  new.created_at := now();

  -- Per network first, so one blocked caller doesn't use up everyone's daily allowance.
  if not public.hit_rate_limit('log:' || tg_table_name || ':' || ip_key, 3600, 120) then
    return null;
  end if;
  if not public.hit_rate_limit('log:' || tg_table_name || ':all', 86400, daily_max) then
    return null;
  end if;
  return new;
end $$;

revoke all on function public.limit_anon_log_insert() from public, anon, authenticated;

drop trigger if exists limit_anon_insert on public.events;
create trigger limit_anon_insert before insert on public.events
  for each row when (current_user = 'anon') execute function public.limit_anon_log_insert();

drop trigger if exists limit_anon_insert on public.error_log;
create trigger limit_anon_insert before insert on public.error_log
  for each row when (current_user = 'anon') execute function public.limit_anon_log_insert();

-- error_log had no retention; match the 90 days used for events.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('purge-error-log', '29 3 * * *',
      'delete from public.error_log where created_at < now() - interval ''90 days''');
  end if;
end $$;
