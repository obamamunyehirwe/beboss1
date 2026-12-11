-- Serialize all administrator-team grant/revoke operations and persist the
-- corresponding audit event in the same PostgreSQL transaction.
begin;

create or replace function public.admin_grant_team_role_atomic(
  p_user_id uuid,
  p_email text,
  p_role_key text,
  p_invited boolean default false
)
returns text[]
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_permissions text[];
  v_actor_email text;
  v_actor_id uuid := auth.uid();
  v_is_target_admin boolean;
  v_admin_count integer;
  v_action text;
begin
  if v_actor_id is null then
    raise exception 'Forbidden: an authenticated Master Admin session is required.'
      using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'A valid Auth user ID is required.' using errcode = '22023';
  end if;
  if length(v_email) < 6 or length(v_email) > 200 or v_email !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'A valid administrator email is required.' using errcode = '22023';
  end if;

  -- One global transaction lock makes the last-Master-Admin invariant safe
  -- under two concurrent promotion/demotion/revocation requests.
  perform pg_advisory_xact_lock(19062026, 1);
  -- Re-check caller authority after waiting for the global lock. Another
  -- transaction may have revoked this caller while it was queued here.
  if not public.is_beboss_admin() then
    raise exception 'Forbidden: this Master Admin session was revoked.'
      using errcode = '42501';
  end if;

  if p_role_key = 'SUPER_ADMIN' then
    v_permissions := array['*']::text[];
    v_action := case when coalesce(p_invited, false) then 'INVITE_SUPER_ADMIN' else 'GRANT_SUPER_ADMIN' end;

    insert into public.user_roles (user_id, role)
    values (p_user_id, 'admin'::public.app_role)
    on conflict (user_id, role) do nothing;

    delete from public.user_roles
    where user_id = p_user_id and role = 'support'::public.app_role;

    delete from public.admin_role_grants where user_id = p_user_id;
  else
    v_permissions := case p_role_key
      when 'RELEASE_MANAGER' then array['releases.manage']::text[]
      when 'ANNOUNCEMENT_MANAGER' then array['announcements.manage']::text[]
      when 'DEVICE_AUDITOR' then array['devices.audit','sync.view','shops.view']::text[]
      when 'SUPPORT' then array['inbox.manage','shops.view']::text[]
      when 'FINANCE_REVIEWER' then array['payments.review','billing.view','shops.view']::text[]
      when 'ANALYST' then array['analytics.view','shops.view','sync.view']::text[]
      when 'OPERATIONS_MANAGER' then array['shops.view','devices.audit','sync.view']::text[]
      when 'STAFF_MANAGER' then array['users.manage','shops.view']::text[]
      else null
    end;
    if v_permissions is null then
      raise exception 'The selected administrator role is not supported.'
        using errcode = '22023';
    end if;

    select exists (
      select 1 from public.user_roles
      where user_id = p_user_id and role = 'admin'::public.app_role
    ) into v_is_target_admin;
    if v_is_target_admin then
      select count(*)::integer into v_admin_count
      from public.user_roles where role = 'admin'::public.app_role;
      if v_admin_count <= 1 then
        raise exception 'You cannot downgrade the last Master Admin. Promote another Master Admin first.'
          using errcode = '22023';
      end if;
    end if;

    insert into public.user_roles (user_id, role)
    values (p_user_id, 'support'::public.app_role)
    on conflict (user_id, role) do nothing;

    delete from public.user_roles
    where user_id = p_user_id and role = 'admin'::public.app_role;

    v_action := case when coalesce(p_invited, false) then 'INVITE_TEAM_MEMBER' else 'ASSIGN_ADMIN_ROLE' end;
    insert into public.admin_role_grants (
      user_id, role_key, permissions, is_active, granted_by, granted_at, expires_at
    ) values (
      p_user_id, p_role_key, v_permissions, true, v_actor_id,
      (extract(epoch from clock_timestamp()) * 1000)::bigint, null
    )
    on conflict (user_id) do update
    set role_key = excluded.role_key,
        permissions = excluded.permissions,
        is_active = true,
        granted_by = excluded.granted_by,
        granted_at = excluded.granted_at,
        expires_at = null,
        updated_at = clock_timestamp();
  end if;

  insert into public.admin_profiles (user_id, email, full_name, role, is_active)
  values (p_user_id, v_email, v_email, p_role_key, true)
  on conflict (user_id) do update
  set email = excluded.email,
      full_name = excluded.full_name,
      role = excluded.role,
      is_active = true;

  v_actor_email := coalesce(nullif(auth.jwt() ->> 'email', ''), 'unknown-admin');
  insert into public.admin_audit_logs (id, admin_email, action, target_id, details, created_at)
  values (
    gen_random_uuid()::text,
    v_actor_email,
    v_action,
    p_user_id::text,
    left('role=' || p_role_key || '; email=' || v_email || '; permissions=' ||
      array_to_string(v_permissions, ',') || '; invited=' || coalesce(p_invited, false)::text ||
      '; actor_user_id=' || v_actor_id::text, 1000),
    (extract(epoch from clock_timestamp()) * 1000)::bigint
  );

  return v_permissions;
