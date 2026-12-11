# BeBoss production-readiness execution record — 11 December 2026

**Repository:** `obamamunyehirwe/beboss1`  
**Working branch:** `main`  
**Scope:** Android POS, Tauri desktop, React Native iPhone app, web/Admin Center, Supabase database and Edge Functions, and release automation.

This record documents repository changes and the evidence available during this review. It is not an independent penetration test, production security certification, signed-release attestation, physical-device acceptance report, or disaster-recovery certification.

## Changes committed to main

- **Android CI emulator:** enabled Android Emulator's software TCG mode for Linux runners that do not expose KVM. The prior instrumentation job failed before tests could start because the emulator had exited with `Software CPU emulation (-accel off) is not supported`.
- **Production migration history:** renamed the three existing SQL files to the exact versions already present in the production Supabase migration ledger: `20261129080823_atomic_admin_release_audit.sql`, `20261129080922_atomic_shop_payment_owner_audit.sql`, and `20261129081240_atomic_admin_team_roles.sql`. This avoids replaying those same schema changes under new timestamps.
- **Admin Center audit integrity:** added transactional audit triggers for `app_config` and `contact_messages`. Events record operation and changed field names, but do not copy contact phone/email, personal data or private operator notes. The inbox update/delete handlers now use the caller-scoped Supabase client, detect missing/denied rows, and no longer use a service-role delete. Deletion is governed by the same `inbox.manage` permission as inbox updates.
- **Admin audit regression:** added SQL tests for configuration and inbox audit events and included them in the database CI script.
- **Android analytics integrity:** removed proportional approximation for branch-filtered items sold. Item counts, top products and category revenue now filter on the same sale branch as revenue/profit. The ViewModel analytics flows now refresh when the selected/effective branch changes. Added Room/Robolectric regression coverage with different sales across two branches.
- **iOS CI reliability:** the app-icon preparation script is invoked through Bash so its Unix executable bit is not required by the runner. The iOS workflow currently uses `npm install` because its committed `package-lock.json` is missing entries for several dependencies declared in `package.json`; `npm ci` was tested and correctly rejected that stale lockfile.

## Supabase changes and verification

The additive migration `atomic_admin_config_inbox_audit` was applied to the live project `ahlpvlhmpfiyeoercxol`. Supabase recorded it as migration version `20261211073925`.

The live database was inspected after application:

- The `app_config` after-insert/update trigger is present.
- The `contact_messages` after-update/delete trigger is present.
- The trigger function's execute ACL is owner-only; application roles cannot call it directly.
- The contact-message delete policy is now scoped to authenticated users with `inbox.manage`.
- A transient live SQL regression updated and restored the original global configuration, inserted/updated/deleted a temporary inbox record, asserted audit event creation and PII exclusion, and removed its temporary audit rows. The block completed successfully.

Production data was not reset or bulk-modified.

## CI / deployment evidence at review time

- Cloudflare Worker deployment succeeded for commit `5742b09a9c6e40644ccb93a1e17cdd0a3c69d6ab` (run [48738087404](https://github.com/obamamunyehirwe/beboss1/actions/runs/48738087404)).
- The latest cross-platform verification at the time this record was written was still running: [Verify BeBoss run 48738870971](https://github.com/obamamunyehirwe/beboss1/actions/runs/48738870971).
- The latest React Native iPhone device build was still running: [iPhone build run 48738870983](https://github.com/obamamunyehirwe/beboss1/actions/runs/48738870983).
- The shared Kotlin iPhone arm64 build was still running: [shared Kotlin run 48738731818](https://github.com/obamamunyehirwe/beboss1/actions/runs/48738731818).
- A prior Tauri Linux AppImage/DEB and macOS Intel/Apple Silicon build completed successfully on 29 November 2026 (run [46280770312](https://github.com/obamamunyehirwe/beboss1/actions/runs/46280770312)). No desktop source files changed after that successful package build in this review.
- A previous iPhone CI attempt passed TypeScript, POS unit tests and CocoaPods installation, then failed at the asset-preparation script's file permission. That invocation is now fixed. A later `npm ci` attempt failed because the lockfile was stale; the workflow was switched back to `npm install` to allow build validation to proceed.

A running, queued, cancelled, or partially completed workflow is not a passing release result. Re-check the current workflow runs before using these builds for a customer release.

## Open production blockers

### P0 — Tenant device-credential cutover

A read-only query of the live Supabase project returned:

| Measure | Current value |
|---|---:|
| Shop accounts | 2 |
| Shops still accepting legacy sync | 2 |
| Active registered terminals | 1 |
| Active terminals with a current per-device credential | 0 |
| Active terminals missing a current per-device credential | 1 |

Do **not** disable legacy sync as a quick repository-only fix. The active terminal must first be enrolled through the owner flow on that physical device; its per-device credential must be verified to refresh and sync successfully. Only then should the owner-approved retirement operation be used and legacy-header rejection tested.

### P0 — Historical Android signing key exposure

The earlier repository audit identified a release keystore in reachable public Git history. Removing the file from the current tree does not revoke the key. Treat the old identity as compromised until the replacement signing identity and certificate fingerprint are registered and validated. Confirm installed-app upgrade/signing lineage requirements before changing the production key. The guarded all-ref history purge is a separate manual operation and must not run before that migration plan is approved and verified.

### P1 — Supabase Auth leaked-password protection

The live Supabase organization is on the Free plan, and the project's Auth security advisor reports leaked-password protection disabled. The feature requires an eligible paid plan. This needs the project owner's approval to upgrade, followed by enabling the Auth setting and verifying it through a fresh read and the security advisor. It was not changed during this review.

### P1 — Production binary signing and provenance

- Android: configure and verify the owner-controlled upload/release key and expected certificate fingerprint; never distribute a debug-signed APK.
- Windows: configure a trusted Authenticode publisher certificate and verify the signed installer.
- macOS: configure Developer ID signing, notarization and stapling.
- Linux: configure production GPG signing and fingerprint verification.

CI smoke-test or unsigned artifacts are not production customer releases.

### P1 — iPhone distribution and hardware

The iPhone workflow currently validates and builds an unsigned physical-device app. Signed IPA distribution still needs Apple distribution credentials and a matching provisioning profile. APNs requires the production key/team/topic secrets. Test on real supported iPhones and the exact printer/scanner/payment hardware. Current documented printer support is BLE ESC/POS GATT and supported network printing; Bluetooth Classic/SPP and MFi/ExternalAccessory are not interchangeable generic transports.

### P1 — Live operations acceptance

Still required: provider-backed MTN/Airtel payment and refund transactions with settlement reconciliation; role-by-role production-equivalent RBAC tests; offline multi-device conflict and device-revocation tests; encrypted backup restore on a clean installation; interrupted SQLCipher upgrade tests; printer/scanner acceptance; crash and alert delivery verification; and an independent security assessment with remediation/retest.

## Release decision

BeBoss has substantial native and web functionality, automated tests, Supabase RLS and transactional controls, and multi-platform packaging workflows. The changes above improve correctness and auditability, but **the whole system is not yet production-signed-off**. Do not describe it as fully production-ready until the P0 device/signing gates and the applicable P1 provider, Auth, platform-signing, hardware, recovery and security-assessment gates have recorded passing evidence.
