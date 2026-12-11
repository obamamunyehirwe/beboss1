-- Verify transactional audit coverage for Android and desktop release metadata.
begin;

do $test$
declare
  v_android_id uuid := gen_random_uuid();
  v_desktop_id uuid := gen_random_uuid();
  v_count integer;
begin
  insert into public.app_releases (
    id, version_name, version_code, file_path, file_url, file_name,
    size_bytes, sha256, min_android, release_notes, is_current, created_by
  ) values (
    v_android_id, '98.7.1', 987001, 'audit-test/android.apk',
    'https://example.invalid/audit-test.apk', 'audit-test.apk',
    12, repeat('a', 64), 'Android 7.0+', 'audit trigger fixture', false, 'audit-test'
  );
  update public.app_releases
  set release_notes = 'updated audit trigger fixture'
  where id = v_android_id;
  delete from public.app_releases where id = v_android_id;

  select count(*) into v_count from public.admin_audit_logs
  where target_id = v_android_id::text
    and action in ('ANDROID_RELEASE_INSERT', 'ANDROID_RELEASE_UPDATE', 'ANDROID_RELEASE_DELETE');
  if v_count <> 3 then
    raise exception 'Expected three Android release audit events; received %', v_count;
  end if;

  insert into public.desktop_app_releases (
    id, platform, version_name, file_path, file_name, size_bytes,
    sha256, release_notes, is_current, is_public, created_by
  ) values (
    v_desktop_id, 'linux', '98.7.1', 'desktop/linux/v98.7.1/audit-test.AppImage',
    'audit-test.AppImage', 12, repeat('b', 64), 'audit trigger fixture',
    false, false, 'audit-test'
  );

  select count(*) into v_count from public.admin_audit_logs
  where target_id = v_desktop_id::text and action = 'DESKTOP_RELEASE_INSERT';

  update public.desktop_app_releases
  set download_count = download_count + 1
  where id = v_desktop_id;

  if (select count(*) from public.admin_audit_logs where target_id = v_desktop_id::text) <> v_count then
    raise exception 'Download counter updates must not generate administrative release audit events.';
  end if;

  update public.desktop_app_releases
  set release_notes = 'updated audit trigger fixture'
  where id = v_desktop_id;
  delete from public.desktop_app_releases where id = v_desktop_id;

  select count(*) into v_count from public.admin_audit_logs
  where target_id = v_desktop_id::text
    and action in ('DESKTOP_RELEASE_INSERT', 'DESKTOP_RELEASE_UPDATE', 'DESKTOP_RELEASE_DELETE');
  if v_count <> 3 then
    raise exception 'Expected three desktop release audit events; received %', v_count;
  end if;
end
$test$;

do $test$
begin
  if has_function_privilege('anon', 'public.admin_delete_app_release(uuid)', 'EXECUTE') then
    raise exception 'Anonymous users must not execute the Android release deletion RPC.';
  end if;
  if has_function_privilege('anon', 'public.admin_delete_desktop_release(uuid)', 'EXECUTE') then
    raise exception 'Anonymous users must not execute the desktop release deletion RPC.';
  end if;
  if not has_function_privilege('authenticated', 'public.admin_delete_app_release(uuid)', 'EXECUTE') then
    raise exception 'Authenticated users must reach the Android deletion RPC authorization check.';
  end if;
  if not has_function_privilege('authenticated', 'public.admin_delete_desktop_release(uuid)', 'EXECUTE') then
    raise exception 'Authenticated users must reach the desktop deletion RPC authorization check.';
  end if;
end
$test$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000123', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000123","role":"authenticated","is_anonymous":false,"email":"not-admin@example.invalid"}',
  true
);

do $test$
begin
  begin
    perform public.admin_delete_app_release(gen_random_uuid());
    raise exception 'A non-admin user invoked Android release deletion.';
  exception when insufficient_privilege then
    null;
  end;
  begin
    perform public.admin_delete_desktop_release(gen_random_uuid());
    raise exception 'A non-admin user invoked desktop release deletion.';
  exception when insufficient_privilege then
    null;
  end;
end
$test$;

reset role;
rollback;
