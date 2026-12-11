-- Audit Master Admin configuration and support-inbox mutations transactionally.
-- The event contains field names and state transitions only; it never copies
-- contact PII, provider details, payment data, or administrator notes.
begin;

create or replace function public.audit_admin_config_and_inbox_mutation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_old jsonb := '{}'::jsonb;
  v_new jsonb := '{}'::jsonb;
  v_record jsonb := '{}'::jsonb;
  v_changed_fields text[] := array[]::text[];
  v_actor text;
  v_action text;
  v_target text;
  v_details text;
begin
  if tg_op <> 'INSERT' then
    v_old := to_jsonb(OLD);
  end if;
  if tg_op <> 'DELETE' then
    v_new := to_jsonb(NEW);
  end if;

  if tg_op = 'DELETE' then
    v_record := v_old;
  else
    v_record := v_new;
  end if;

  if tg_op = 'UPDATE' then
    select coalesce(array_agg(field_name order by field_name), array[]::text[])
      into v_changed_fields
    from jsonb_object_keys(v_new) as fields(field_name)
    where field_name <> 'updated_at'
      and (v_old -> field_name) is distinct from (v_new -> field_name);

    if cardinality(v_changed_fields) = 0 then
      return NEW;
    end if;
  else
    select coalesce(array_agg(field_name order by field_name), array[]::text[])
      into v_changed_fields
    from jsonb_object_keys(v_record) as fields(field_name)
    where field_name not in ('created_at', 'updated_at');
  end if;

  v_actor := coalesce(
    nullif(auth.jwt() ->> 'email', ''),
    nullif(current_setting('request.jwt.claim.email', true), ''),
    case
      when auth.jwt() ->> 'role' = 'service_role' then 'service_role'
      else 'database-operation'
    end
  );

  if tg_table_name = 'app_config' then
    v_action := 'APP_CONFIG_' || tg_op;
  else
    v_action := 'INBOX_' || tg_op;
  end if;
  v_target := coalesce(v_record ->> 'id', '');

  v_details := left(
    'table=' || tg_table_name ||
    '; operation=' || tg_op ||
    '; changed_fields=' || array_to_string(v_changed_fields, ','),
    1000
  );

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

  if tg_op = 'DELETE' then
    return OLD;
  end if;
  return NEW;
end;
$function$;

revoke all on function public.audit_admin_config_and_inbox_mutation()
  from public, anon, authenticated, service_role;

drop trigger if exists audit_admin_app_config_mutation on public.app_config;
create trigger audit_admin_app_config_mutation
after insert or update on public.app_config
for each row execute function public.audit_admin_config_and_inbox_mutation();

drop trigger if exists audit_admin_contact_message_mutation on public.contact_messages;
create trigger audit_admin_contact_message_mutation
after update or delete on public.contact_messages
for each row execute function public.audit_admin_config_and_inbox_mutation();

-- The application authorizes deletion through the same inbox.manage permission
-- used by updates. This enables delegated inbox managers without using service
-- role to bypass RLS; master admins also satisfy has_admin_permission().
drop policy if exists "Admin delete contact messages" on public.contact_messages;
drop policy if exists "Inbox managers delete contact messages" on public.contact_messages;
create policy "Inbox managers delete contact messages"
on public.contact_messages
for delete
to authenticated
using (public.has_admin_permission('inbox.manage'));

alter function public.audit_admin_config_and_inbox_mutation()
  set search_path = pg_catalog, public;

commit;
