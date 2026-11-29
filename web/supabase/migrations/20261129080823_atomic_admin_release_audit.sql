-- Make release metadata changes auditable in the same PostgreSQL transaction.
begin;

create or replace function public.audit_release_metadata_change()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_row jsonb;
  v_actor text;
  v_action text;
  v_platform text;
  v_release_id text;
  v_version text;
  v_details text;
begin
  if TG_OP = 'DELETE' then
    v_row := to_jsonb(OLD);
  else
    v_row := to_jsonb(NEW);
  end if;

  -- Download counters are operational telemetry, not release metadata changes.
  if TG_OP = 'UPDATE'
     and (to_jsonb(NEW) - 'download_count') is not distinct from
         (to_jsonb(OLD) - 'download_count') then
    return NEW;
  end if;

  v_actor := coalesce(
    nullif(auth.jwt() ->> 'email', ''),
    nullif(current_setting('request.jwt.claim.email', true), ''),
    nullif(v_row ->> 'created_by', ''),
    'service_role'
  );
  v_platform := case
    when TG_TABLE_NAME = 'app_releases' then 'android'
    else coalesce(v_row ->> 'platform', 'unknown')
  end;
  v_release_id := coalesce(v_row ->> 'id', '');
  v_version := coalesce(v_row ->> 'version_name', '');
  v_action := case
    when TG_TABLE_NAME = 'app_releases' then 'ANDROID_RELEASE_'
    else 'DESKTOP_RELEASE_'
  end || TG_OP;

  v_details := left(concat_ws(' | ',
    'platform=' || v_platform,
    'version=' || v_version,
    'file=' || coalesce(v_row ->> 'file_name', ''),
    'current=' || coalesce(v_row ->> 'is_current', ''),
    'public=' || coalesce(v_row ->> 'is_public', ''),
    'size_bytes=' || coalesce(v_row ->> 'size_bytes', ''),
    'sha256=' || coalesce(v_row ->> 'sha256', ''),
    'row_operation=' || TG_OP
  ), 4000);

  insert into public.admin_audit_logs (
    id, admin_email, action, target_id, details, created_at
  ) values (
    gen_random_uuid()::text,
    v_actor,
    v_action,
    v_release_id,
    v_details,
    (extract(epoch from clock_timestamp()) * 1000)::bigint
  );

  if TG_OP = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$$;

revoke all on function public.audit_release_metadata_change() from public, anon, authenticated, service_role;

drop trigger if exists audit_android_release_metadata_change on public.app_releases;
create trigger audit_android_release_metadata_change
after insert or update or delete on public.app_releases
for each row execute function public.audit_release_metadata_change();

drop trigger if exists audit_desktop_release_metadata_change on public.desktop_app_releases;
create trigger audit_desktop_release_metadata_change
after insert or update or delete on public.desktop_app_releases
for each row execute function public.audit_release_metadata_change();

-- Master-admin-only delete RPCs atomically remove release metadata and create
-- the trigger audit row. The server removes the returned object from private
-- storage only after the database transaction succeeds.
create or replace function public.admin_delete_app_release(p_release_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_file_path text;
  v_is_current boolean;
begin
  if not public.is_beboss_admin() then
    raise exception 'Forbidden: master administrator access is required.'
      using errcode = '42501';
  end if;

  select file_path, is_current into v_file_path, v_is_current
  from public.app_releases
  where id = p_release_id
  for update;

  if not found then
    raise exception 'Android release not found.' using errcode = 'P0002';
  end if;
  if v_is_current then
    raise exception 'Make another Android release current before deleting this one.'
      using errcode = '22023';
  end if;

  delete from public.app_releases where id = p_release_id;
  return coalesce(v_file_path, '');
end;
$$;

create or replace function public.admin_delete_desktop_release(p_release_id uuid)
returns text
language plpgsql
security definer
set search_path = pg_catalog
as $$
declare
  v_file_path text;
  v_is_current boolean;
begin
  if not public.is_beboss_admin() then
    raise exception 'Forbidden: master administrator access is required.'
      using errcode = '42501';
  end if;

  select file_path, is_current into v_file_path, v_is_current
  from public.desktop_app_releases
  where id = p_release_id
  for update;

  if not found then
    raise exception 'Desktop release not found.' using errcode = 'P0002';
  end if;
  if v_is_current then
    raise exception 'Publish another installer for this platform before deleting this one.'
      using errcode = '22023';
  end if;

  delete from public.desktop_app_releases where id = p_release_id;
  return coalesce(v_file_path, '');
end;
$$;

revoke all on function public.admin_delete_app_release(uuid) from public, anon;
revoke all on function public.admin_delete_desktop_release(uuid) from public, anon;
grant execute on function public.admin_delete_app_release(uuid) to authenticated, service_role;
grant execute on function public.admin_delete_desktop_release(uuid) to authenticated, service_role;

alter function public.audit_release_metadata_change() set search_path = pg_catalog, public;
alter function public.admin_delete_app_release(uuid) set search_path = pg_catalog;
alter function public.admin_delete_desktop_release(uuid) set search_path = pg_catalog;

commit;
