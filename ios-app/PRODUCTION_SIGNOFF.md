# BeBoss iPhone production sign-off

**Verification date:** 29 November 2026  
**Repository:** `obamamunyehirwe/beboss1`, branch `main`  
**Supabase project:** `ahlpvlhmpfiyeoercxol`

This document separates repository/backend checks from acceptance work that can only be completed with Apple signing access, a real iPhone, supported printers and payment-provider accounts. A successful CI build is not proof of a production hardware release.

## Verified in the repository and production backend

- The React Native iPhone app has source paths for POS, inventory, customers/debts, sales, purchasing, branches, staff, offline storage, Keychain credentials, biometric unlock, reports, cloud sync, backups, DataShare, printer support and Master Admin.
- The Master Admin console authenticates the active platform administrator and checks SUPER_ADMIN before privileged operations. It includes individual payment verification, webhook-verified batch approval, licence/shop controls, device and staff controls, configuration, audit/telemetry, and Admin Team grant/revoke using the existing least-privilege server roles.
- Batch approval requires a complete webhook settlement tuple from Flutterwave, Stripe or MTN MoMo: provider, transaction ID, reference, timestamp, RWF currency and exact amount match. Manual claims are left pending for individual merchant-portal verification.
- The iPhone supports Android-compatible v3 `.beboss` import/export, server-signed shop-scoped BBSHARE2 packages, owner/manager scope checks, and stock-transfer send/receive/cancel flows. Cancellation requires a reason and restores source stock.
- Production Supabase was `ACTIVE_HEALTHY`; iOS enrollment and snapshot-sync migrations are present in its migration ledger.
- Production Edge Function `ios-device-auth` was active at version 3. Its deployed `index.ts` matched the repository source byte-for-byte.
- The shared Kotlin iOS arm64 test compilation and Release framework link both completed successfully in workflow run `46229795038`; the combined workflow then failed during the additional Android secure-flavor KSP check, which is being addressed separately.
- GitHub Actions run `46171058350` on commit `8a3b7a0bdb15175b63cc351d1a7722bc0809d3e6` passed TypeScript type-checking, Jest tests, CocoaPods installation, asset preparation and Release compile/link for `iphoneos arm64`.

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
