-- Sensitive shop, device, payment, branch snapshot and owner mutations
-- write audit rows transactionally; ordinary sync timestamps are ignored.
begin;

insert into auth.users (id, email, phone, raw_user_meta_data)
values
  ('91000000-0000-4000-8000-000000000099', 'audit-admin@beboss.invalid', '+250780000199', '{}'::jsonb),
  ('91000000-0000-4000-8000-000000000098', 'audit-member@beboss.invalid', '+250780000198', '{}'::jsonb);

insert into public.user_roles (user_id, role)
values ('91000000-0000-4000-8000-000000000099', 'admin'::public.app_role);

insert into public.admin_profiles (user_id, email, full_name, role, is_active)
values ('91000000-0000-4000-8000-000000000099', 'audit-admin@beboss.invalid', 'Audit Admin', 'SUPER_ADMIN', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-4000-8000-000000000099', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-4000-8000-000000000099","role":"authenticated","is_anonymous":false,"email":"audit-admin@beboss.invalid"}',
  true
);

insert into public.shop_accounts (id, shop_name, owner_username, owner_phone)
values ('audit-shop-sensitive-01', 'Audit Fixture Shop', 'audit_owner', '+250780000199');

update public.shop_accounts
set subscription_status = 'ACTIVE', remote_kill_switch = true
where id = 'audit-shop-sensitive-01';

update public.shop_accounts
set updated_at = updated_at + 1
where id = 'audit-shop-sensitive-01';

insert into public.shop_users (
  id, shop_sync_key, shop_name, user_id, full_name, username, role, is_active
) values (
  'audit-shop-user-01', 'audit-shop-sensitive-01', 'Audit Fixture Shop',
  'audit-user-01', 'Audit Staff', 'audit_staff', 'CASHIER', true
);
update public.shop_users set role = 'MANAGER' where id = 'audit-shop-user-01';

insert into public.shop_devices (
  id, shop_sync_key, shop_name, device_id, device_name, assigned_user_id, role
) values (
  'audit-device-01', 'audit-shop-sensitive-01', 'Audit Fixture Shop',
  'audit-terminal-01', 'Audit Terminal', 'audit-user-01', 'CASHIER'
);
update public.shop_devices set is_active = false where id = 'audit-device-01';
update public.shop_devices set last_synced_at = last_synced_at + 1 where id = 'audit-device-01';

insert into public.payment_requests (
  id, shop_name, owner_username, owner_phone, amount_rwf, status
) values (
  'audit-payment-01', 'Audit Fixture Shop', 'audit_owner', '+250780000199',
  5000, 'PENDING_VERIFICATION'
);
update public.payment_requests
set status = 'REJECTED', rejection_reason = 'Audit test only'
where id = 'audit-payment-01';

insert into public.unlock_codes (
  id, unlock_code, shop_username, shop_phone, payment_request_id, status
) values (
  'audit-unlock-01', 'BB3-AUDIT-TEST-NOT-VALID', 'audit_owner',
  '+250780000199', 'audit-payment-01', 'ISSUED'
);
update public.unlock_codes set status = 'REVOKED' where id = 'audit-unlock-01';

-- These ledgers are service-role only; execute their fixture writes as the
-- migration test owner while preserving the authenticated actor claim.
reset role;
insert into public.payment_gateway_transactions (
  payment_request_id, provider, provider_reference, provider_transaction_id,
  amount_rwf, currency, status, verified_at
) values (
  'audit-payment-01', 'FLUTTERWAVE', 'audit-ref-01', 'audit-transaction-01',
  5000, 'RWF', 'PENDING', 0
);
update public.payment_gateway_transactions
set status = 'VERIFIED', verified_at = 1760000000000
where provider_reference = 'audit-ref-01';

insert into public.payment_gateway_refunds (
  payment_request_id, provider, provider_transaction_id, idempotency_hash,
  amount_rwf, currency, reason, status, requested_by
) values (
  'audit-payment-01', 'FLUTTERWAVE', 'audit-transaction-01', repeat('a', 64),
  1000, 'RWF', 'Audit test only', 'REQUESTED',
  '91000000-0000-4000-8000-000000000099'
);
update public.payment_gateway_refunds
set status = 'SUCCEEDED', provider_refund_id = 'audit-refund-01'
where idempotency_hash = repeat('a', 64);

