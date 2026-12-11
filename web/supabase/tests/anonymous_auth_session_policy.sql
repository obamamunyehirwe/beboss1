-- Verify that anonymous Auth sessions are denied while permanent users
-- and the separate legacy anon API-key role retain their intended access.
begin;

do $test$
declare
  v_expected integer := 20;
  v_actual integer;
  v_realtime_exists boolean := to_regclass('realtime.messages') is not null;
begin
  if v_realtime_exists then
    v_expected := v_expected + 1;
  end if;

  select count(*) into v_actual
  from pg_policies
  where policyname = 'Deny anonymous Auth sessions'
    and schemaname in ('public','storage','realtime')
    and permissive = 'RESTRICTIVE'
    and roles = array['authenticated']::name[]
    and coalesce(qual,'') like '%is_anonymous%'
    and coalesce(with_check,'') like '%is_anonymous%';

  if v_actual <> v_expected then
    raise exception 'Expected % restrictive anonymous-session policies, found %.', v_expected, v_actual;
  end if;

  if not exists (
    select 1 from pg_policies
    where schemaname='public'
      and tablename='shop_accounts'
      and policyname='Tenant read shop_accounts'
      and roles = array['anon']::name[]
  ) then
    raise exception 'Legacy anon-role shop-key access policy was unexpectedly removed.';
  end if;
end
$test$;

select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000123","role":"authenticated","is_anonymous":true}',
  true
);
set local role authenticated;

do $anonymous$
declare v_count integer;
begin
  select count(*) into v_count from public.app_config;
  if v_count <> 0 then
    raise exception 'Anonymous Auth session unexpectedly read app_config (% rows).', v_count;
  end if;
end
$anonymous$;

reset role;
-- Permanent authenticated sessions issued before the is_anonymous claim was
-- present must remain compatible; a missing claim is not an anonymous session.
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000124","role":"authenticated"}',
  true
);
set local role authenticated;

do $legacy_permanent$
declare v_count integer;
begin
  select count(*) into v_count from public.app_config;
  if v_count < 1 then
    raise exception 'Permanent authenticated sessions without the newer claim lost app_config access.';
  end if;
end
$legacy_permanent$;

reset role;
select set_config(
  'request.jwt.claims',
  '{"sub":"00000000-0000-4000-8000-000000000123","role":"authenticated","is_anonymous":false}',
  true
);
set local role authenticated;

do $permanent$
declare v_count integer;
begin
  select count(*) into v_count from public.app_config;
  if v_count < 1 then
    raise exception 'Permanent authenticated users lost app_config read access.';
  end if;
end
$permanent$;

reset role;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
set local role anon;

do $legacy$
declare v_count integer;
begin
  select count(*) into v_count from public.app_config;
  if v_count < 1 then
    raise exception 'Legacy anon API-key clients lost app_config read access.';
  end if;
end
$legacy$;

rollback;
