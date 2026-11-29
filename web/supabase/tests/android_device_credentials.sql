-- Transactional tenant-isolation regression test for authenticated Android device sync.
-- Run with: supabase test db
-- All fixture rows and the temporary assertion function are rolled back.
begin;

insert into public.shop_accounts (
  id, shop_name, owner_name, owner_username, owner_phone
) values
  ('__beboss_device_test_shop_a__', 'Device Auth Test A', 'Test Owner A', 'device_test_a', '+250780000001'),
  ('__beboss_device_test_shop_b__', 'Device Auth Test B', 'Test Owner B', 'device_test_b', '+250780000002')
on conflict (id) do nothing;

insert into public.shop_devices (
  id, shop_sync_key, shop_name, device_id, device_name,
  assigned_user_id, assigned_username, assigned_user_name,
  role, branch_id, branch_name, is_owner_primary, is_active,
  monthly_fee_addon_rwf
) values (
  '__beboss_device_test_record_a__',
  '__beboss_device_test_shop_a__',
  'Device Auth Test A',
  'DEV-TEST-ANDROID-001',
  'Migration test terminal',
  'device-test-owner-user',
  'device_test_a',
  'Test Owner A',
  'OWNER',
  'main_branch',
  'Main Store',
  true,
  true,
  0
)
on conflict (id) do update set
  device_id = excluded.device_id,
  assigned_user_id = excluded.assigned_user_id,
  role = excluded.role,
  is_active = true;

-- A second active terminal deliberately has no credential at first. This proves
-- the shop-wide legacy cutover cannot happen just because the current device enrolled.
insert into public.shop_devices (
  id, shop_sync_key, shop_name, device_id, device_name,
  assigned_user_id, assigned_username, assigned_user_name,
  role, branch_id, branch_name, is_owner_primary, is_active,
  monthly_fee_addon_rwf
) values (
  '__beboss_device_test_record_b__',
  '__beboss_device_test_shop_a__',
  'Device Auth Test A',
  'DEV-TEST-ANDROID-002',
  'Unenrolled migration test terminal',
  'device-test-manager-user',
  'device_test_manager',
  'Test Manager',
  'MANAGER',
  'main_branch',
  'Main Store',
  false,
  true,
  0
)
on conflict (id) do update set
  device_id = excluded.device_id,
  assigned_user_id = excluded.assigned_user_id,
  role = excluded.role,
  is_active = true;

insert into beboss_private.android_device_credentials (
  shop_id, device_id, device_record_id, assigned_user_id, actor_role,
  access_token_hash, refresh_token_hash,
  access_expires_at, refresh_expires_at,
  revoked_at
) values (
  '__beboss_device_test_shop_a__',
  'DEV-TEST-ANDROID-001',
  '__beboss_device_test_record_a__',
  'device-test-owner-user',
  'OWNER',
  encode(extensions.digest(convert_to(repeat('a', 64), 'UTF8'), 'sha256'), 'hex'),
  encode(extensions.digest(convert_to(repeat('b', 64), 'UTF8'), 'sha256'), 'hex'),
  public.now_ms() + 3600000,
  public.now_ms() + 86400000,
  0
)
on conflict (shop_id, device_id) do update set
  access_token_hash = excluded.access_token_hash,
  refresh_token_hash = excluded.refresh_token_hash,
  access_expires_at = excluded.access_expires_at,
  refresh_expires_at = excluded.refresh_expires_at,
  revoked_at = 0;

