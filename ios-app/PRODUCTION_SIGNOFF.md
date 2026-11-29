# BeBoss iPhone production sign-off

**Verification date:** 29 November 2026  
**Repository:** `obamamunyehirwe/beboss1`, branch `main`  
**Supabase project:** `ahlpvlhmpfiyeoercxol`

This document separates repository/backend checks from acceptance work that can only be completed with Apple signing access, a real iPhone, supported printers and payment-provider accounts. A successful CI build is not proof of a production hardware release.

## Verified in the repository and production backend

- The React Native iPhone app has source paths for POS, inventory, customers/debts, sales, purchasing, branches, staff, offline storage, Keychain credentials, biometric unlock, reports, cloud sync, backups, DataShare, printer support and Master Admin.
- The Master Admin console authenticates the active platform administrator and checks SUPER_ADMIN before privileged operations. It includes individual payment verification, webhook-verified batch approval, licence/shop controls, device and staff controls, configuration, CSV and executive PDF exports, cloud-health diagnostics, paginated payment/shop/telemetry/activity lists, audit/telemetry views, and Admin Team grant/revoke using the existing least-privilege server roles.
- Batch approval requires a complete webhook settlement tuple from Flutterwave, Stripe or MTN MoMo: provider, transaction ID, reference, timestamp, RWF currency and exact amount match. Manual claims are left pending for individual merchant-portal verification.
- The iPhone supports Android-compatible v3 `.beboss` import/export, server-signed shop-scoped BBSHARE2 packages, owner/manager scope checks, and stock-transfer send/receive/cancel flows. Cancellation requires a reason and restores source stock.
- Production Supabase was `ACTIVE_HEALTHY`; iOS enrollment and snapshot-sync migrations are present in its migration ledger.
- Production Edge Functions are active and match the repository sources byte-for-byte: `issue-bb3-unlock` v11 (JWT required), `admin-team` v4 (self-authorized JWT role checks), and `ios-device-auth` v3 (device-credential authorization). The existing gateway webhook v6 and checkout v8 also match `main`.
- GitHub Actions run `46230786577` confirmed the shared Kotlin module's iOS arm64 test compilation and Release framework link succeeded. The Android cross-check then reached both secure and transition KSP tasks successfully and exposed a missing explicit return in the extracted cloud-sync stage; that return is fixed on `main` in commit `21f6d0c0a0d2d33349d3f36c6791639f2d8c5391`. Run `46231028944` is rechecking both targets.
- React Native iPhone run `46230835898` passed app TypeScript checking, portable POS tests, CocoaPods installation and asset preparation, and is currently compiling/linking the actual `iphoneos arm64` app. The unsigned-device-artifact step follows the compile/link stage.

## Required before customer production rollout

### 1. Apple distribution signing

The unsigned `BeBoss.app` from the normal CI workflow is not installable on a standard iPhone. Add these repository Actions secrets without committing them:

- `APPLE_TEAM_ID`
- `IOS_DISTRIBUTION_CERTIFICATE_P12_BASE64`
- `IOS_DISTRIBUTION_CERTIFICATE_PASSWORD`
- `IOS_PROVISIONING_PROFILE_BASE64`
- `IOS_PROVISIONING_PROFILE_NAME`

The provisioning profile must match bundle ID `rw.beboss.ios` and the same Team ID. Then run **Actions → Sign and export BeBoss iPhone IPA → Run workflow**. Confirm the signed IPA artifact exists and code-sign verification passes. Upload it through App Store Connect/TestFlight and complete Apple's review/distribution steps. Never commit private keys or provisioning files.

### 2. Physical iPhone acceptance

Test on real iPhones across the minimum and current supported iOS versions:

- Install, first registration, owner SMS OTP, invitation redemption, assigned branch/staff login and revoked-device rejection.
- POS sales, discounts, cash/MoMo/partial payments, receipts, reversals and offline queue replay.
- Camera/barcode scan in bright/dim conditions; background/foreground, force quit, restart and low-memory recovery.
- SQLCipher database creation, Keychain key retention, Face ID/Touch ID, encrypted backup export/restore and app upgrade.
- DataShare v3 and BBSHARE2 import/export, wrong-shop rejection, manager branch scope, duplicate/replay rejection and interrupted/conflicting sync.
- Branch transfer send → receive and send → cancel with reason; verify exact stock quantities on both branches.
- BLE printer scan/connect/reconnect, line wrapping, non-ASCII product names, long receipts, chunked writes, paper-out/disconnect and repeat print. Test each exact printer model. This build supports BLE devices exposing compatible ESC/POS GATT services only. Bluetooth Classic and MFi/ExternalAccessory protocols are not implemented.
- Run payment operations in provider sandbox/test mode first. Verify callbacks/webhooks, currency, amount, transaction/reference, duplicate events, refunds and reconciliation. Use controlled low-value live transactions only after provider approval and internal sign-off.

Record device model, iOS version, printer make/model/firmware, test case, result and evidence. Do not mark hardware acceptance complete based on CI alone.

### 3. Supabase and operational security

- Re-run Supabase Security Advisors before release. The latest check reported leaked-password protection disabled and several SECURITY DEFINER functions callable by authenticated users. Confirm each function's internal permission guard and enable leaked-password protection in **Supabase Dashboard → Authentication → Security and Protection**.
- RLS-enabled private tables with no anon/authenticated policies are expected to remain inaccessible to client roles; do not add permissive policies solely to silence the advisor.
- Validate owner OTP, invitations, device revocation, DataShare, snapshot conflicts and payment webhooks with non-production shops before enabling customer traffic.
- Confirm the SMS provider, sender registration, delivery, quotas and failure/retry behaviour. A code path or API response alone does not prove that a real SMS arrived.

### 4. Background execution and support

iOS can suspend background work. Verify upload/retry after relaunch and document expected sync behaviour; do not promise Android-style continuous background sync. Monitor Edge Function logs, payment webhook failures, device-auth failures and iOS crash telemetry after TestFlight rollout.

## Release decision

The source implementation, live iOS migrations/function and unsigned physical-device build have been verified. **Production distribution is not signed off yet** until Apple signing secrets are configured, a signed IPA is exported, and the physical-device/printer/payment acceptance matrix is completed with evidence.
