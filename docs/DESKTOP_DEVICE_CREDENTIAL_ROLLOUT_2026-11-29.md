# BeBoss Desktop per-device credential rollout — 29 November 2026

## Implemented on this branch

- A desktop can obtain a device credential only after the registered shop owner has an active confirmed-phone Supabase Auth session and the desktop is registered in `shop_devices`.
- Desktop credential issuance requires a recent password authentication (15-minute window), an active registered `DESKTOP:<installation UUID>` row, role `OWNER`, and exact assignment to the verified shop owner. It cannot claim an unpaired/primary Android slot.
- The server returns a random 256-bit access token and single-use refresh token. PostgreSQL stores only SHA-256 digests in `beboss_private.android_device_credentials`; plaintext token pairs are returned once.
- Desktop stores its token pair in the existing encrypted SQLCipher secure-value store, under a key scoped to the normalized tenant identity. The SQLCipher encryption key remains protected by the OS credential vault (and DPAPI recovery copy on Windows).
- Access credentials expire after 24 hours; refresh credentials expire after 90 days. The client refreshes before access expiry, uses a per-process single-flight guard, and stores only the rotated token pair. Server-side refresh uses the existing shared `android-device-auth` endpoint and its single-use refresh RPC.
- Cloud operations from the new desktop client include `X-BeBoss-Device-ID` and `X-BeBoss-Device-Token`. The Edge Function validates the device token through the database tenant resolver and also checks that the matching desktop is active, owner-assigned, and still belongs to the authenticated owner.
- For rollout compatibility, old desktop releases continue using the already-confirmed owner-JWT route while `legacy_sync_disabled=false`. Once a shop completes the owner-approved one-way cutover, the Edge Function requires device headers for desktop operations. New releases already supply them.
- Server-side database triggers explicitly revoke token rows when a device is paused, moved to a different shop, re-identified, reassigned or changes role. A shop remote kill switch revokes every credential. Deleting a device cascades its credential row through the existing foreign key.

## Production migration

The additive migration `20261129151227_revoke_device_credentials_on_registry_change` has been applied to the connected production Supabase database and added to `web/supabase/migrations`. It does not change `legacy_sync_disabled`, delete data, or rotate existing users' keys.

The live project still has two shops with legacy sync accepted. The device inventory query found one active registered terminal without a valid current device credential. The desktop credential lifecycle allows registered owner desktops to enroll on their next fresh owner password sign-in, but the remaining physical Android/other device must be enrolled on that device with its owner's OTP flow.

**Do not run `device_retire_legacy` or set `legacy_sync_disabled=true` until every active registered terminal in the shop has a valid, tested refresh credential.** The existing retirement RPC performs that full-coverage check and returns false while any active terminal is missing or has expired credentials. The cutover is deliberately one-way and can stop old builds from syncing.

## Supabase Auth leaked-password protection

The project advisor reports leaked-password protection disabled. The connected organization is confirmed to be on the **Free** plan, which does not include this feature. This is not a PostgreSQL migration. The owner must first approve an upgrade to Pro or above; then configure it under Authentication → Sign In / Providers → Email or through the Management API `PATCH /v1/projects/{ref}/config/auth` with `password_hibp_enabled=true`.

The repository includes `web/scripts/enable-supabase-leaked-password-protection.ps1` plus an operator guide. It requires a scoped Supabase Personal Access Token with `auth_config_write` and `project_admin_write` for the update and `auth_config_read` for the script's verification GET; the token must be supplied by the project owner through the process environment. This connector session has no Auth configuration write action or Management API token, so the live setting has **not** been changed from this session. After the operator enables it, rerun the security advisor and test owner sign-in/password-reset flows.

## Automated checks

- Native desktop tests cover strict tenant/device binding, malformed token rejection, token expiry and refresh thresholds.
- Supabase SQL regression tests cover tenant isolation, invalid/revoked/expired credentials, device reassignment revocation, device pause revocation, shop kill-switch revocation, and the legacy retirement coverage guard.
- CI must pass desktop Node regression tests, TypeScript, Vite build, Rust/SQLCipher tests, Edge Function checks, database migration tests and Windows NSIS installer smoke tests on the final PR head.

## Manual acceptance still required

- Enroll the actual registered Android/other terminal(s) in the two production shops and verify refresh, restart, app update, pause, unpause/re-enrollment and recovery on those devices.
- Sign in on at least two Windows desktop installations; verify per-installation credentials differ, refresh works after expiry, a paused/reassigned/deleted terminal is rejected, and the other terminal remains active.
- Test offline sales during internet loss, durable outbox recovery, concurrent edits/tombstones, duplicate and interrupted uploads, and backup/restore on a clean installation.
- Only after the per-shop coverage report and owner approval, call the existing legacy-retirement operation on that shop, confirm it returns success, then test that old header-only requests fail while enrolled Android/iOS/Desktop credentials continue to sync.

CI is not a substitute for physical device/network acceptance or a production installer signed with the owner's configured release certificate.


## Production deployment status — 29 November 2026

- Merged to `main` through PRs #176, #177, #178 and #179. Main merge commit for the final compatibility gate: `47947386c0e02c4bb2d4195c1d4f72c8ae67a6a5`.
- Production Supabase migration `20261129151227_revoke_device_credentials_on_registry_change` is applied. Both revocation triggers were verified present; transaction-only smoke tests validated device pause, reassignment, shop remote kill switch, and single-use refresh rotation/replay rejection.
- Production Edge Function `beboss-desktop` was deployed from `main` and verified as **version 30, ACTIVE**. The live function source includes the `X-BeBoss-Client` CORS header, modern-desktop credential gate, and server-side registered-owner device verifier.
- The production Worker deployment workflow completed successfully. Main CI has passed Web lint/tests/production build, workflow validation, and Supabase tenant-isolation migration/tests. Desktop native Tauri and Android emulator tests were still running at the last checked status; Windows installer and cross-platform packages have not yet been fully accepted.
- Production organisation plan is **Free**. Supabase's official password-security documentation says leaked-password protection requires Pro or above. The setting is still disabled; upgrade the project subscription first, then run the documented Auth configuration step and owner sign-in regression. No subscription change was made.
- Live inventory remains in dual-stack mode: two shops have legacy sync enabled, and one active registered device still lacks a valid current device credential. One shop has zero active registered terminals. Do not retire the legacy route for either shop until every active terminal has a valid, tested credential; the empty shop needs at least one real registered active device before its retirement check can pass.
- Manual acceptance remains: owner-enroll the actual Android/other terminal, update the desktop installation, test credential issuance/refresh/revocation, offline outbox reconciliation, simultaneous multi-device updates, LAN pairing/data share, and encrypted backup restore on separate devices. Production-signed macOS and Windows/Linux installers require owner-controlled signing credentials.