create or replace function public._assert_android_device_tenant_test(
  p_expected_shop text,
  p_other_shop text,
  p_expected_role text,
  p_expected_device text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $function$
declare
  v_shop text;
  v_role text;
  v_device text;
  v_expected_count bigint;
  v_other_count bigint;
begin
  v_shop := public.current_shop_sync_key();
  v_role := public.current_shop_actor_role();
  v_device := public.current_shop_device_id();

  if v_shop <> p_expected_shop then
    raise exception 'Expected tenant %, received %', p_expected_shop, v_shop;
  end if;
  if v_role <> p_expected_role then
    raise exception 'Expected actor role %, received %', p_expected_role, v_role;
  end if;
  if v_device <> p_expected_device then
    raise exception 'Expected device %, received %', p_expected_device, v_device;
  end if;

  select count(*) into v_expected_count
  from public.shop_accounts
  where id = p_expected_shop;
  select count(*) into v_other_count
  from public.shop_accounts
  where id = p_other_shop;

  if (p_expected_shop = '' and v_expected_count <> 0)
     or (p_expected_shop <> '' and v_expected_count <> 1) then
    raise exception 'Tenant RLS did not return the expected shop row.';
  end if;
  if v_other_count <> 0 then
    raise exception 'Cross-tenant shop row leaked through RLS.';
  end if;
end;
$function$;

grant execute on function public._assert_android_device_tenant_test(text,text,text,text) to anon;

set local role anon;

-- The staff SECURITY DEFINER helper is never exposed to anonymous callers.
do $function$
begin
  if has_function_privilege('anon', 'public.is_beboss_staff()', 'EXECUTE') then
    raise exception 'Anonymous callers can execute the platform staff predicate.';
  end if;
  if has_function_privilege('anon', 'public.is_beboss_admin()', 'EXECUTE') then
    raise exception 'Anonymous callers can execute the platform administrator predicate.';
  end if;
  if has_function_privilege('anon', 'beboss_private.is_beboss_staff_internal()', 'EXECUTE') then
    raise exception 'Anonymous callers can execute the private staff predicate.';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.current_shop_sync_key()'::regprocedure) then
    raise exception 'The public tenant resolver must be SECURITY INVOKER.';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.current_shop_actor_role()'::regprocedure) then
    raise exception 'The public actor-role resolver must be SECURITY INVOKER.';
  end if;
  if (select prosecdef from pg_proc where oid = 'public.current_shop_device_id()'::regprocedure) then
    raise exception 'The public device-id resolver must be SECURITY INVOKER.';
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'shop_accounts'
      and policyname = 'Tenant read shop_accounts'
      and 'anon' = any(roles)
  ) then
    raise exception 'The anonymous tenant-only shop account read policy is missing.';
  end if;
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'shop_accounts'
      and policyname = 'Staff read shop_accounts'
      and 'authenticated' = any(roles)
  ) then
    raise exception 'The authenticated staff shop account read policy is missing.';
  end if;
end
$function$;

-- Valid device bearer: resolves the server-registered shop, role and device.
select set_config(
  'request.headers',
  '{"x-beboss-device-id":"DEV-TEST-ANDROID-001","x-beboss-device-token":"' || repeat('a', 64) || '"}',
  true
);
select public._assert_android_device_tenant_test(
  '__beboss_device_test_shop_a__',
  '__beboss_device_test_shop_b__',
  'OWNER',
  'DEV-TEST-ANDROID-001'
);

-- During the compatibility period the old header continues to resolve only
-- its registered tenant. It must never expose another shop's row.
select set_config(
  'request.headers',
  '{"x-shop-sync-key":"__beboss_device_test_shop_a__"}',
  true
);
select public._assert_android_device_tenant_test(
  '__beboss_device_test_shop_a__',
  '__beboss_device_test_shop_b__',
  'LEGACY',
  ''
);

reset role;

do $function$
begin
  if beboss_private.retire_legacy_android_sync('__beboss_device_test_shop_a__') then
    raise exception 'Legacy cutover succeeded while an active terminal was missing a credential.';
  end if;
end
$function$;

insert into beboss_private.android_device_credentials (
  shop_id, device_id, device_record_id, assigned_user_id, actor_role,
  access_token_hash, refresh_token_hash,
  access_expires_at, refresh_expires_at, revoked_at
) values (
  '__beboss_device_test_shop_a__',
  'DEV-TEST-ANDROID-002',
  '__beboss_device_test_record_b__',
  'device-test-manager-user',
  'MANAGER',
  encode(extensions.digest(convert_to(repeat('c', 64), 'UTF8'), 'sha256'), 'hex'),
  encode(extensions.digest(convert_to(repeat('d', 64), 'UTF8'), 'sha256'), 'hex'),
  public.now_ms() + 3600000,
  public.now_ms() + 86400000,
  0
)
on conflict (shop_id, device_id) do update set
  access_token_hash = excluded.access_token_hash,
  refresh_token_hash = excluded.refresh_token_hash,
  access_expires_at = excluded.access_expires_at,
  refresh_expires_at = excluded.refresh_expires_at,
  revoked_at = 0;

