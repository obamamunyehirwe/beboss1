begin;

create or replace function public.redeem_beboss_unlock_code(
  p_shop_sync_key text,
  p_unlock_code_id text,
  p_unlock_code text,
  p_plan_days integer
)
returns table (
  subscription_status text,
  subscription_expires_at bigint,
  redeemed_at bigint,
  already_redeemed boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_shop public.shop_accounts%rowtype;
  v_code public.unlock_codes%rowtype;
  v_now_ms bigint;
  v_new_expiry bigint;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Only the trusted BeBoss subscription service may redeem an unlock code.';
  end if;

  if p_shop_sync_key is null or length(p_shop_sync_key) < 3 or length(p_shop_sync_key) > 200
     or p_unlock_code_id is null or length(p_unlock_code_id) < 1 or length(p_unlock_code_id) > 200
     or p_unlock_code is null or length(p_unlock_code) < 8 or length(p_unlock_code) > 512
     or p_plan_days is null or p_plan_days < 1 or p_plan_days > 800 then
    raise exception 'The BeBoss activation request is invalid.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(p_shop_sync_key, 981245)
  );

  select shop.*
    into v_shop
  from public.shop_accounts as shop
  where shop.id = p_shop_sync_key
  for update;

  if not found then
    raise exception 'The registered BeBoss shop could not be found.';
  end if;

  if v_shop.remote_kill_switch then
    raise exception 'This BeBoss shop is disabled by BeBoss support.';
  end if;

  if upper(coalesce(v_shop.subscription_status, '')) = 'SUSPENDED' then
    raise exception 'This BeBoss subscription is suspended. Contact BeBoss support before activation.';
  end if;

  select code.*
    into v_code
  from public.unlock_codes as code
  where code.id = p_unlock_code_id
    and code.unlock_code = p_unlock_code
    and lower(code.shop_username) = lower(v_shop.owner_username)
    and right(pg_catalog.regexp_replace(coalesce(code.shop_phone, ''), '[^0-9]', '', 'g'), 9)
        = right(pg_catalog.regexp_replace(coalesce(v_shop.owner_phone, ''), '[^0-9]', '', 'g'), 9)
  for update;

  if not found then
    raise exception 'This unlock code was not issued for the registered shop owner.';
  end if;

  if v_code.plan_days <> p_plan_days then
    raise exception 'The unlock duration does not match the issued payment plan.';
  end if;

  if upper(coalesce(v_code.status, '')) = 'REDEEMED' then
    return query
      select v_shop.subscription_status,
             v_shop.subscription_expires_at,
             coalesce(v_code.redeemed_at, 0),
             true;
    return;
  end if;

  if upper(coalesce(v_code.status, '')) <> 'ISSUED' then
    raise exception 'This unlock code has been revoked or is no longer available.';
  end if;

  v_now_ms := floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  v_new_expiry := greatest(coalesce(v_shop.subscription_expires_at, 0), v_now_ms)
    + p_plan_days::bigint * 86400000;

  update public.unlock_codes
     set status = 'REDEEMED',
         redeemed_at = v_now_ms
   where id = v_code.id
     and status = 'ISSUED';

  if not found then
    raise exception 'Another device redeemed this activation code first.';
  end if;

  update public.shop_accounts
     set subscription_status = 'ACTIVE',
         subscription_expires_at = v_new_expiry,
         updated_at = v_now_ms
   where id = p_shop_sync_key;

  if v_code.payment_request_id is not null then
    update public.payment_requests
       set status = 'REDEEMED',
           updated_at = v_now_ms
     where id = v_code.payment_request_id
       and lower(owner_username) = lower(v_shop.owner_username);
  else
    update public.payment_requests
       set status = 'REDEEMED',
           updated_at = v_now_ms
     where generated_unlock_code = p_unlock_code
       and lower(owner_username) = lower(v_shop.owner_username);
  end if;

  return query
    select 'ACTIVE'::text, v_new_expiry, v_now_ms, false;
end;
$function$;

revoke all on function public.redeem_beboss_unlock_code(text, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.redeem_beboss_unlock_code(text, text, text, integer)
  to service_role;

comment on function public.redeem_beboss_unlock_code(text, text, text, integer)
  is 'Atomically redeems a previously issued BeBoss BB3/BB2 code once and extends the matched shop account entitlement. Trusted service-role Edge Functions only.';

commit;