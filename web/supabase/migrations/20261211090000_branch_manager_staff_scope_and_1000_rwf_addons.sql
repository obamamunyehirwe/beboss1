-- BeBoss: branch-scoped manager staff administration and linear 1,000 FRw add-ons.
-- The first worker and owner-primary terminal remain included. Each additional
-- active worker and each additional active terminal adds 1,000 FRw/month.
-- Manager privileges are bound to the branch on their registered device row;
-- client-supplied branch IDs and UI role selections are not authorization.

begin;

-- ---------------------------------------------------------------------------
-- Subscription price authority
-- ---------------------------------------------------------------------------
update public.app_config
set per_device_fee_rwf = 1000,
    updated_at = public.now_ms()
where id = 'global'
  and per_device_fee_rwf is distinct from 1000;

alter table public.app_config
  alter column per_device_fee_rwf set default 1000;

alter table public.shop_devices
  alter column monthly_fee_addon_rwf set default 1000;

update public.shop_devices
set monthly_fee_addon_rwf = case when is_owner_primary then 0 else 1000 end
where monthly_fee_addon_rwf is distinct from case when is_owner_primary then 0 else 1000 end;

alter table public.payment_requests
  alter column fee_per_device_rwf set default 1000;

create or replace function public.enforce_shop_device_addon_fee()
returns trigger
language plpgsql
set search_path = public
as $function$
begin
  new.monthly_fee_addon_rwf := case when new.is_owner_primary then 0 else 1000 end;
  return new;
end;
$function$;

drop trigger if exists enforce_shop_device_addon_fee on public.shop_devices;
create trigger enforce_shop_device_addon_fee
before insert or update of is_owner_primary, monthly_fee_addon_rwf on public.shop_devices
for each row execute function public.enforce_shop_device_addon_fee();

comment on column public.shop_devices.monthly_fee_addon_rwf is
  'Server-enforced add-on: primary owner terminal 0 FRw; every additional active terminal 1,000 FRw per month.';

create or replace function public.compute_expected_subscription_fee(
  p_branch_count integer,
  p_worker_count integer,
  p_duration_months integer,
  p_device_count integer default 1
)
returns integer
language plpgsql
stable
set search_path = public
as $function$
declare
  v_branches integer := greatest(coalesce(p_branch_count, 1), 1);
  v_workers integer := greatest(coalesce(p_worker_count, 1), 1);
  v_devices integer := greatest(coalesce(p_device_count, 1), 1);
  v_months integer := greatest(coalesce(p_duration_months, 1), 1);
  v_monthly integer;
  v_gross integer;
  v_discount integer;
begin
  v_monthly :=
    (case when v_branches <= 1 then 5000 when v_branches = 2 then 10000 else 20000 end)
    + greatest(v_workers - 1, 0) * 1000
    + greatest(v_devices - 1, 0) * 1000;
  v_gross := v_monthly * v_months;
  v_discount := case when v_months = 12 then 20 when v_months = 3 then 10 else 0 end;
  return v_gross - ((v_gross * v_discount) / 100);
end;
$function$;

-- Backward-compatible five-argument API. Ignore caller-controlled rate values.
create or replace function public.compute_expected_subscription_fee_with_rate(
  p_branch_count integer,
  p_worker_count integer,
  p_duration_months integer,
  p_device_count integer,
  p_device_rate integer
)
returns integer
language sql
stable
set search_path = public
as $function$
  select public.compute_expected_subscription_fee(
    p_branch_count, p_worker_count, p_duration_months, p_device_count
  );
$function$;

create or replace function public.enforce_payment_request_server_fee()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_monthly integer;
  v_gross integer;
  v_discount integer;
begin
  new.branch_count := greatest(coalesce(new.branch_count, 1), 1);
  new.worker_count := greatest(coalesce(new.worker_count, 1), 1);
  new.device_count := greatest(coalesce(new.device_count, 1), 1);
  new.duration_months := greatest(coalesce(new.duration_months, 1), 1);

  -- Never trust fee_per_device_rwf or an app_config value supplied by a client.
  new.fee_per_device_rwf := 1000;
  v_monthly :=
    (case when new.branch_count <= 1 then 5000 when new.branch_count = 2 then 10000 else 20000 end)
    + greatest(new.worker_count - 1, 0) * 1000
    + greatest(new.device_count - 1, 0) * 1000;
  v_gross := v_monthly * new.duration_months;
  v_discount := case when new.duration_months = 12 then 20 when new.duration_months = 3 then 10 else 0 end;
  new.amount_rwf := v_gross - ((v_gross * v_discount) / 100);

  new.payment_time_ms := coalesce(
    nullif(new.payment_time_ms, 0),
    nullif(new.created_at, 0),
    public.now_ms()
  );
  new.payment_note := left(coalesce(new.payment_note, ''), 1000);
  return new;
