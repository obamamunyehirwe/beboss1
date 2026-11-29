# Supabase Auth leaked-password protection release gate

**Project:** `beboss` (`ahlpvlhmpfiyeoercxol`)

The live Supabase Auth advisor reports leaked-password protection disabled. This is an Auth service setting, not PostgreSQL DDL; never attempt to fix it by inserting/updating internal `auth` schema rows.

Supabase currently documents leaked-password protection as a Pro-plan-and-above capability. It checks new passwords against the HaveIBeenPwned Pwned Passwords corpus. See the official [password security documentation](https://supabase.com/docs/guides/auth/password-security).

## Enable through the Supabase Dashboard

1. Open the `beboss` project.
2. Go to **Authentication → Sign In / Providers → Email**.
3. Enable **Prevent use of leaked passwords** and save.
4. Re-run the Supabase security advisor.
5. Test owner sign-in, phone/password authentication and password-change/reset flows.

## Enable through the Management API

A scoped Supabase Personal Access Token is required; it must have `auth_config_write` and `project_admin_write` permissions for PATCH, plus `auth_config_read` for the script's verification GET. This token is not a Supabase service-role key. Do not commit it, add it to `.env` files, or paste it into source control.

The repository includes `web/scripts/enable-supabase-leaked-password-protection.ps1`. In PowerShell, set the scoped token in the process environment and run:

```powershell
$env:SUPABASE_ACCESS_TOKEN = Read-Host "Supabase scoped Personal Access Token"
pwsh ./web/scripts/enable-supabase-leaked-password-protection.ps1
Remove-Item Env:SUPABASE_ACCESS_TOKEN
```

The script PATCHes `password_hibp_enabled=true`, performs a GET verification, and prints only the verified Boolean result rather than dumping the full Auth configuration. It fails closed when the token lacks scope or the project plan does not provide the feature.

## Current status

The connected Supabase organization `bebossapp` is confirmed to be on the **Free** plan. Supabase only includes leaked-password protection on Pro and above, so the current plan itself blocks enabling this feature. The setting has **not** been changed from this session. The organization owner must explicitly approve an upgrade to Pro (or higher), then an authorized operator must enable and verify the setting with a token that has `auth_config_write`, `auth_config_read`, and `project_admin_write`. Do not initiate an upgrade or recurring charge without the owner's approval, and do not mark this release gate complete until the plan, Auth toggle, and owner sign-in regression test have all been verified.