insert into public.branch_sync_snapshots (
  id, shop_sync_key, device_id, branch_id, payload_token
) values (
  'audit-snapshot-01', 'audit-shop-sensitive-01', 'audit-terminal-01',
  'main_branch', 'BBSHARE-SENSITIVE-AUDIT-FIXTURE'
);
delete from public.branch_sync_snapshots where id = 'audit-snapshot-01';

insert into public.shop_owner_memberships (
  user_id, shop_id, owner_username, owner_phone, status, revoked_at
) values (
  '91000000-0000-4000-8000-000000000098',
  'audit-shop-sensitive-01', 'audit_owner', '+250780000199', 'ACTIVE', 0
);

-- Revoke via the authenticated Master Admin RPC. The owner membership update
-- and its audit event are one PostgreSQL transaction.
set local role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-4000-8000-000000000099', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-4000-8000-000000000099","role":"authenticated","is_anonymous":false,"email":"audit-admin@beboss.invalid"}',
  true
);
select * from public.admin_revoke_shop_owner_membership_atomic(
  '91000000-0000-4000-8000-000000000098',
  'audit-shop-sensitive-01',
  1760000000000
);

-- A non-admin authenticated account must not be able to revoke an owner.
select set_config('request.jwt.claim.sub', '91000000-0000-4000-8000-000000000098', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-4000-8000-000000000098","role":"authenticated","is_anonymous":false,"email":"audit-member@beboss.invalid"}',
  true
);
do $test$
begin
  begin
    perform * from public.admin_revoke_shop_owner_membership_atomic(
      '91000000-0000-4000-8000-000000000098',
      'audit-shop-sensitive-01',
      1760000000001
    );
    raise exception 'A non-admin account revoked a shop-owner membership.';
  exception when insufficient_privilege then
    null;
  end;
end
$test$;

reset role;
do $test$
declare
  expected text[] := array[
    'SHOP_ACCOUNT_INSERT','SHOP_ACCOUNT_UPDATE',
    'SHOP_USER_ACCESS_INSERT','SHOP_USER_ACCESS_UPDATE',
    'SHOP_DEVICE_ACCESS_INSERT','SHOP_DEVICE_ACCESS_UPDATE',
    'PAYMENT_REQUEST_INSERT','PAYMENT_REQUEST_UPDATE',
    'UNLOCK_CODE_INSERT','UNLOCK_CODE_UPDATE',
    'PAYMENT_GATEWAY_TRANSACTION_INSERT','PAYMENT_GATEWAY_TRANSACTION_UPDATE',
    'PAYMENT_GATEWAY_REFUND_INSERT','PAYMENT_GATEWAY_REFUND_UPDATE',
    'SHOP_OWNER_MEMBERSHIP_INSERT','SHOP_OWNER_MEMBERSHIP_UPDATE',
    'BRANCH_SNAPSHOT_DELETE'
  ];
  action_name text;
  v_count integer;
begin
  foreach action_name in array expected loop
    select count(*) into v_count
    from public.admin_audit_logs
    where action = action_name
      and admin_email = 'audit-admin@beboss.invalid';
    if v_count < 1 then
      raise exception 'Expected transactional sensitive-row audit event %.', action_name;
    end if;
  end loop;

  if exists (
    select 1 from public.admin_audit_logs
    where action like '%UNLOCK_CODE%'
      and details like '%BB3-AUDIT-TEST-NOT-VALID%'
  ) then
    raise exception 'Audit details must never contain the unlock code itself.';
  end if;
  if exists (
    select 1 from public.admin_audit_logs
    where action = 'BRANCH_SNAPSHOT_DELETE'
      and details like '%BBSHARE-SENSITIVE-AUDIT-FIXTURE%'
  ) then
    raise exception 'Audit details must never contain a DataShare payload token.';
  end if;

  if exists (
    select 1 from public.admin_audit_logs
    where target_id = 'audit-device-01'
      and action = 'SHOP_DEVICE_ACCESS_UPDATE'
      and details like '%last_synced_at%'
  ) then
    raise exception 'Ordinary device sync timestamps must not create audit events.';
  end if;
end
$test$;

rollback;
