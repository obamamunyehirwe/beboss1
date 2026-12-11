-- Transactional administrator-team changes, exact permission mapping,
-- audit durability, privilege boundaries and the last-Master-Admin invariant.
begin;

do $test$
declare
  v_grant_definition text := pg_get_functiondef('public.admin_grant_team_role_atomic(uuid,text,text,boolean)'::regprocedure);
  v_revoke_definition text := pg_get_functiondef('public.admin_revoke_team_role_atomic(uuid)'::regprocedure);
begin
  if position('perform pg_advisory_xact_lock' in v_grant_definition) = 0
     or position('perform pg_advisory_xact_lock' in v_grant_definition) > position('if not public.is_beboss_admin()' in v_grant_definition) then
    raise exception 'The role-grant RPC must acquire the shared lock before rechecking the caller.';
  end if;
  if position('perform pg_advisory_xact_lock' in v_revoke_definition) = 0
     or position('perform pg_advisory_xact_lock' in v_revoke_definition) > position('if not public.is_beboss_admin()' in v_revoke_definition) then
    raise exception 'The role-revoke RPC must acquire the shared lock before rechecking the caller.';
  end if;
end
$test$;

do $test$
begin
  if has_function_privilege('anon', 'public.admin_grant_team_role_atomic(uuid,text,text,boolean)', 'EXECUTE')
     or has_function_privilege('anon', 'public.admin_revoke_team_role_atomic(uuid)', 'EXECUTE') then
    raise exception 'Anonymous users must not execute administrator-team mutation RPCs.';
  end if;
  if has_function_privilege('service_role', 'public.admin_grant_team_role_atomic(uuid,text,text,boolean)', 'EXECUTE')
     or has_function_privilege('service_role', 'public.admin_revoke_team_role_atomic(uuid)', 'EXECUTE') then
    raise exception 'Administrator-team RPCs must be called through the authenticated Master Admin session.';
  end if;
  if not has_function_privilege('authenticated', 'public.admin_grant_team_role_atomic(uuid,text,text,boolean)', 'EXECUTE')
     or not has_function_privilege('authenticated', 'public.admin_revoke_team_role_atomic(uuid)', 'EXECUTE') then
    raise exception 'Authenticated callers must reach the RPC authorization check.';
  end if;
end
$test$;

insert into auth.users (id, email, phone, raw_user_meta_data)
values
  ('91000000-0000-4000-8000-000000000001', 'team-admin-a@beboss.invalid', '+250780000101', '{}'::jsonb),
  ('91000000-0000-4000-8000-000000000002', 'team-admin-b@beboss.invalid', '+250780000102', '{}'::jsonb),
  ('91000000-0000-4000-8000-000000000003', 'team-target@beboss.invalid', '+250780000103', '{}'::jsonb);

insert into public.user_roles (user_id, role)
values
  ('91000000-0000-4000-8000-000000000001', 'admin'::public.app_role),
  ('91000000-0000-4000-8000-000000000002', 'admin'::public.app_role),
  ('91000000-0000-4000-8000-000000000003', 'support'::public.app_role);

insert into public.admin_profiles (user_id, email, full_name, role, is_active)
values
  ('91000000-0000-4000-8000-000000000001', 'team-admin-a@beboss.invalid', 'Test Admin A', 'SUPER_ADMIN', true),
  ('91000000-0000-4000-8000-000000000002', 'team-admin-b@beboss.invalid', 'Test Admin B', 'SUPER_ADMIN', true),
  ('91000000-0000-4000-8000-000000000003', 'team-target@beboss.invalid', 'Test Target', 'SUPPORT', true);

set local role authenticated;
select set_config('request.jwt.claim.sub', '91000000-0000-4000-8000-000000000001', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false,"email":"team-admin-a@beboss.invalid"}',
  true
);

do $test$
declare
  v_permissions text[];
  v_audit_count integer;
begin
  v_permissions := public.admin_grant_team_role_atomic(
    '91000000-0000-4000-8000-000000000003',
    'team-target@beboss.invalid',
    'RELEASE_MANAGER',
    true
  );
  if v_permissions <> array['releases.manage']::text[] then
    raise exception 'A Release Manager received an unexpected permission set: %', v_permissions;
  end if;
  if v_permissions <> array['releases.manage']::text[] then
    raise exception 'A Release Manager received an unexpected permission set: %', v_permissions;
  end if;
