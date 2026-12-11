-- Verify Master Admin config and support-inbox audit events are atomic and PII-safe.
begin;

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000123","role":"authenticated","is_anonymous":false,"email":"audit-regression@example.invalid"}',
  true
);
select set_config('request.jwt.claim.role', 'authenticated', true);

do $test$
declare
  v_message_id uuid := gen_random_uuid();
  v_count integer;
  v_details text;
begin
  update public.app_config
  set min_app_version = '9.9.9-audit-regression'
  where id = 'global';

  select count(*), max(details)
    into v_count, v_details
  from public.admin_audit_logs
  where target_id = 'global'
    and action = 'APP_CONFIG_UPDATE'
    and admin_email = 'audit-regression@example.invalid';

  if v_count <> 1 then
    raise exception 'Expected one atomic app-config audit event; received %', v_count;
  end if;
  if position('min_app_version' in coalesce(v_details, '')) = 0
     or position('9.9.9-audit-regression' in coalesce(v_details, '')) > 0 then
    raise exception 'App-config audit must list changed field names without storing field values.';
  end if;

  insert into public.contact_messages (
    id, full_name, phone, email, shop_name, topic, message, status, admin_reply_note
  ) values (
    v_message_id, 'Audit Test Fixture', '+250700000000',
    'fixture@example.invalid', 'Audit Fixture Shop', 'GENERAL',
    'This message exists only for a rolled-back audit regression test.',
    'NEW', ''
  );

  update public.contact_messages
  set status = 'IN_PROGRESS',
      admin_reply_note = 'Private operator note must not enter audit details.',
      updated_at = now()
  where id = v_message_id;

  select count(*), max(details)
    into v_count, v_details
  from public.admin_audit_logs
  where target_id = v_message_id::text
    and action = 'INBOX_UPDATE'
    and admin_email = 'audit-regression@example.invalid';

  if v_count <> 1 then
    raise exception 'Expected one inbox-update audit event; received %', v_count;
  end if;
  if position('admin_reply_note' in coalesce(v_details, '')) = 0
     or position('Private operator note' in coalesce(v_details, '')) > 0
     or position('+250700000000' in coalesce(v_details, '')) > 0
     or position('fixture@example.invalid' in coalesce(v_details, '')) > 0 then
    raise exception 'Inbox audit must identify changed fields without copying PII or note text.';
  end if;

  delete from public.contact_messages where id = v_message_id;

  select count(*) into v_count
  from public.admin_audit_logs
  where target_id = v_message_id::text
    and action = 'INBOX_DELETE'
    and admin_email = 'audit-regression@example.invalid';

  if v_count <> 1 then
    raise exception 'Expected one inbox-delete audit event; received %', v_count;
  end if;

  insert into public.app_secrets(name, value, updated_by, updated_at)
  values ('TEST_ATOMIC_SECRET_AUDIT_REGRESSION', 'private-secret-value-never-log', 'audit-regression@example.invalid', now());

  select count(*), max(details)
    into v_count, v_details
  from public.admin_audit_logs
  where target_id = 'TEST_ATOMIC_SECRET_AUDIT_REGRESSION'
    and action = 'APP_SECRET_INSERT'
    and admin_email = 'audit-regression@example.invalid';

  if v_count <> 1
     or position('value' in coalesce(v_details, '')) = 0
     or position('private-secret-value-never-log' in coalesce(v_details, '')) > 0 then
    raise exception 'Server-secret audit must record changed field names, never the secret value.';
  end if;

  update public.app_secrets
  set value = 'rotated-private-secret-value-never-log',
      updated_by = 'audit-regression@example.invalid',
      updated_at = now()
  where name = 'TEST_ATOMIC_SECRET_AUDIT_REGRESSION';

  select count(*), max(details)
    into v_count, v_details
  from public.admin_audit_logs
  where target_id = 'TEST_ATOMIC_SECRET_AUDIT_REGRESSION'
    and action = 'APP_SECRET_UPDATE'
    and admin_email = 'audit-regression@example.invalid';

  if v_count <> 1
     or position('rotated-private-secret-value-never-log' in coalesce(v_details, '')) > 0 then
    raise exception 'Server-secret update audit must never store the secret value.';
  end if;

  delete from public.app_secrets
  where name = 'TEST_ATOMIC_SECRET_AUDIT_REGRESSION';

  select count(*) into v_count
  from public.admin_audit_logs
  where target_id = 'TEST_ATOMIC_SECRET_AUDIT_REGRESSION'
    and action = 'APP_SECRET_DELETE'
    and admin_email = 'audit-regression@example.invalid';

  if v_count <> 1 then
    raise exception 'Expected one server-secret deletion audit event; received %', v_count;
  end if;

  insert into public.announcements (
    id, title, body, severity, audience, created_by, starts_at, is_active, updated_at
  ) values (
    gen_random_uuid(), 'Audit fixture announcement',
    'Announcement body must not enter audit details.',
    'INFO', 'ALL', 'audit-regression@example.invalid', now(), true, now()
  )
  returning id into v_message_id;

  select count(*), max(details)
    into v_count, v_details
  from public.admin_audit_logs
  where target_id = v_message_id::text
    and action = 'ANNOUNCEMENT_INSERT'
    and admin_email = 'audit-regression@example.invalid';

  if v_count <> 1
     or position('title' in coalesce(v_details, '')) = 0
     or position('Audit fixture announcement' in coalesce(v_details, '')) > 0 then
    raise exception 'Announcement create audit must list changed fields only.';
  end if;

  update public.announcements
  set title = 'Updated audit fixture title',
      body = 'Updated private announcement body.',
      updated_at = now()
  where id = v_message_id;

  select count(*), max(details)
    into v_count, v_details
  from public.admin_audit_logs
  where target_id = v_message_id::text
    and action = 'ANNOUNCEMENT_UPDATE'
    and admin_email = 'audit-regression@example.invalid';

  if v_count <> 1
     or position('body' in coalesce(v_details, '')) = 0
     or position('Updated private announcement body.' in coalesce(v_details, '')) > 0 then
    raise exception 'Announcement update audit must list changed fields only.';
  end if;

  delete from public.announcements where id = v_message_id;

  select count(*) into v_count
  from public.admin_audit_logs
  where target_id = v_message_id::text
    and action = 'ANNOUNCEMENT_DELETE'
    and admin_email = 'audit-regression@example.invalid';

  if v_count <> 1 then
    raise exception 'Expected one announcement delete audit event; received %', v_count;
  end if;
end
$test$;

rollback;
