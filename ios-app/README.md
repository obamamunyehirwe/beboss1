# BeBoss iPhone application

This is the native iPhone client for BeBoss. It shares the BeBoss business model and cloud snapshot protocol with Android and desktop, while keeping its own iOS-native database, credentials and device identity. The Android app remains under `app/`; this project does not copy Android private storage or Android Keystore secrets to iOS.

## Technology

- React Native 0.88.1, React 19.3 and TypeScript
- SQLCipher-backed SQLite through OP-SQLite
- Apple Keychain for the database key, Supabase session and revocable iPhone device credentials
- PBKDF2-HMAC-SHA256 local PIN/password hashes using the Android-compatible `pbkdf2v2` wire format
- AES-256-GCM password-encrypted portable backups
- Face ID / Touch ID through Keychain access control
- VisionCamera barcode scanning
- Bluetooth Low Energy ESC/POS receipt printing
- Supabase Edge Functions for owner verification, device enrollment and signed snapshot synchronization

## Configure the cloud client

Copy `.env.example` to `.env` and set only the BeBoss public Supabase project URL and publishable key:

    SUPABASE_URL=https://YOUR_PROJECT.supabase.co
    SUPABASE_PUBLISHABLE_KEY=sb_publishable_...

Do not put a service-role key, the shop DataShare signing key, an Android Keystore secret or a device token in `.env`, source control, reports or backup exports. The iPhone's opaque device credentials are held in Apple Keychain.

## Build an unsigned iPhone device app

The device build requires macOS, Xcode with an iOS device SDK, Node.js 22.13 or later, Ruby and CocoaPods.

From this directory:

    npm install
    npm run typecheck
    npm test -- --runInBand
    ./scripts/prepare-ios-assets.sh
    bundle install
    bundle exec pod install --project-directory=ios
    xcodebuild -workspace ios/BeBoss.xcworkspace -scheme BeBoss -sdk iphoneos -configuration Release -destination 'generic/platform=iOS' -derivedDataPath build/ios-device CODE_SIGNING_ALLOWED=NO build

The CI workflow builds for the physical-device `iphoneos` SDK. An unsigned `BeBoss.app` is not installable on an ordinary iPhone until it is signed. Device installation and TestFlight/App Store distribution require an Apple Developer Team, valid signing certificates and provisioning profiles; those credentials must not be committed to the repository.

## Local business workflows

- First-run shop workspace and owner setup, local staff sign-in and login throttling
- Role-enforced owner, manager and cashier access, checked in repository mutations
- Dashboard, sales overview and low-stock monitoring
- POS with catalogue search, barcode scanner, held carts, discounts, customer selection, split/partial payments, credit validation, quick custom sale, atomic checkout, receipt history and controlled sale reversal
- Product inventory, archive, stock adjustments and reorder levels
- Customer records, credit limits, debt collection/payment ledger and receivables ageing
- Supplier purchases, purchase records and controlled purchase deletion
- Branch and warehouse records, operating states and controlled stock transfers with receive/cancel actions
- Staff records, owner/manager/cashier permission presets and one-account-per-enrolled-iPhone access
- Sales and inventory CSV exports, customer-debt ageing analytics, local operational diagnostics and audit-event writing
- Password-encrypted backup export and same-shop restore, plus authenticated Android DataShare package import and record merging
- Face ID / Touch ID, BLE receipt printing, subscription price estimates, hosted provider checkout/status checks and account-bound BB3 voucher redemption with replay protection
- Master Admin payment/licence/device/team governance, verified batch approvals, audit and telemetry views, cloud diagnostics, CSV and executive PDF reporting

## Secure iPhone cloud synchronization

Cloud synchronization is implemented, but it is not authorized by an ordinary SMS-authenticated session alone. An iPhone must be paired with an active device slot using the owner-issued invitation. The enrollment endpoint verifies the fresh SMS-confirmed shop-owner session, redeems the invitation, confirms the assigned active staff account and role, and obtains a revocable device credential. The credential is stored in Keychain and is refreshed through the device-auth Edge Function.

The sync endpoint authenticates the iPhone using its device ID and opaque access token. It checks the server-side device registry, assigned user, role and active branch before handling data. Business snapshots are signed on the server using the shop-scoped DataShare signing key; that key is never returned to the app. Each generation is written in immutable BBSHARE2 chunks and only becomes current after the server verifies the complete chunk set and checks the expected cloud generation version. Interrupted or conflicting generations do not replace the last accepted generation.

