-- 015_lower_anon_error_ip_limit.sql
-- Lowers the per-network (IP) hourly cap for anonymous inserts into public.error_log
-- from 120 to 20 per hour. Leaves public.events unchanged (still 120/hour per IP, 1500/day).
-- REVIEW BEFORE APPLYING TO PRODUCTION.
--
-- Rollback: change `ip_max := 20;` back to `ip_max := 120;`.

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
  ip_max int;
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
    ip_max := 120;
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

    ip_max := 20;
    daily_max := 200;
  end if;

  -- Don't let the caller pick the timestamp: a future date would dodge retention.
  new.created_at := now();

  -- Per-network cap first, then global daily cap.
  if not public.hit_rate_limit('log:' || tg_table_name || ':' || ip_key, 3600, ip_max) then
    return null;
  end if;
  if not public.hit_rate_limit('log:' || tg_table_name || ':all', 86400, daily_max) then
    return null;
  end if;
  return new;
end $$;

revoke all on function public.limit_anon_log_insert() from public, anon, authenticated;
