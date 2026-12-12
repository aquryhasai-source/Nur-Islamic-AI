-- Animated Reels prepared ahead of time; post-daily-hadith-social posts the one for today.
create table if not exists public.daily_reels (
  post_date date primary key,
  hadith_id bigint not null,
  video_url text not null,
  created_at timestamptz not null default now()
);
alter table public.daily_reels enable row level security;
revoke all on public.daily_reels from anon, authenticated;

-- Record what was posted and what Facebook / Instagram answered.
alter table public.social_posts_sent
  add column if not exists video_source text,
  add column if not exists results jsonb;