do $function$
begin
  if not beboss_private.retire_legacy_android_sync('__beboss_device_test_shop_a__') then
    raise exception 'Legacy cutover failed after all active terminals received valid credentials.';
  end if;
end
$function$;

set local role anon;

-- After the owner cutover, public/anonymous requests cannot use the deterministic header.
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select set_config(
  'request.headers',
  '{"x-shop-sync-key":"__beboss_device_test_shop_a__"}',
  true
);
select public._assert_android_device_tenant_test('', '__beboss_device_test_shop_b__', '', '');

-- Trusted server-only owner-portal RPCs can still resolve the shop context after
-- cutover. This does not grant the legacy header to anon/authenticated clients.
reset role;
select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select set_config(
  'request.headers',
  '{"x-shop-sync-key":"__beboss_device_test_shop_a__"}',
  true
);
set local role service_role;
do $function$
begin
  if public.current_shop_sync_key() <> '__beboss_device_test_shop_a__' then
    raise exception 'The trusted server-side owner-portal tenant context did not resolve after legacy cutover.';
  end if;
end
$function$;

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

-- The device bearer remains valid after the legacy header is retired.
select set_config(
  'request.headers',
  '{"x-beboss-device-id":"DEV-TEST-ANDROID-001","x-beboss-device-token":"' || repeat('a', 64) || '","x-shop-sync-key":"__beboss_device_test_shop_b__"}',
  true
);
select public._assert_android_device_tenant_test(
  '__beboss_device_test_shop_a__',
  '__beboss_device_test_shop_b__',
  'OWNER',
  'DEV-TEST-ANDROID-001'
);

reset role;
update beboss_private.android_device_credentials
set access_expires_at = public.now_ms() - 1
where shop_id = '__beboss_device_test_shop_a__'
  and device_id = 'DEV-TEST-ANDROID-001';
set local role anon;
select public._assert_android_device_tenant_test('', '__beboss_device_test_shop_b__', '', '');

reset role;
update beboss_private.android_device_credentials
set access_expires_at = public.now_ms() + 3600000,
    revoked_at = public.now_ms()
where shop_id = '__beboss_device_test_shop_a__'
  and device_id = 'DEV-TEST-ANDROID-001';
set local role anon;
select set_config(
  'request.headers',
  '{"x-beboss-device-id":"DEV-TEST-ANDROID-001","x-beboss-device-token":"' || repeat('a', 64) || '"}',
  true
);
select public._assert_android_device_tenant_test('', '__beboss_device_test_shop_b__', '', '');

reset role;

-- Refresh credentials are single-use: one rotation succeeds, replay fails.
update beboss_private.android_device_credentials
set revoked_at = 0,
    access_expires_at = public.now_ms() + 3600000,
    refresh_expires_at = public.now_ms() + 86400000,
    refresh_token_hash = encode(extensions.digest(convert_to(repeat('b', 64), 'UTF8'), 'sha256'), 'hex')
where shop_id = '__beboss_device_test_shop_a__'
  and device_id = 'DEV-TEST-ANDROID-001';

do $function$
declare
  v_rotated boolean;
  v_test_suffix text := txid_current()::text || clock_timestamp()::text;
  v_old_refresh_hash text := encode(extensions.digest(convert_to(repeat('b', 64), 'UTF8'), 'sha256'), 'hex');
  v_new_access_hash text := encode(extensions.digest(convert_to('rotation-access-' || v_test_suffix, 'UTF8'), 'sha256'), 'hex');
  v_new_refresh_hash text := encode(extensions.digest(convert_to('rotation-refresh-' || v_test_suffix, 'UTF8'), 'sha256'), 'hex');
  v_replay_access_hash text := encode(extensions.digest(convert_to('rotation-replay-access-' || v_test_suffix, 'UTF8'), 'sha256'), 'hex');
  v_replay_refresh_hash text := encode(extensions.digest(convert_to('rotation-replay-refresh-' || v_test_suffix, 'UTF8'), 'sha256'), 'hex');
