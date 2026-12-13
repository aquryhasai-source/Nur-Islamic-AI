-- 013_schedule_daily_reel_dispatch.sql
--
-- Schedules a daily pg_cron job at 22:15 UTC (03:45 IST) to trigger the GitHub
-- "Generate Daily Hadith Reel" workflow on main with queue_next=true, well ahead
-- of the 03:30 UTC (09:00 IST) social post.
--
-- Requires Vault secret `github_actions_token` (fine-grained PAT for
-- aquryhasai-source/Nur-Islamic-AI with Actions read/write). Skips safely if the
-- Vault secret is not set yet or if a Reel is already queued for that date.

do $block$
begin
  if not exists (
    select 1 from cron.job where jobname = 'generate-daily-hadith-reel'
  ) then
    perform cron.schedule(
      'generate-daily-hadith-reel',
      '15 22 * * *',
      $cmd$
  select net.http_post(
    url := 'https://api.github.com/repos/aquryhasai-source/Nur-Islamic-AI/actions/workflows/generate-daily-hadith-reel.yml/dispatches',
    headers := jsonb_build_object(
      'Accept', 'application/vnd.github+json',
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'github_actions_token'),
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'Nur-Islamic-AI-pg-cron',
      'Content-Type', 'application/json'
    ),
    body := jsonb_build_object(
      'ref', 'main',
      'inputs', jsonb_build_object('queue_next', 'true')
    )
  )
  where exists (
    select 1
    from vault.decrypted_secrets
    where name = 'github_actions_token'
      and length(coalesce(decrypted_secret, '')) > 0
  )
  and not exists (
    select 1
    from public.daily_reels
    where post_date = ((now() at time zone 'UTC') + interval '20 hours 30 minutes')::date
  );
      $cmd$
    );
  end if;
end $block$;
