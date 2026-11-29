-- Shop staff identities in shop_users are text IDs, not necessarily auth.users UUIDs.
alter table public.ios_push_tokens
  drop constraint if exists ios_push_tokens_user_id_fkey;

alter table public.ios_push_tokens
  alter column user_id type text using user_id::text;

comment on column public.ios_push_tokens.user_id is
  'BeBoss shop_users.user_id; this is a shop-scoped staff identifier and is not assumed to be an auth.users UUID.';
