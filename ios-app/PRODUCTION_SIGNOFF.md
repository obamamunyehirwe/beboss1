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
- Production Edge Functions were verified active: `issue-bb3-unlock` v11 (JWT required), `admin-team` v4 (handler-side JWT/admin role checks), and `ios-device-auth` v9 (device-credential authorization, secure snapshot sync, APNs token registration/delivery, active-device/staff/branch revalidation and rate-limited silent sync wake-ups). The deployed v9 `index.ts` was verified byte-for-byte against `main`. The existing gateway webhook v6 and checkout v8 were also previously source-matched.
- Shared Kotlin iOS arm64 framework compilation and Android cross-check passed in the recent shared Kotlin workflow. Use the latest GitHub Actions run on `main` for the live React Native iPhone TypeScript, POS tests, CocoaPods and `iphoneos arm64` compile/link result; earlier runs may be cancelled by newer commits.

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


## Additional parity implemented on 29 November 2026

- **Appearance and languages:** English, Kinyarwanda, French and Swahili are supported, with System/Light/Dark appearance applied to shop and Master Admin screens. The localization regression test scans static JSX text, title/label/placeholder props, native alert titles/messages/buttons, and BeBoss translations in the shop screen, Master Admin and barcode scanner. The latest static scan found 435 text/alert labels with zero untranslated entries (intentional literals such as the chart abbreviation and example email are excluded). User-entered text, arbitrary server errors and unmapped dynamic content still use English fallback. A native-speaker linguistic/visual review remains required.
- **iOS background sync:** `react-native-background-fetch` requests a 15-minute minimum interval and uses server-authorized device identity, expected-generation upload, conflict merge/retry, verified download and exact outbox acknowledgement. iOS may defer or skip tasks; it is not a deterministic Android WorkManager schedule and it does not continue after a user force-quits BeBoss. A locked device may defer because the SQLCipher key is Keychain-protected for when-unlocked access.
- **LAN/Wi-Fi peer sync:** Bonjour DNS-SD `_beboss._tcp` interoperation with Android NSD, TCP 8989 hub host/client, manual IPv4 fallback and the Android-compatible AES-256-GCM/GZIP/HMAC/timestamp/nonce protocol. Server v4 `lan_secret` validates the enrolled device, owner/manager role, branch and shop remote kill switch; the 256-bit secret remains in device-only Keychain. Manager records are branch-scoped. LAN merges never acknowledge the cloud outbox. iOS uses Bonjour/manual IP and does not implement Android's UDP broadcast fallback on port 8990. The iPhone hub stops on app suspension; keep BeBoss open while hosting.
- **Network printing:** RAW TCP Wi-Fi ESC/POS, commonly port 9100, with configurable host/port and Bonjour `_pdl-datastream._tcp`/`_ipp._tcp` discovery, in addition to compatible BLE ESC/POS GATT printing. Printer model/firmware acceptance is still required.
- **Local and remote alerts:** the iPhone keeps local sales, low-stock, debt, target, security and transfer alerts. Native APNs registration is bridged into React Native; APNs tokens are stored in a service-role-only RLS table; the server can deliver same-shop/manager-branch scoped alert payloads, suppress the source device and deactivate tokens Apple marks unregistered. Every send revalidates the current active shop-device record, assigned staff status/role, branch assignment and branch status to reject stale tokens after device revocation or reassignment.
- **Silent cloud-sync wake-ups:** accepted iPhone uploads send an optional APNs `content-available` wake-up to other enrolled iPhones, rate-limited to one per device every 20 minutes. The native app delegate holds the background fetch completion callback while JavaScript attempts a verified snapshot sync (25-second safety timeout). This is still best-effort: APNs/iOS may delay, coalesce or suppress the wake-up, and force-quit apps are not relaunched.
- **APNs configuration outstanding:** Supabase Edge Function secrets `APNS_AUTH_KEY_P8`, `APNS_KEY_ID`, `APNS_TEAM_ID` and `APNS_TOPIC=rw.beboss.ios` must be configured before the production function will send real pushes. A development-signed device and a production-signed TestFlight/App Store build must each be registered against the matching APNs environment.
- **MFi printer transport outstanding:** generic Bluetooth Classic/SPP and MFi/ExternalAccessory are not portable printer interfaces. Apple requires the exact accessory manufacturer's protocol identifier to be declared in the app's `UISupportedExternalAccessoryProtocols` plist array and the manufacturer decides which apps may connect. Add support only after the exact printer make/model/protocol is known.
- **Hardware/distribution acceptance outstanding:** no real iPhone, specific BLE/Wi-Fi/MFi printer models, live payment provider sandbox credentials, Apple distribution certificate or provisioning profile were available in this session. CI compilation is not proof of physical-device acceptance.