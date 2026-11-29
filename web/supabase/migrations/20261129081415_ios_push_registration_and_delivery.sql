-- Server-only APNs device-token registry for enrolled BeBoss iPhones.
-- Client roles cannot read or modify this table; ios-device-auth uses service_role.
create table if not exists public.ios_push_tokens (
  id uuid primary key default gen_random_uuid(),
  shop_id text not null references public.shop_accounts(id) on delete cascade,
  device_id text not null check (device_id ~ '^IOS:[0-9a-fA-F-]{36}$'),
  user_id uuid not null references auth.users(id) on delete cascade,
  branch_id text not null default '',
  apns_token text not null check (apns_token ~ '^[a-f0-9]{64,256}$'),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  environment text not null check (environment in ('sandbox','production')),
  is_active boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (shop_id, device_id)
);

create index if not exists ios_push_tokens_active_shop_idx
  on public.ios_push_tokens (shop_id, branch_id)
  where is_active = true;

alter table public.ios_push_tokens enable row level security;
revoke all on table public.ios_push_tokens from public, anon, authenticated;
grant select, insert, update, delete on table public.ios_push_tokens to service_role;

comment on table public.ios_push_tokens is
  'Server-only APNs endpoint registry for enrolled BeBoss iPhones. Raw APNs tokens are never exposed to client roles.';
