-- Permit the trusted BeBoss enrollment Edge Function to redeem an invite
-- for a first-use device even after legacy X-Shop-Sync-Key access is disabled.
-- The service-role key is never shipped to clients; the Edge Function first
-- resolves the shop by its registered owner username + phone, then passes only
-- the SHA-256 invitation hash and the exact preallocated device slot here.
create or replace function beboss_private.redeem_shop_device_invite(
  p_shop_sync_key text,
  p_code_hash text,
  p_device_id text,
  p_device_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now bigint := public.now_ms();
  v_invite beboss_private.shop_device_invites%rowtype;
  v_device public.shop_devices%rowtype;
  v_kill_switch boolean;
  v_is_service_role boolean := coalesce(auth.jwt() ->> 'role', '') = 'service_role';
begin
  if not v_is_service_role and (
    coalesce(public.current_shop_sync_key(), '') <> coalesce(p_shop_sync_key, '')
    or coalesce(p_shop_sync_key, '') = ''
  ) then
    raise exception using errcode = '42501', message = 'Shop context is invalid.';
  end if;

  if coalesce(p_shop_sync_key, '') = ''
     or coalesce(p_code_hash, '') !~ '^[0-9a-f]{64}$'
     or coalesce(p_device_id, '') !~ '^((IOS|DESKTOP):[0-9a-fA-F-]{36}|ANDROID:[0-9a-fA-F-]{36}|DEV-[0-9A-Fa-f]{8})$'
     or length(coalesce(p_device_name, '')) > 120 then
    raise exception using errcode = '22023', message = 'The device pairing details are invalid.';
  end if;

  select * into v_invite
  from beboss_private.shop_device_invites i
  where i.shop_sync_key = p_shop_sync_key
    and i.code_hash = p_code_hash
  for update;

  if not found or v_invite.revoked_at is not null or v_invite.expires_at < v_now then
    raise exception using errcode = '22023', message = 'This join code is invalid, expired, or revoked.';
  end if;

  select coalesce(s.remote_kill_switch, false) into v_kill_switch
  from public.shop_accounts s
  where s.id = p_shop_sync_key;

  if not found or v_kill_switch then
    raise exception using errcode = '42501', message = 'This shop is unavailable for new device pairing.';
  end if;

  select * into v_device
  from public.shop_devices d
  where d.id = v_invite.device_record_id
    and d.shop_sync_key = p_shop_sync_key
  for update;

  if not found or not v_device.is_active
     or v_device.assigned_user_id <> v_invite.assigned_user_id
     or v_device.branch_id <> v_invite.branch_id then
    raise exception using errcode = '22023', message = 'The assigned device slot is no longer active.';
  end if;

  if v_invite.redeemed_at is not null then
    if v_invite.redeemed_device_id <> p_device_id or v_device.device_id <> p_device_id then
      raise exception using errcode = '22023', message = 'This join code has already been used on another device.';
    end if;
    return to_jsonb(v_device);
  end if;

  if v_device.device_id <> '' and v_device.device_id <> p_device_id then
    raise exception using errcode = '22023', message = 'This device slot is already paired to another terminal.';
  end if;

  update public.shop_devices
  set device_id = p_device_id,
      device_name = coalesce(nullif(trim(p_device_name), ''), device_name),
      join_code = '',
      last_synced_at = v_now,
      updated_at = v_now
  where id = v_device.id
  returning * into v_device;

  update beboss_private.shop_device_invites
  set redeemed_at = v_now,
      redeemed_device_id = p_device_id
  where id = v_invite.id;

  return to_jsonb(v_device);
end;
$$;

create or replace function public.redeem_shop_device_invite(
  p_shop_sync_key text,
  p_code_hash text,
  p_device_id text,
  p_device_name text
)
returns jsonb
language sql
security definer
set search_path = ''
as $$
  select beboss_private.redeem_shop_device_invite(
    p_shop_sync_key, p_code_hash, p_device_id, p_device_name
  );
$$;

revoke all on function beboss_private.redeem_shop_device_invite(text, text, text, text) from public;
grant execute on function beboss_private.redeem_shop_device_invite(text, text, text, text) to anon, authenticated, service_role;
revoke all on function public.redeem_shop_device_invite(text, text, text, text) from public;
grant execute on function public.redeem_shop_device_invite(text, text, text, text) to anon, authenticated, service_role;

comment on function public.redeem_shop_device_invite(text, text, text, text) is
  'Atomically redeems a hashed, expiring, single-use staff-device invite. A trusted service-role enrollment Edge Function may complete first-use pairing without legacy tenant headers; public callers still require authenticated tenant context.';

     or length(coalesce(p_device_name, '')) > 120 then
    raise exception using errcode = '22023', message = 'The device pairing details are invalid.';
  end if;

  select * into v_invite
  from beboss_private.shop_device_invites i
  where i.shop_sync_key = p_shop_sync_key
    and i.code_hash = p_code_hash
  for update;

  if not found or v_invite.revoked_at is not null or v_invite.expires_at < v_now then
    raise exception using errcode = '22023', message = 'This join code is invalid, expired, or revoked.';
  end if;

  select coalesce(s.remote_kill_switch, false) into v_kill_switch
  from public.shop_accounts s
  where s.id = p_shop_sync_key;

  if not found or v_kill_switch then
    raise exception using errcode = '42501', message = 'This shop is unavailable for new device pairing.';
  end if;

  select * into v_device
  from public.shop_devices d
  where d.id = v_invite.device_record_id
    and d.shop_sync_key = p_shop_sync_key
  for update;

  if not found or not v_device.is_active
     or v_device.assigned_user_id <> v_invite.assigned_user_id
     or v_device.branch_id <> v_invite.branch_id then
    raise exception using errcode = '22023', message = 'The assigned device slot is no longer active.';
  end if;

  if v_invite.redeemed_at is not null then
    if v_invite.redeemed_device_id <> p_device_id or v_device.device_id <> p_device_id then
      raise exception using errcode = '22023', message = 'This join code has already been used on another device.';
    end if;
    return to_jsonb(v_device);
  end if;

  if v_device.device_id <> '' and v_device.device_id <> p_device_id then
    raise exception using errcode = '22023', message = 'This device slot is already paired to another terminal.';
  end if;

  update public.shop_devices
  set device_id = p_device_id,
      device_name = coalesce(nullif(trim(p_device_name), ''), device_name),
      join_code = '',
      last_synced_at = v_now,
      updated_at = v_now
  where id = v_device.id
  returning * into v_device;

  update beboss_private.shop_device_invites
  set redeemed_at = v_now,
      redeemed_device_id = p_device_id
  where id = v_invite.id;

  return to_jsonb(v_device);
end;
$$;

create or replace function public.redeem_shop_device_invite(
  p_shop_sync_key text,
  p_code_hash text,
  p_device_id text,
  p_device_name text
)
returns jsonb
language sql
security invoker
set search_path = ''
as $$
  select beboss_private.redeem_shop_device_invite(
    p_shop_sync_key, p_code_hash, p_device_id, p_device_name
  );
$$;

revoke all on function beboss_private.redeem_shop_device_invite(text, text, text, text) from public;
grant execute on function beboss_private.redeem_shop_device_invite(text, text, text, text) to anon, authenticated, service_role;
revoke all on function public.redeem_shop_device_invite(text, text, text, text) from public;
grant execute on function public.redeem_shop_device_invite(text, text, text, text) to anon, authenticated, service_role;

comment on function public.redeem_shop_device_invite(text, text, text, text) is
  'Atomically redeems a hashed, expiring, single-use staff-device invite. A trusted service-role enrollment Edge Function may complete first-use pairing without legacy tenant headers; public callers still require authenticated tenant context.';
