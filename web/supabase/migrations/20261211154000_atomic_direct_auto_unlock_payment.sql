begin;

-- A manually verified payment and the paid shop entitlement are one state
-- transition.  Row/advisory locks prevent two administrators or retries from
-- extending the same request twice.  The existing sensitive-row audit triggers
-- participate in this same transaction and therefore roll back with it.
create or replace function public.admin_direct_auto_unlock_payment_atomic(
  p_request_id text,
  p_verification_note text
)
returns table (
  shop_id text,
  days integer,
  total_rwf integer,
  monthly_fee_rwf integer,
  subscription_expires_at bigint,
  already_approved boolean
)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_request public.payment_requests%rowtype;
  v_shop public.shop_accounts%rowtype;
  v_shop_id text;
  v_now_ms bigint;
  v_new_expiry bigint;
  v_days integer;
  v_expected_total integer;
  v_monthly integer;
  v_note text := pg_catalog.left(pg_catalog.btrim(coalesce(p_verification_note, '')), 500);
  v_admin_email text;
begin
  if not coalesce(public.is_beboss_admin(), false) then
    raise exception 'Forbidden: master admin access required for direct payment activation.'
      using errcode = '42501';
  end if;

  if p_request_id is null or pg_catalog.length(pg_catalog.btrim(p_request_id)) < 1
     or pg_catalog.length(p_request_id) > 200 then
    raise exception 'A valid payment request ID is required.'
      using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('beboss-direct-unlock:' || p_request_id, 981245)
  );

  select request.*
    into v_request
  from public.payment_requests as request
  where request.id = p_request_id
  for update;

  if not found then
    raise exception 'Payment request not found.';
  end if;

  if v_request.duration_months not in (1, 3, 6, 12)
     or v_request.branch_count < 1 or v_request.branch_count > 1000
     or v_request.worker_count < 1 or v_request.worker_count > 10000
     or v_request.device_count < 1 or v_request.device_count > 1000 then
    raise exception 'The saved shop plan has invalid limits or billing duration.';
  end if;

  v_shop_id := public.computed_shop_sync_key(v_request.owner_username, v_request.owner_phone);

  select shop.*
    into v_shop
  from public.shop_accounts as shop
  where shop.id = v_shop_id
  for update;

  if not found then
    raise exception 'No registered BeBoss shop matches this payment.';
  end if;

  if pg_catalog.lower(pg_catalog.btrim(v_shop.owner_username))
       <> pg_catalog.lower(pg_catalog.btrim(v_request.owner_username))
     or pg_catalog.right(pg_catalog.regexp_replace(coalesce(v_shop.owner_phone, ''), '[^0-9]', '', 'g'), 9)
       <> pg_catalog.right(pg_catalog.regexp_replace(coalesce(v_request.owner_phone, ''), '[^0-9]', '', 'g'), 9) then
    raise exception 'The payment owner does not exactly match the registered BeBoss shop.';
  end if;

  if v_shop.remote_kill_switch then
    raise exception 'This BeBoss shop is disabled by BeBoss Support and cannot be unlocked by payment approval.';
  end if;

  v_expected_total := public.compute_expected_subscription_fee(
    v_request.branch_count, v_request.worker_count,
    v_request.duration_months, v_request.device_count
  );
  v_monthly := public.compute_expected_subscription_fee(
    v_request.branch_count, v_request.worker_count, 1, v_request.device_count
  );
  if v_request.amount_rwf <> v_expected_total then
    raise exception 'The payment amount does not match the current server-priced shop plan.';
  end if;

  v_days := v_request.duration_months * 30;
  v_now_ms := floor(extract(epoch from pg_catalog.clock_timestamp()) * 1000)::bigint;
  v_admin_email := coalesce(nullif(auth.jwt() ->> 'email', ''), 'admin');

  -- Idempotent retry: an already-finalized direct activation must not add the
  -- same paid days a second time.
  if v_request.status = 'APPROVED' then
    if v_request.approval_mode <> 'DIRECT_AUTO_UNLOCK'
       or v_request.generated_unlock_code <> '' then
      raise exception 'This payment was already approved with an unlock code or another approval method.';
    end if;

    if v_shop.subscription_status = 'ACTIVE'
       and v_shop.subscription_expires_at > v_now_ms then
      return query
        select v_shop_id, v_days, v_expected_total, v_monthly,
               v_shop.subscription_expires_at, true;
      return;
    end if;

    raise exception 'This payment was approved previously, but its shop entitlement is not currently active. Inspect the shop record before retrying.';
  end if;

  if v_request.status not in ('PENDING_VERIFICATION', 'REJECTED') then
    raise exception 'This payment claim is not eligible for direct approval.';
  end if;

  -- Even a provider-verified request receives a server-generated verification
  -- note from the admin service.  This also satisfies the DB approval trigger
  -- for manually checked merchant-portal payments.
  if pg_catalog.length(v_note) < 5 then
    raise exception 'A provider verification record or administrator verification note is required.';
  end if;

  update public.payment_requests
     set status = 'APPROVED',
         approval_mode = 'DIRECT_AUTO_UNLOCK',
         generated_unlock_code = '',
         verified_by_admin = 'BeBoss Admin (' || pg_catalog.left(v_admin_email, 220) || ')',
         admin_verification_note = v_note,
         rejection_reason = '',
         updated_at = v_now_ms
   where id = v_request.id;

  v_new_expiry := greatest(coalesce(v_shop.subscription_expires_at, 0), v_now_ms)
    + v_days::bigint * 86400000;

  update public.shop_accounts
     set subscription_status = 'ACTIVE',
         subscription_expires_at = v_new_expiry,
         branch_count = greatest(v_request.branch_count, 1),
         worker_count = greatest(v_request.worker_count, 1),
         device_count = greatest(v_request.device_count, 1),
         device_limit = greatest(v_request.device_count, 1),
         monthly_fee_rwf = v_monthly,
         auto_unlocked_at = v_now_ms,
         updated_at = v_now_ms
   where id = v_shop_id;

  return query
    select v_shop_id, v_days, v_expected_total, v_monthly, v_new_expiry, false;
end;
$function$;

revoke all on function public.admin_direct_auto_unlock_payment_atomic(text, text)
  from public, anon;
grant execute on function public.admin_direct_auto_unlock_payment_atomic(text, text)
  to authenticated;

comment on function public.admin_direct_auto_unlock_payment_atomic(text, text)
  is 'Master-admin-only direct payment activation. Atomically approves a verified payment and updates the matched shop entitlement once, with row locks and transactional audit triggers.';

commit;
