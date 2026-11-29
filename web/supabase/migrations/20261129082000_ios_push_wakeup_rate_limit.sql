-- Limit best-effort silent APNs sync wake-ups to at most one per enrolled
-- iPhone every 20 minutes. This avoids APNs background-push throttling.
alter table public.ios_push_tokens
  add column if not exists last_sync_wakeup_at bigint not null default 0;

create index if not exists ios_push_tokens_wakeup_idx
  on public.ios_push_tokens (shop_id, last_sync_wakeup_at)
  where is_active = true;

comment on column public.ios_push_tokens.last_sync_wakeup_at is
  'Server-side rate limit for best-effort APNs background sync wakeups.';
