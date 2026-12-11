-- Direct admin payment approval and shop activation must commit or roll back together.
begin;

insert into auth.users (id, email, phone, raw_user_meta_data)
values
  ('91000000-0000-4000-8000-000000000201', 'direct-unlock-admin@beboss.invalid', '+250780000201', '{}'::jsonb),
  ('91000000-0000-4000-8000-000000000202', 'direct-unlock-member@beboss.invalid', '+250780000202', '{}'::jsonb);

insert into public.user_roles (user_id, role)
values ('91000000-0000-4000-8000-000000000201', 'admin'::public.app_role);

insert into public.admin_profiles (user_id, email, full_name, role, is_active)
values ('91000000-0000-4000-8000-000000000201', 'direct-unlock-admin@beboss.invalid', 'Direct Unlock Admin', 'SUPER_ADMIN', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-4000-8000-000000000201', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-4000-8000-000000000201","role":"authenticated","is_anonymous":false,"email":"direct-unlock-admin@beboss.invalid"}',
  true
);

insert into public.shop_accounts (id, shop_name, owner_username, owner_phone)
values ('direct_unlock_owner_780000101', 'Atomic Direct Unlock Shop', 'direct_unlock_owner', '0780000101');

insert into public.payment_requests (
  id, shop_name, owner_username, owner_phone, provider, payer_phone,
  payer_full_name, status, branch_count, worker_count, device_count, duration_months
) values (
  'DIRECT-UNLOCK-ATOMIC-01', 'Atomic Direct Unlock Shop',
  'direct_unlock_owner', '0780000101', 'MTN MoMo', '0780000199',
  'Direct Unlock Test Payer', 'PENDING_VERIFICATION', 2, 3, 2, 3
);

do $test$
declare
  v_expiry bigint;
  v_retry_expiry bigint;
  v_days integer;
  v_total integer;
  v_monthly integer;
  v_already boolean;
  v_status text;
  v_approval text;
  v_auto_unlocked bigint;
begin
  select result.subscription_expires_at, result.days, result.total_rwf,
         result.monthly_fee_rwf, result.already_approved
    into v_expiry, v_days, v_total, v_monthly, v_already
  from public.admin_direct_auto_unlock_payment_atomic(
    'DIRECT-UNLOCK-ATOMIC-01',
    'Regression test: verified the matching merchant settlement.'
  ) as result;

  if v_days <> 90 or v_total <> 35100 or v_monthly <> 13000 or v_already then
    raise exception 'Unexpected direct-unlock plan result: days %, total %, monthly %, already %.',
      v_days, v_total, v_monthly, v_already;
  end if;

  select status, approval_mode into v_status, v_approval
  from public.payment_requests where id = 'DIRECT-UNLOCK-ATOMIC-01';
  select subscription_status, auto_unlocked_at
    into v_status, v_auto_unlocked
  from public.shop_accounts where id = 'direct_unlock_owner_780000101';

  if v_status <> 'ACTIVE' or v_auto_unlocked <= 0 then
    raise exception 'The shop entitlement was not activated by the payment transaction.';
  end if;

  if not exists (
    select 1 from public.payment_requests
    where id = 'DIRECT-UNLOCK-ATOMIC-01'
      and status = 'APPROVED'
      and approval_mode = 'DIRECT_AUTO_UNLOCK'
      and generated_unlock_code = ''
      and verified_by_admin = 'BeBoss Admin (direct-unlock-admin@beboss.invalid)'
  ) then
    raise exception 'The payment approval record is incomplete.';
  end if;

  if v_expiry <= public.now_ms() + 89::bigint * 86400000 then
    raise exception 'The expected 90-day entitlement extension was not applied.';
  end if;

  select result.subscription_expires_at, result.already_approved
    into v_retry_expiry, v_already
  from public.admin_direct_auto_unlock_payment_atomic(
    'DIRECT-UNLOCK-ATOMIC-01', ''
  ) as result;
  if not v_already or v_retry_expiry <> v_expiry then
    raise exception 'An idempotent retry extended the same payment more than once.';
  end if;

  if not exists (
    select 1 from public.admin_audit_logs
    where admin_email = 'direct-unlock-admin@beboss.invalid'
      and action = 'PAYMENT_REQUEST_UPDATE'
      and target_id = 'DIRECT-UNLOCK-ATOMIC-01'
  ) or not exists (
    select 1 from public.admin_audit_logs
    where admin_email = 'direct-unlock-admin@beboss.invalid'
      and action = 'SHOP_ACCOUNT_UPDATE'
      and target_id = 'direct_unlock_owner_780000101'
  ) then
    raise exception 'Direct payment activation did not write both transactional audit events.';
  end if;
