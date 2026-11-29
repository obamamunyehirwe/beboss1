-- Correct E.164 prefix validation for the normalized owner Auth lookup.
-- Use an explicit prefix and digit-length check to avoid regex escape ambiguity.
create or replace function public.find_auth_user_by_phone(p_phone text)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_match_count integer;
  v_user_id uuid;
  v_normalized_phone text;
begin
  if p_phone is null or left(p_phone, 1) <> '+' then
    return null;
  end if;

  v_normalized_phone := regexp_replace(p_phone, '[^0-9]', '', 'g');
  if length(v_normalized_phone) < 8
     or length(v_normalized_phone) > 15
     or left(v_normalized_phone, 1) = '0' then
    return null;
  end if;

  select count(*)::integer
    into v_match_count
  from auth.users u
  where regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g') = v_normalized_phone;

  if v_match_count = 0 then
    return null;
  end if;

  if v_match_count > 1 then
    raise exception 'More than one Supabase Auth account is associated with this phone. Contact BeBoss support.'
      using errcode = '23505';
  end if;

  select u.id
    into v_user_id
  from auth.users u
  where regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g') = v_normalized_phone
  limit 1;

  return v_user_id;
end;
$function$;

revoke all on function public.find_auth_user_by_phone(text)
  from public, anon, authenticated;
grant execute on function public.find_auth_user_by_phone(text)
  to service_role;

comment on function public.find_auth_user_by_phone(text) is
  'Service-role-only lookup of a Supabase Auth account by normalized E.164 phone digits. Returns only a UUID, never phone data, and fails closed if normalized duplicates exist.';