end;
$$;

create or replace function public.admin_revoke_team_role_atomic(p_user_id uuid)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_actor_id uuid := auth.uid();
  v_actor_email text;
  v_target_email text;
  v_target_is_admin boolean;
  v_admin_count integer;
  v_has_role boolean;
begin
  if v_actor_id is null then
    raise exception 'Forbidden: an authenticated Master Admin session is required.'
      using errcode = '42501';
  end if;
  if p_user_id is null then
    raise exception 'A valid Auth user ID is required.' using errcode = '22023';
  end if;
  if p_user_id = v_actor_id then
    raise exception 'You cannot revoke your own Master Admin access from this session.'
      using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(19062026, 1);
  -- A queued caller may have been removed by the transaction that held this
  -- lock first, so authority must be evaluated again after acquiring it.
  if not public.is_beboss_admin() then
    raise exception 'Forbidden: this Master Admin session was revoked.'
      using errcode = '42501';
  end if;

  select exists (
    select 1 from public.user_roles
    where user_id = p_user_id and role = 'admin'::public.app_role
  ) into v_target_is_admin;
  select (
    exists (select 1 from public.user_roles where user_id = p_user_id)
    or exists (select 1 from public.admin_role_grants where user_id = p_user_id)
  ) into v_has_role;

  if not v_has_role then
    raise exception 'No BeBoss administrator role exists for this account.'
      using errcode = 'P0002';
  end if;

  if v_target_is_admin then
    select count(*)::integer into v_admin_count
    from public.user_roles where role = 'admin'::public.app_role;
    if v_admin_count <= 1 then
      raise exception 'You cannot remove the last Master Admin.'
        using errcode = '22023';
    end if;
  end if;

  select email into v_target_email
  from public.admin_profiles
  where user_id = p_user_id;

  delete from public.user_roles where user_id = p_user_id;
  delete from public.admin_role_grants where user_id = p_user_id;
  update public.admin_profiles set is_active = false where user_id = p_user_id;

  v_actor_email := coalesce(nullif(auth.jwt() ->> 'email', ''), 'unknown-admin');
  insert into public.admin_audit_logs (id, admin_email, action, target_id, details, created_at)
  values (
    gen_random_uuid()::text,
    v_actor_email,
    'REVOKE_TEAM_ACCESS',
    p_user_id::text,
    left('Removed all BeBoss admin-team roles and permissions for ' ||
      coalesce(v_target_email, 'unknown-email') || '; actor_user_id=' || v_actor_id::text, 1000),
    (extract(epoch from clock_timestamp()) * 1000)::bigint
  );

  return true;
end;
$$;

revoke all on function public.admin_grant_team_role_atomic(uuid, text, text, boolean) from public, anon, service_role;
revoke all on function public.admin_revoke_team_role_atomic(uuid) from public, anon, service_role;
grant execute on function public.admin_grant_team_role_atomic(uuid, text, text, boolean) to authenticated;
grant execute on function public.admin_revoke_team_role_atomic(uuid) to authenticated;

alter function public.admin_grant_team_role_atomic(uuid, text, text, boolean) set search_path = pg_catalog, public;
alter function public.admin_revoke_team_role_atomic(uuid) set search_path = pg_catalog, public;

commit;
