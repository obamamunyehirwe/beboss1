-- Revoke device credentials as part of the authoritative device lifecycle.
-- This is additive: it does not disable legacy sync or modify existing shop records.
create or replace function beboss_private.revoke_device_credentials_after_registry_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if (
    (old.is_active = true and new.is_active = false)
    or old.shop_sync_key is distinct from new.shop_sync_key
    or old.device_id is distinct from new.device_id
    or old.assigned_user_id is distinct from new.assigned_user_id
    or old.role is distinct from new.role
  ) then
    update beboss_private.android_device_credentials
    set revoked_at = public.now_ms(),
        updated_at = public.now_ms()
    where shop_id = old.shop_sync_key
      and device_record_id = old.id
      and revoked_at = 0;
  end if;
  return new;
end;
$function$;

revoke all on function beboss_private.revoke_device_credentials_after_registry_change()
  from public, anon, authenticated;

drop trigger if exists trg_revoke_device_credentials_after_registry_change
  on public.shop_devices;
create trigger trg_revoke_device_credentials_after_registry_change
after update of is_active, shop_sync_key, device_id, assigned_user_id, role
on public.shop_devices
for each row
execute function beboss_private.revoke_device_credentials_after_registry_change();

create or replace function beboss_private.revoke_device_credentials_after_shop_disable()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if old.remote_kill_switch is distinct from new.remote_kill_switch
     and new.remote_kill_switch = true then
    update beboss_private.android_device_credentials
    set revoked_at = public.now_ms(),
        updated_at = public.now_ms()
    where shop_id = new.id
      and revoked_at = 0;
  end if;
  return new;
end;
$function$;

revoke all on function beboss_private.revoke_device_credentials_after_shop_disable()
  from public, anon, authenticated;

drop trigger if exists trg_revoke_device_credentials_after_shop_disable
  on public.shop_accounts;
create trigger trg_revoke_device_credentials_after_shop_disable
after update of remote_kill_switch
on public.shop_accounts
for each row
execute function beboss_private.revoke_device_credentials_after_shop_disable();

comment on function beboss_private.revoke_device_credentials_after_registry_change() is
  'Automatically revokes all per-device credentials when a terminal is disabled, moved to another shop, re-identified, reassigned or changes role.';
comment on function beboss_private.revoke_device_credentials_after_shop_disable() is
  'Automatically revokes every per-device credential when BeBoss support enables the shop remote kill switch.';
