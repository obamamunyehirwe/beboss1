-- Transactional audit coverage for sensitive shop, payment, device and owner
-- state. Each audit row is inserted by an AFTER trigger in the same transaction
-- as the changed row, so an audit failure aborts the originating mutation.
begin;

create or replace function public.audit_sensitive_admin_row_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_old jsonb := '{}'::jsonb;
  v_new jsonb := '{}'::jsonb;
  v_sensitive_fields text[];
  v_changed_fields text[] := array[]::text[];
  v_field text;
  v_actor text;
  v_target text;
  v_action text;
  v_table text := TG_TABLE_NAME;
  v_status text;
  v_details text;
  v_claims jsonb;
begin
  if TG_OP <> 'INSERT' then
    v_old := to_jsonb(OLD);
  end if;
  if TG_OP <> 'DELETE' then
    v_new := to_jsonb(NEW);
  end if;

  v_sensitive_fields := case v_table
    when 'shop_accounts' then array[
      'subscription_status','subscription_expires_at','branch_count','worker_count',
      'device_count','device_limit','monthly_fee_rwf','auto_unlocked_at',
      'remote_kill_switch','min_app_version','admin_notes','admin_whatsapp','lan_sync_secret'
    ]::text[]
    when 'shop_users' then array[
      'role','is_active','assigned_branch_id','assigned_branch_name'
    ]::text[]
    when 'shop_devices' then array[
      'is_active','assigned_user_id','assigned_username','role','branch_id','is_owner_primary','join_code'
    ]::text[]
    when 'payment_requests' then array[
      'status','approval_mode','generated_unlock_code','verified_by_admin',
      'admin_verification_note','rejection_reason','gateway_verified_at',
      'gateway_refund_status','gateway_refunded_amount_rwf'
    ]::text[]
    when 'unlock_codes' then array[
      'status','payment_request_id','issued_by_admin','redeemed_at'
    ]::text[]
    when 'payment_gateway_transactions' then array[
      'status','provider_transaction_id','amount_rwf','currency','verified_at','failure_reason'
    ]::text[]
    when 'payment_gateway_refunds' then array[
      'status','provider_refund_id','provider_status','amount_rwf'
    ]::text[]
    when 'shop_owner_memberships' then array[
      'status','revoked_at'
    ]::text[]
    when 'branch_sync_snapshots' then array['id']::text[]
    else array[]::text[]
  end;

  if cardinality(v_sensitive_fields) = 0 then
    if TG_OP = 'DELETE' then return OLD; else return NEW; end if;
  end if;

  if TG_OP = 'UPDATE' then
    foreach v_field in array v_sensitive_fields loop
      if (v_old -> v_field) is distinct from (v_new -> v_field) then
        v_changed_fields := array_append(v_changed_fields, v_field);
      end if;
    end loop;
    if cardinality(v_changed_fields) = 0 then
      return NEW;
    end if;
  else
    v_changed_fields := v_sensitive_fields;
  end if;

  v_claims := coalesce(auth.jwt(), '{}'::jsonb);
  v_actor := coalesce(
    nullif(v_claims ->> 'email', ''),
    nullif(v_new ->> 'verified_by_admin', ''),
    nullif(v_new ->> 'issued_by_admin', ''),
    case
      when v_claims ->> 'role' = 'service_role' then 'service_role'
      when v_claims ->> 'sub' is not null then 'authenticated-user'
      else 'database-operation'
    end
  );

  v_target := coalesce(
    nullif(v_new ->> 'id', ''),
    nullif(v_old ->> 'id', ''),
    nullif(v_new ->> 'payment_request_id', ''),
    nullif(v_old ->> 'payment_request_id', ''),
    ''
  );

  v_action := case v_table
    when 'shop_accounts' then 'SHOP_ACCOUNT'
    when 'shop_users' then 'SHOP_USER_ACCESS'
    when 'shop_devices' then 'SHOP_DEVICE_ACCESS'
    when 'payment_requests' then 'PAYMENT_REQUEST'
    when 'unlock_codes' then 'UNLOCK_CODE'
    when 'payment_gateway_transactions' then 'PAYMENT_GATEWAY_TRANSACTION'
    when 'payment_gateway_refunds' then 'PAYMENT_GATEWAY_REFUND'
    when 'shop_owner_memberships' then 'SHOP_OWNER_MEMBERSHIP'
    when 'branch_sync_snapshots' then 'BRANCH_SNAPSHOT'
    else 'SENSITIVE_ROW'
  end || '_' || TG_OP;

  v_status := coalesce(
    nullif(v_new ->> 'status', ''),
    nullif(v_new ->> 'subscription_status', ''),
    nullif(v_new ->> 'gateway_refund_status', ''),
    nullif(v_new ->> 'is_active', ''),
    nullif(v_old ->> 'status', ''),
    nullif(v_old ->> 'subscription_status', ''),
    ''
  );

  -- Log field names and state only. Never copy unlock codes, phones,
  -- passwords, provider credentials, tokens or manual verification notes.
  v_details := left(concat_ws(
    '; ',
    'table=' || v_table,
    'operation=' || TG_OP,
    'changed_fields=' || array_to_string(v_changed_fields, ','),
    case when v_status <> '' then 'resulting_state=' || v_status else null end
  ), 1000);

  insert into public.admin_audit_logs (
    id, admin_email, action, target_id, details, created_at
  ) values (
    gen_random_uuid()::text,
    left(v_actor, 254),
    v_action,
    v_target,
    v_details,
    (extract(epoch from clock_timestamp()) * 1000)::bigint
  );

  if TG_OP = 'DELETE' then return OLD; else return NEW; end if;
