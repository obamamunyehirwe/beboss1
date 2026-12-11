-- Audit announcement create/update/delete in the same transaction as the row mutation.
-- Only field names and identifiers are recorded; announcement contents are not copied.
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
    nullif(v_record ->> 'updated_by', ''),
    case
      when auth.jwt() ->> 'role' = 'service_role' then 'service_role'
      else 'database-operation'
    end
  );

  if tg_table_name = 'app_config' then
    v_action := 'APP_CONFIG_' || tg_op;
    v_target := coalesce(v_record ->> 'id', '');
  elsif tg_table_name = 'app_secrets' then
    v_action := 'APP_SECRET_' || tg_op;
    v_target := coalesce(v_record ->> 'name', '');
  elsif tg_table_name = 'announcements' then
    v_action := 'ANNOUNCEMENT_' || tg_op;
    v_target := coalesce(v_record ->> 'id', '');
  else
    v_action := 'INBOX_' || tg_op;
    v_target := coalesce(v_record ->> 'id', '');
  end if;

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

drop trigger if exists audit_admin_announcement_mutation on public.announcements;
create trigger audit_admin_announcement_mutation
after insert or update or delete on public.announcements
for each row execute function public.audit_admin_config_and_inbox_mutation();

alter function public.audit_admin_config_and_inbox_mutation()
  set search_path = pg_catalog, public;

commit;