end
$test$;

-- Inspect protected tables as the database test owner, not as the authenticated
-- client whose RLS policy intentionally hides delegated permission records.
reset role;
do $test$
declare
  v_audit_count integer;
begin
  if not exists (
    select 1 from public.user_roles
    where user_id = '91000000-0000-4000-8000-000000000003'
      and role = 'support'::public.app_role
  ) then
    raise exception 'A delegated administrator must have the support gate role.';
  end if;
  if not exists (
    select 1 from public.admin_role_grants
    where user_id = '91000000-0000-4000-8000-000000000003'
      and role_key = 'RELEASE_MANAGER'
      and permissions = array['releases.manage']::text[]
      and is_active
  ) then
    raise exception 'The delegated role and exact permission grant were not committed.';
  end if;
  select count(*) into v_audit_count from public.admin_audit_logs
  where target_id = '91000000-0000-4000-8000-000000000003'
    and action = 'INVITE_TEAM_MEMBER';
  if v_audit_count <> 1 then
    raise exception 'A delegated role grant must create exactly one audit event in its transaction.';
  end if;
end
$test$;

set local role authenticated;

-- Promote the delegated member, ensuring old support/grant state is removed.
do $test$
declare
  v_permissions text[];
begin
  v_permissions := public.admin_grant_team_role_atomic(
    '91000000-0000-4000-8000-000000000003',
    'team-target@beboss.invalid',
    'SUPER_ADMIN',
    false
  );
  if v_permissions <> array['*']::text[] then
    raise exception 'Master Admin promotion returned an unexpected permission marker.';
  end if;
end
$test$;

reset role;
do $test$
declare
  v_audit_count integer;
begin
  if not exists (
    select 1 from public.user_roles
    where user_id = '91000000-0000-4000-8000-000000000003'
      and role = 'admin'::public.app_role
  ) then
    raise exception 'Master Admin promotion did not add the platform admin role.';
  end if;
  if exists (
    select 1 from public.user_roles
    where user_id = '91000000-0000-4000-8000-000000000003'
      and role = 'support'::public.app_role
  ) or exists (
    select 1 from public.admin_role_grants
    where user_id = '91000000-0000-4000-8000-000000000003'
  ) then
    raise exception 'Master Admin promotion left delegated role state behind.';
  end if;
  select count(*) into v_audit_count from public.admin_audit_logs
  where target_id = '91000000-0000-4000-8000-000000000003'
    and action = 'GRANT_SUPER_ADMIN';
  if v_audit_count <> 1 then
    raise exception 'Master Admin promotion must commit its audit event with its role change.';
  end if;
end
$test$;

set local role authenticated;

-- User A may revoke B while there are three Masters. Then A is revoked by
-- target C; C becomes the sole Master and cannot be downgraded or removed.
do $test$
begin
  perform public.admin_revoke_team_role_atomic('91000000-0000-4000-8000-000000000002');
end
$test$;

select set_config('request.jwt.claim.sub', '91000000-0000-4000-8000-000000000003', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"91000000-0000-4000-8000-000000000003","role":"authenticated","is_anonymous":false,"email":"team-target@beboss.invalid"}',
  true
);

do $test$
begin
  perform public.admin_revoke_team_role_atomic('91000000-0000-4000-8000-000000000001');

  begin
    perform public.admin_grant_team_role_atomic(
      '91000000-0000-4000-8000-000000000003',
      'team-target@beboss.invalid',
      'SUPPORT',
      false
    );
    raise exception 'A sole Master Admin was allowed to downgrade itself to a delegated role.';
  exception when sqlstate '22023' then
    null;
  end;

  begin
    perform public.admin_revoke_team_role_atomic('91000000-0000-4000-8000-000000000003');
    raise exception 'A Master Admin was allowed to revoke its own access.';
  exception when sqlstate '22023' then
    null;
  end;
end
$test$;

reset role;
rollback;