The iPhone downloads and HMAC-verifies the latest complete snapshot set, merges records using update/HLC versions and tombstones, and preserves locally stored PIN/password hashes. Downloaded staff records without local credentials remain locked until an authorised device pairing provisions them. Upload acknowledgement is tied to the exact local outbox rows included in the successful upload; network failures and version conflicts leave changes queued for retry. Local POS and inventory continue to work offline. The app retries cloud synchronization after connectivity returns and when it resumes in the foreground; iOS suspension means continuous Android WorkManager-style background execution is not promised.

## Live backend requirements

The iPhone enrollment and snapshot sync migrations are present in the production BeBoss Supabase migration ledger:

- `20261127202526_secure_ios_device_enrollment`
- `20261127202534_secure_ios_snapshot_sync`

The `ios-device-auth` Edge Function is deployed and active (version 3, JWT verification disabled at the gateway because the handler enforces fresh owner-session checks during enrollment and opaque device-credential authorization for enrolled devices). Its deployed `index.ts` matches the current `main` source byte-for-byte. The function includes iPhone enrollment, device credential refresh, verified snapshot sync, Android-compatible v3 `.beboss` file import/export and signed shop-scoped BBSHARE2 package import/export actions. The server uses the existing shop-scoped signing key; private signing material is never returned to the app.

Keep Supabase service-role and signing secrets in Supabase Edge Function secrets. Never put server secrets in React Native configuration or in the app bundle. Test enrollment, upload, download, revocation, branch assignment and concurrent-device conflicts against a non-production shop before rollout.

## Android parity and production acceptance

The iPhone app includes a separate Master Admin Console backed by live Supabase administrator role checks. It provides individual payment verification and payment-linked server-signed BB3 issuance, safe batch approval limited to complete webhook-verified settlements, shop licence extension/status/trial/limit controls, device activation and removal, shop staff role/status controls, unlock-code revocation, branch snapshot cleanup, audit/telemetry/cloud-activity views, global payment/release configuration, CSV and executive PDF exports, cloud-health diagnostics, paginated payment/shop/telemetry/activity lists, controlled shop registry removal, and the delegated Admin Team workflow for inviting/revoking platform administrators with least-privilege roles. Standalone BB3 issuance and direct auto-unlock remain disabled, matching the Android security policy. Manual payment proofs are never bulk-approved and still require an individual merchant-portal verification note.

The iPhone supports Android-compatible v3 `.beboss` file export/import, signed shop-scoped BBSHARE2 chunk-package import/export, same-shop identity checks, branch-scoped manager transfers, HLC/tombstone-aware cloud merges and the in-app stock-transfer lifecycle (send, receive, cancel with reason and source-stock restoration).

The actual iPhone device build, TypeScript checks, portable POS tests, CocoaPods installation and `iphoneos arm64` compile/link have passed in GitHub Actions run `46231297003`. That run uploaded an **unsigned** device-app bundle. It is a compile artifact, not a signed IPA or evidence of physical-device acceptance.

The following still require external hardware/account access or additional validation before production distribution:

- Physical iPhone testing across supported iOS versions, especially BLE ESC/POS thermal-printer models, camera/barcode performance, background/foreground recovery and real MTN MoMo/Flutterwave/Stripe payment operations.
- Test production shop-device invitations, SMS OTP, device revocation, concurrent snapshot conflicts and DataShare flows using a non-production shop before customer rollout.
- Apple Developer distribution signing. The repository has a manual signed-IPA workflow, but it cannot produce a signed IPA until the Apple Distribution certificate, provisioning profile, profile name and Team ID are configured as GitHub Actions secrets.
- This iPhone build supports BLE printers exposing compatible ESC/POS GATT services only. Bluetooth Classic and Apple MFi/ExternalAccessory printer protocols are not implemented. Verify each intended printer model before promising compatibility.

The normal physical-device CI workflow builds the `iphoneos` target with code signing disabled. A successful run proves compilation and linking only; it does not prove hardware operation or produce an installable IPA.

## Signed iPhone distribution

Run `.github/workflows/release-ios-signed.yml` manually after adding these GitHub Actions repository secrets:

- `APPLE_TEAM_ID`
- `IOS_DISTRIBUTION_CERTIFICATE_P12_BASE64` (base64-encoded Apple Distribution certificate export)
- `IOS_DISTRIBUTION_CERTIFICATE_PASSWORD`
- `IOS_PROVISIONING_PROFILE_BASE64` (base64-encoded App Store Connect distribution provisioning profile for bundle ID `rw.beboss.ios`)
- `IOS_PROVISIONING_PROFILE_NAME` (the profile's exact Xcode name)

The workflow imports signing material into a temporary CI keychain, archives and exports the app, verifies the code signature, uploads `BeBoss.ipa` as a workflow artifact, and removes temporary signing material after the run. Never commit the certificate or provisioning profile.
