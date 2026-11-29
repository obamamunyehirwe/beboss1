-- Private owner/shop credential check for OTP enrollment.
-- Return only a boolean and keep phone/shop values out of REST query URLs.
create or replace function public.is_registered_shop_owner(
  p_username text,
  p_phone text
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_username text;
  v_phone_digits text;
  v_phone_last9 text;
begin
  v_username := lower(btrim(coalesce(p_username, '')));
  v_phone_digits := regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g');

  if length(v_username) < 2 or length(v_username) > 80
     or regexp_replace(v_username, '[a-z0-9._-]', '', 'g') <> ''
     or left(coalesce(p_phone, ''), 1) <> '+'
     or length(v_phone_digits) < 8
     or length(v_phone_digits) > 15
     or left(v_phone_digits, 1) = '0' then
    return false;
  end if;

  v_phone_last9 := right(v_phone_digits, 9);
  if length(v_phone_last9) <> 9 then
    return false;
  end if;

  return exists (
    select 1
    from public.shop_accounts s
    where s.id = v_username || '_' || v_phone_last9
      and lower(btrim(s.owner_username)) = v_username
      and right(regexp_replace(coalesce(s.owner_phone, ''), '[^0-9]', '', 'g'), 9) = v_phone_last9
  );
end;
$function$;

revoke all on function public.is_registered_shop_owner(text, text)
  from public, anon, authenticated;
grant execute on function public.is_registered_shop_owner(text, text)
  to service_role;

comment on function public.is_registered_shop_owner(text, text) is
  'Service-role-only boolean check for a registered BeBoss shop owner. Prevents owner phone and shop key values from being placed in PostgREST query URLs or returned to clients.';