end
$test$;

-- A forced failure during the shop update must roll the earlier payment update
-- and its audit row back with the same PostgreSQL transaction.
reset role;

create or replace function public.test_fail_direct_unlock_shop_update()
returns trigger
language plpgsql
set search_path = ''
as $function$
begin
  if new.id = 'direct_unlock_rollback_owner_780000102'
     and new.subscription_status = 'ACTIVE' then
    raise exception 'intentional direct-unlock transaction rollback fixture';
  end if;
  return new;
end;
$function$;

create trigger test_fail_direct_unlock_shop_update
before update of subscription_status on public.shop_accounts
for each row execute function public.test_fail_direct_unlock_shop_update();

set local role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-4000-8000-000000000201', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-4000-8000-000000000201","role":"authenticated","is_anonymous":false,"email":"direct-unlock-admin@beboss.invalid"}',
  true
);

insert into public.shop_accounts (id, shop_name, owner_username, owner_phone)
values ('direct_unlock_rollback_owner_780000102', 'Rollback Direct Unlock Shop', 'direct_unlock_rollback_owner', '0780000102');

insert into public.payment_requests (
  id, shop_name, owner_username, owner_phone, status,
  branch_count, worker_count, device_count, duration_months
) values (
  'DIRECT-UNLOCK-ROLLBACK-01', 'Rollback Direct Unlock Shop',
  'direct_unlock_rollback_owner', '0780000102', 'PENDING_VERIFICATION',
  1, 1, 1, 1
);

do $test$
declare
  v_failed boolean := false;
begin
  begin
    perform result.* from public.admin_direct_auto_unlock_payment_atomic(
      'DIRECT-UNLOCK-ROLLBACK-01',
      'Regression test: verified the matching merchant settlement.'
    ) as result;
  exception when others then
    if sqlerrm not like '%intentional direct-unlock transaction rollback fixture%' then
      raise;
    end if;
    v_failed := true;
  end;

  if not v_failed then
    raise exception 'The forced shop update did not fail.';
  end if;

  if (select status from public.payment_requests where id = 'DIRECT-UNLOCK-ROLLBACK-01') <> 'PENDING_VERIFICATION'
     or (select subscription_status from public.shop_accounts where id = 'direct_unlock_rollback_owner_780000102') <> 'TRIAL' then
    raise exception 'The payment or shop state escaped a failed direct-unlock transaction.';
  end if;

  if exists (
    select 1 from public.admin_audit_logs
    where target_id = 'DIRECT-UNLOCK-ROLLBACK-01'
      and action = 'PAYMENT_REQUEST_UPDATE'
  ) then
    raise exception 'The payment audit event escaped a failed direct-unlock transaction.';
  end if;
end
$test$;

reset role;
drop trigger test_fail_direct_unlock_shop_update on public.shop_accounts;
drop function public.test_fail_direct_unlock_shop_update();

-- A signed-in non-admin cannot run the privileged activation RPC.
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-4000-8000-000000000202', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-4000-8000-000000000202","role":"authenticated","is_anonymous":false,"email":"direct-unlock-member@beboss.invalid"}',
  true
);

do $test$
begin
  begin
    perform result.* from public.admin_direct_auto_unlock_payment_atomic(
      'DIRECT-UNLOCK-ROLLBACK-01', 'Unauthorized member test note.'
    ) as result;
    raise exception 'A non-admin user activated a shop subscription.';
  exception when insufficient_privilege then
    null;
  end;
end
$test$;

rollback;
