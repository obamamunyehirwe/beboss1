-- Prevent anonymous Supabase Auth sessions from inheriting permissions
-- granted to permanent authenticated users. The separate PostgreSQL anon role
-- used by BeBoss legacy shop-key sync is intentionally unaffected.
begin;


drop policy if exists "Deny anonymous Auth sessions" on public.admin_audit_logs;
create policy "Deny anonymous Auth sessions"
on public.admin_audit_logs
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.admin_profiles;
create policy "Deny anonymous Auth sessions"
on public.admin_profiles
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.announcements;
create policy "Deny anonymous Auth sessions"
on public.announcements
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.apk_downloads;
create policy "Deny anonymous Auth sessions"
on public.apk_downloads
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.app_config;
create policy "Deny anonymous Auth sessions"
on public.app_config
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.app_releases;
create policy "Deny anonymous Auth sessions"
on public.app_releases
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.branch_sync_snapshots;
create policy "Deny anonymous Auth sessions"
on public.branch_sync_snapshots
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.cloud_sync_events;
create policy "Deny anonymous Auth sessions"
on public.cloud_sync_events
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.contact_messages;
create policy "Deny anonymous Auth sessions"
on public.contact_messages
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.device_security_telemetry;
create policy "Deny anonymous Auth sessions"
on public.device_security_telemetry
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.payment_requests;
create policy "Deny anonymous Auth sessions"
on public.payment_requests
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.shop_accounts;
create policy "Deny anonymous Auth sessions"
on public.shop_accounts
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.shop_branches;
create policy "Deny anonymous Auth sessions"
on public.shop_branches
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.shop_devices;
create policy "Deny anonymous Auth sessions"
on public.shop_devices
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.shop_owner_memberships;
create policy "Deny anonymous Auth sessions"
on public.shop_owner_memberships
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.shop_stock_transfers;
create policy "Deny anonymous Auth sessions"
on public.shop_stock_transfers
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.shop_users;
create policy "Deny anonymous Auth sessions"
on public.shop_users
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.unlock_codes;
create policy "Deny anonymous Auth sessions"
on public.unlock_codes
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on public.user_roles;
create policy "Deny anonymous Auth sessions"
on public.user_roles
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

drop policy if exists "Deny anonymous Auth sessions" on storage.objects;
create policy "Deny anonymous Auth sessions"
on storage.objects
as restrictive
for all
to authenticated
using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false);

-- Realtime is a managed schema in hosted Supabase and may not exist in the
-- minimal local PostgreSQL test harness.
do $policy$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists "Deny anonymous Auth sessions" on realtime.messages';
    execute $create$
      create policy "Deny anonymous Auth sessions"
      on realtime.messages
      as restrictive
      for all
      to authenticated
      using (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
      with check (coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) is false)
    $create$;
  end if;
end
$policy$;

commit;