end;
$function$;

revoke all on function public.audit_sensitive_admin_row_mutation()
  from public, anon, authenticated, service_role;

drop trigger if exists audit_sensitive_shop_accounts on public.shop_accounts;
create trigger audit_sensitive_shop_accounts
after insert or update or delete on public.shop_accounts
for each row execute function public.audit_sensitive_admin_row_mutation();

drop trigger if exists audit_sensitive_shop_users on public.shop_users;
create trigger audit_sensitive_shop_users
after insert or update or delete on public.shop_users
for each row execute function public.audit_sensitive_admin_row_mutation();

drop trigger if exists audit_sensitive_shop_devices on public.shop_devices;
create trigger audit_sensitive_shop_devices
after insert or update or delete on public.shop_devices
for each row execute function public.audit_sensitive_admin_row_mutation();

drop trigger if exists audit_sensitive_payment_requests on public.payment_requests;
create trigger audit_sensitive_payment_requests
after insert or update or delete on public.payment_requests
for each row execute function public.audit_sensitive_admin_row_mutation();

drop trigger if exists audit_sensitive_unlock_codes on public.unlock_codes;
create trigger audit_sensitive_unlock_codes
after insert or update or delete on public.unlock_codes
for each row execute function public.audit_sensitive_admin_row_mutation();

drop trigger if exists audit_sensitive_payment_gateway_transactions on public.payment_gateway_transactions;
create trigger audit_sensitive_payment_gateway_transactions
after insert or update or delete on public.payment_gateway_transactions
for each row execute function public.audit_sensitive_admin_row_mutation();

drop trigger if exists audit_sensitive_payment_gateway_refunds on public.payment_gateway_refunds;
create trigger audit_sensitive_payment_gateway_refunds
after insert or update or delete on public.payment_gateway_refunds
for each row execute function public.audit_sensitive_admin_row_mutation();

drop trigger if exists audit_sensitive_shop_owner_memberships on public.shop_owner_memberships;
create trigger audit_sensitive_shop_owner_memberships
after insert or update or delete on public.shop_owner_memberships
for each row execute function public.audit_sensitive_admin_row_mutation();

-- Snapshot storage churn is intentionally not audited. Only deletion of a
-- retained branch snapshot creates a security-relevant audit event.
drop trigger if exists audit_sensitive_branch_snapshot_delete on public.branch_sync_snapshots;
create trigger audit_sensitive_branch_snapshot_delete
after delete on public.branch_sync_snapshots
for each row execute function public.audit_sensitive_admin_row_mutation();

-- Revoke owner membership with the authenticated administrator identity.
-- The trigger writes the audit row in the same transaction as this update.
create or replace function public.admin_revoke_shop_owner_membership_atomic(
  p_user_id uuid,
  p_shop_id text,
  p_revoked_at bigint default ((extract(epoch from clock_timestamp()) * 1000)::bigint)
)
returns table(membership_id uuid, revoked_at bigint)
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_id uuid;
  v_revoked_at bigint;
begin
  if auth.uid() is null or not public.is_beboss_admin() then
    raise exception 'Forbidden: administrator permission is required to revoke a shop owner membership.'
      using errcode = '42501';
  end if;
  if p_user_id is null or p_shop_id is null or length(btrim(p_shop_id)) < 3
     or p_revoked_at <= 0 then
    raise exception 'A valid owner and shop membership are required.'
      using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_shop_id || ':' || p_user_id::text, 29));

  select m.id into v_id
  from public.shop_owner_memberships m
  where m.user_id = p_user_id
    and m.shop_id = p_shop_id
    and m.status = 'ACTIVE'
    and m.revoked_at = 0
  for update;

  if not found then
    raise exception 'No active owner membership was found for this user and shop.'
      using errcode = 'P0002';
  end if;

  update public.shop_owner_memberships m
  set status = 'REVOKED',
      revoked_at = p_revoked_at
  where m.id = v_id
  returning m.revoked_at into v_revoked_at;

  return query select v_id, v_revoked_at;
end;
$function$;

revoke all on function public.admin_revoke_shop_owner_membership_atomic(uuid, text, bigint)
  from public, anon, service_role;
grant execute on function public.admin_revoke_shop_owner_membership_atomic(uuid, text, bigint)
  to authenticated;

alter function public.audit_sensitive_admin_row_mutation()
  set search_path = pg_catalog, public;
alter function public.admin_revoke_shop_owner_membership_atomic(uuid, text, bigint)
  set search_path = pg_catalog, public;

commit;