end;
$function$;

-- ---------------------------------------------------------------------------
-- Resolve the current registered terminal's branch server-side for RLS.
-- ---------------------------------------------------------------------------
create or replace function beboss_private.current_shop_branch_id()
returns text
language sql
stable
security definer
set search_path = ''
as $function$
  select coalesce((
    select d.branch_id
    from public.shop_devices d
    where d.shop_sync_key = public.current_shop_sync_key()
      and d.device_id = public.current_shop_device_id()
      and d.is_active = true
    limit 1
  ), '');
$function$;

revoke all on function beboss_private.current_shop_branch_id() from public;
grant execute on function beboss_private.current_shop_branch_id() to anon, authenticated, service_role;

create or replace function public.current_shop_branch_id()
returns text
language sql
stable
security invoker
set search_path = ''
as $function$
  select beboss_private.current_shop_branch_id();
$function$;

revoke all on function public.current_shop_branch_id() from public;
grant execute on function public.current_shop_branch_id() to anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Shop-user RLS: owners retain full shop staff control. A branch manager may
-- create active CASHIER workers and update/deactivate CASHIER workers only in
-- the branch assigned to the manager's currently registered terminal.
-- Managers cannot create/promote another OWNER or MANAGER, reassign branches,
-- or edit staff from another branch.
-- ---------------------------------------------------------------------------
drop policy if exists "Tenant insert shop_users" on public.shop_users;
create policy "Tenant insert shop_users"
on public.shop_users
for insert
to anon
with check (
  shop_sync_key = public.current_shop_sync_key()
  and (
    public.current_shop_actor_role() = any (array['OWNER','LEGACY'])
    or (
      public.current_shop_actor_role() = 'MANAGER'
      and role = 'CASHIER'
      and is_active = true
      and assigned_branch_id <> ''
      and assigned_branch_id = public.current_shop_branch_id()
    )
  )
);

drop policy if exists "Admin insert shop_users" on public.shop_users;
create policy "Admin insert shop_users"
on public.shop_users
for insert
to authenticated
with check (
  public.is_beboss_admin()
  or public.is_beboss_staff()
  or (
    shop_sync_key = public.current_shop_sync_key()
    and (
      public.current_shop_actor_role() = any (array['OWNER','LEGACY'])
      or (
        public.current_shop_actor_role() = 'MANAGER'
        and role = 'CASHIER'
        and is_active = true
        and assigned_branch_id <> ''
        and assigned_branch_id = public.current_shop_branch_id()
      )
    )
  )
);

drop policy if exists "Tenant update shop_users" on public.shop_users;
create policy "Tenant update shop_users"
on public.shop_users
for update
to anon
using (
  shop_sync_key = public.current_shop_sync_key()
  and (
    public.current_shop_actor_role() = any (array['OWNER','LEGACY'])
    or (
      public.current_shop_actor_role() = 'MANAGER'
      and role = 'CASHIER'
      and assigned_branch_id <> ''
      and assigned_branch_id = public.current_shop_branch_id()
    )
  )
)
with check (
  shop_sync_key = public.current_shop_sync_key()
  and (
    public.current_shop_actor_role() = any (array['OWNER','LEGACY'])
    or (
      public.current_shop_actor_role() = 'MANAGER'
      and role = 'CASHIER'
      and assigned_branch_id <> ''
      and assigned_branch_id = public.current_shop_branch_id()
    )
  )
);

drop policy if exists "Admin update shop_users" on public.shop_users;
create policy "Admin update shop_users"
on public.shop_users
for update
to authenticated
using (
  public.is_beboss_admin()
  or public.is_beboss_staff()
  or (
    shop_sync_key = public.current_shop_sync_key()
    and (
      public.current_shop_actor_role() = any (array['OWNER','LEGACY'])
      or (
        public.current_shop_actor_role() = 'MANAGER'
        and role = 'CASHIER'
        and assigned_branch_id <> ''
        and assigned_branch_id = public.current_shop_branch_id()
      )
    )
  )
)
with check (
  public.is_beboss_admin()
  or public.is_beboss_staff()
  or (
    shop_sync_key = public.current_shop_sync_key()
    and (
      public.current_shop_actor_role() = any (array['OWNER','LEGACY'])
      or (
        public.current_shop_actor_role() = 'MANAGER'
        and role = 'CASHIER'
        and assigned_branch_id <> ''
        and assigned_branch_id = public.current_shop_branch_id()
      )
    )
  )
);

comment on function public.current_shop_branch_id() is
  'Returns the active branch attached to the caller''s authenticated shop device. Used by RLS to scope manager staff administration.';

commit;
