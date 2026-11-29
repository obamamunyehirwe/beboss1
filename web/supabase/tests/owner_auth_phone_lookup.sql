-- Owner Auth lookup must normalize E.164 formatting without exposing or
-- selecting arbitrary identities. All test Auth users are rolled back.
begin;

do $test$
declare
  v_owner_id uuid := '00000000-0000-4000-8000-000000000601';
  v_duplicate_id uuid := '00000000-0000-4000-8000-000000000602';
  v_lookup_id uuid;
  v_duplicate_rejected boolean := false;
begin
  if has_function_privilege('anon', 'public.find_auth_user_by_phone(text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.find_auth_user_by_phone(text)', 'EXECUTE') then
    raise exception 'Client roles must not execute the service-only Auth phone lookup.';
  end if;
  if not has_function_privilege('service_role', 'public.find_auth_user_by_phone(text)', 'EXECUTE') then
    raise exception 'The service role must execute the Auth phone lookup.';
  end if;

  insert into auth.users (id, phone)
  values (v_owner_id, '+250 788-000-601');

  v_lookup_id := public.find_auth_user_by_phone('+250788000601');
  if v_lookup_id is distinct from v_owner_id then
    raise exception 'An existing Auth account must be found when phone formatting differs.';
  end if;

  if public.find_auth_user_by_phone('250788000601') is not null then
    raise exception 'The Auth lookup must reject values without an E.164 plus prefix.';
  end if;

  insert into auth.users (id, phone)
  values (v_duplicate_id, '+250-788-000-601');

  begin
    perform public.find_auth_user_by_phone('+250788000601');
  exception when unique_violation then
    v_duplicate_rejected := true;
  end;

  if not v_duplicate_rejected then
    raise exception 'The lookup must fail closed when multiple normalized phone records exist.';
  end if;

  if has_function_privilege('anon', 'public.is_registered_shop_owner(text,text)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.is_registered_shop_owner(text,text)', 'EXECUTE') then
    raise exception 'Client roles must not execute registered shop-owner validation.';
  end if;
  if not has_function_privilege('service_role', 'public.is_registered_shop_owner(text,text)', 'EXECUTE') then
    raise exception 'The service role must execute registered shop-owner validation.';
  end if;

  insert into public.shop_accounts (id, shop_name, owner_username, owner_phone)
  values (
    'ownerlookup_788000601',
    'OTP lookup regression shop',
    'ownerlookup',
    '+250 788-000-601'
  );

  if not public.is_registered_shop_owner('ownerlookup', '+250788000601') then
    raise exception 'Registered owner credentials must match despite phone formatting differences.';
  end if;
  if public.is_registered_shop_owner('notowner', '+250788000601') then
    raise exception 'The owner lookup must reject a mismatched username.';
  end if;
  if public.is_registered_shop_owner('ownerlookup', '250788000601') then
    raise exception 'The owner lookup must reject non-E.164 phone values.';
  end if;
end
$test$;

rollback;