begin
  v_rotated := public.rotate_android_device_credential(
    '__beboss_device_test_shop_a__',
    'DEV-TEST-ANDROID-001',
    v_old_refresh_hash,
    v_new_access_hash,
    v_new_refresh_hash,
    public.now_ms() + 3600000,
    public.now_ms() + 86400000
  );
  if v_rotated is distinct from true then
    raise exception 'A valid single-use device refresh credential did not rotate.';
  end if;

  if not exists (
    select 1 from beboss_private.android_device_credentials
    where shop_id = '__beboss_device_test_shop_a__'
      and device_id = 'DEV-TEST-ANDROID-001'
      and access_token_hash = v_new_access_hash
      and refresh_token_hash = v_new_refresh_hash
  ) then
    raise exception 'The rotated token digests were not stored.';
  end if;

  v_rotated := public.rotate_android_device_credential(
    '__beboss_device_test_shop_a__',
    'DEV-TEST-ANDROID-001',
    v_old_refresh_hash,
    v_replay_access_hash,
    v_replay_refresh_hash,
    public.now_ms() + 3600000,
    public.now_ms() + 86400000
  );
  if v_rotated is distinct from false then
    raise exception 'A previously consumed refresh token was accepted again.';
  end if;
end;
$function$;

-- Reassigning a terminal invalidates the previous owner's credential.
update beboss_private.android_device_credentials
set revoked_at = 0,
    access_expires_at = public.now_ms() + 3600000
where shop_id = '__beboss_device_test_shop_a__'
  and device_id = 'DEV-TEST-ANDROID-001';

update public.shop_devices
set assigned_user_id = 'device-test-reassigned-owner'
where id = '__beboss_device_test_record_a__'
  and shop_sync_key = '__beboss_device_test_shop_a__';

do $function$
begin
  if not exists (
    select 1 from beboss_private.android_device_credentials
    where shop_id = '__beboss_device_test_shop_a__'
      and device_id = 'DEV-TEST-ANDROID-001'
      and revoked_at > 0
  ) then
    raise exception 'Reassigning a device did not revoke its previous credential.';
  end if;
end;
$function$;

-- Pausing a terminal must explicitly revoke its protected token pair, not
-- merely rely on the active-device join in the tenant resolver.
update beboss_private.android_device_credentials
set revoked_at = 0,
    access_expires_at = public.now_ms() + 3600000
where shop_id = '__beboss_device_test_shop_a__'
  and device_id = 'DEV-TEST-ANDROID-001';

update public.shop_devices
set is_active = false
where id = '__beboss_device_test_record_a__'
  and shop_sync_key = '__beboss_device_test_shop_a__';

do $function$
begin
  if not exists (
    select 1 from beboss_private.android_device_credentials
    where shop_id = '__beboss_device_test_shop_a__'
      and device_id = 'DEV-TEST-ANDROID-001'
      and revoked_at > 0
  ) then
    raise exception 'Pausing a device did not revoke its device credential.';
  end if;
end;
$function$;

-- Shop-level emergency disable revokes every remaining credential as well.
update beboss_private.android_device_credentials
set revoked_at = 0,
    access_expires_at = public.now_ms() + 3600000
where shop_id = '__beboss_device_test_shop_a__'
  and device_id = 'DEV-TEST-ANDROID-001';

-- Isolate the credential-revocation trigger from the existing owner/admin
-- guard: this SQL regression runs as the database test superuser, not a real
-- BeBoss admin identity. The guard is restored immediately after this one update.
alter table public.shop_accounts disable trigger trg_guard_shop_account;
update public.shop_accounts
set remote_kill_switch = true
where id = '__beboss_device_test_shop_a__';
alter table public.shop_accounts enable trigger trg_guard_shop_account;

do $function$
begin
  if not exists (
    select 1 from beboss_private.android_device_credentials
    where shop_id = '__beboss_device_test_shop_a__'
      and device_id = 'DEV-TEST-ANDROID-001'
      and revoked_at > 0
  ) then
    raise exception 'Enabling the shop kill switch did not revoke device credentials.';
  end if;
end;
$function$;

drop function public._assert_android_device_tenant_test(text,text,text,text);
rollback;
