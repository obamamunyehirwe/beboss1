-- Keep only the private redemption function elevated. The public RPC wrapper
-- must run with caller privileges so SECURITY DEFINER behavior stays isolated.
create or replace function public.redeem_shop_device_invite(
  p_shop_sync_key text,
  p_code_hash text,
  p_device_id text,
  p_device_name text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select beboss_private.redeem_shop_device_invite(
    p_shop_sync_key, p_code_hash, p_device_id, p_device_name
  );
$$;

revoke all on function public.redeem_shop_device_invite(text, text, text, text) from public;
grant execute on function public.redeem_shop_device_invite(text, text, text, text) to anon, authenticated, service_role;
comment on function public.redeem_shop_device_invite(text, text, text, text) is
  'Caller-privilege wrapper for the private invitation redemption function. Private implementation performs the atomic row-lock and one-use check.';
