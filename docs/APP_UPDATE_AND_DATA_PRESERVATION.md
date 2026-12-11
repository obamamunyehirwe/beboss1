# BeBoss application updates and data preservation

This document defines the supported update contract for Android, iPhone and BeBoss Desktop. It is intentionally an **in-place update** policy: customers must not be told to uninstall BeBoss, clear application storage, or recreate a shop to receive a release.

## Customer experience

- Each installed app checks for a newer public release at startup and when it returns to the foreground or reconnects to the internet. Android, iOS and desktop also recheck every five minutes while the app is active. A failed or offline update check never blocks checkout, existing records or synchronization.
- When a newer version is published, a compact banner appears at the top of the app. It identifies the version and provides an explicit update action plus **Later** / dismiss. Dismissing a banner never discards business data and does not install anything.
- A manual **Updates** action remains available. A failed check is non-blocking: checkout, offline work and synchronization continue.
- The app never applies a native binary update silently while a sale is in progress. Platform installers / stores perform the operating-system-approved installation after the user chooses to proceed.

## Platform distribution

### Android

1. Admin publishes the APK as the current public record in **Admin → App Releases → Mobile releases**.
2. Android compares the published version code with the installed package and validates the metadata, downloaded size, SHA-256, package identity, internal version and pinned release certificate before showing the OS package installer.
3. The update must use the existing application ID and the same release-signing identity as the installed app (or a correctly configured Android signing-key upgrade lineage). The version code must increase.
4. Android displays its own final confirmation. Install the APK over the existing BeBoss app. **Do not uninstall the existing app and do not clear its storage.**

**Physical-device in-place upgrade test (Windows + Android SDK):** connect the phone with USB debugging enabled and accept its authorization prompt. Install the baseline APK on the test phone once, then run the acceptance script with both APKs:

```powershell
powershell -ExecutionPolicy Bypass -File .\\scripts\\test-android-existing-install-upgrade.ps1 `
  -BaselineApk .\\BeBoss-baseline.apk `
  -UpdateApk .\\BeBoss-update.apk
```

The script refuses to run when the package ID, increasing version code, signing-certificate digest or currently installed baseline version do not match. It uses `adb install -r`, never `adb uninstall` or `pm clear`, verifies the installed version and launches the app. Afterwards, a tester must sign into the same shop and verify products, sales, customers, staff access, Keychain/Keystore credentials, receipts and pending offline sync; the script does not claim that those business flows have been physically verified.


### iPhone / iOS

1. Publish the signed iOS build through the Apple App Store / App Store Connect release process using the existing bundle identifier `rw.beboss.ios` and the established Apple developer team.
2. The app searches Apple's public Rwanda App Store catalogue and filters results by this exact bundle ID. When Apple exposes a newer public version, BeBoss shows the update banner and opens the official App Store listing.
3. The user confirms the update in iOS. The binary is not side-loaded or replaced by BeBoss itself. TestFlight-only releases and unpublished App Store Connect builds do not appear in Apple's public lookup response.
4. Keep the bundle ID and signing team consistent for upgrades. Do not remove the app from the iPhone. App Store updates preserve the app container and Keychain items associated with the app.

**Release owner action:** keep `IOS_INSTALLED_VERSION` in `ios-app/App.tsx` aligned with Xcode `MARKETING_VERSION` whenever preparing a new iOS binary. The current repository marketing version is 1.0.

### Windows, macOS and Linux desktop

1. Admin publishes a platform-specific release in **Admin → App Releases → Desktop releases**. The client polls the public release endpoint and presents **Update now** and **Later**; it never installs a release without the user's action.
2. The native updater command revalidates the official HTTPS download URL, platform extension, version, expected size and SHA-256 metadata before touching the installed application.
3. **Windows:** BeBoss downloads the NSIS installer, requires a valid Windows Authenticode signature, independently checks the exact byte count and SHA-256, then starts the current-user installer. NSIS upgrades the existing installation; do not uninstall first.
4. **macOS:** BeBoss downloads the DMG, verifies its exact size and SHA-256, asks Gatekeeper to assess it, then opens the verified disk image. Quit BeBoss, drag the updated app over the existing app in Applications and choose **Replace**. Do not uninstall or delete the existing app data.
5. **Linux AppImage:** BeBoss verifies the downloaded AppImage's size and SHA-256, stages it beside the currently running AppImage, and starts a helper that waits for BeBoss to exit, atomically replaces that same AppImage file and relaunches it. If the desktop installation is not running from an AppImage, the verified download is retained and the user is told to replace the existing package manually; the running installation is not modified.
6. All three native flows preserve the user's application-data directories, SQLCipher database, operating-system credential vault and pending sync queue. A failed download, size/hash check or platform trust check stops before replacement. The app does not force-close during an active sale; the Linux AppImage replacement completes after the user closes the app. A Debian/RPM installation is not overwritten with an AppImage: it is left unchanged and must be updated through its Linux package manager.

The desktop update command is now a **verified native package update flow**, not the Tauri updater plugin. Windows Authenticode and macOS Gatekeeper provide platform publisher trust in addition to the HTTPS release metadata and byte-level hash checks. Linux AppImage updates currently rely on the official HTTPS release metadata and SHA-256 integrity check; they do not have a separate detached GPG signature check in the running client.

## Release pipeline credentials and publication gates

The production workflows deliberately stop when required signing material is missing. Keep the following values in GitHub Actions repository/environment secrets; never put private keys, passwords or certificates in source control.

### Android production APK

The `build-android-production.yml` workflow requires:

- `ANDROID_RELEASE_KEYSTORE_BASE64`
- `ANDROID_RELEASE_STORE_PASSWORD`
- `ANDROID_RELEASE_KEY_PASSWORD`
- `ANDROID_RELEASE_KEY_ALIAS`
- `ANDROID_RELEASE_CERT_SHA256`
- `SUPABASE_URL` and the public Supabase key used by the Android production build
- The production telemetry DSN secret used by the workflow

The workflow verifies the release signing identity and uploads a signed APK artifact. An authorized release manager must then publish that APK through **Admin → App Releases → Mobile releases** so installed Android clients can discover it. The signing certificate must remain compatible with the installed app.

### iOS App Store Connect

The `release-ios-signed.yml` workflow validates the distribution certificate and provisioning profile for bundle ID `rw.beboss.ios`, builds the physical-device archive and exports a signed IPA.

To also upload that IPA to App Store Connect, configure these protected secrets:

- `APP_STORE_CONNECT_API_KEY_ID`
- `APP_STORE_CONNECT_ISSUER_ID`
- `APP_STORE_CONNECT_API_PRIVATE_KEY_BASE64` — base64-encoded contents of the downloaded Team API `.p8` private key

Then manually dispatch **Sign and export BeBoss iPhone IPA** and set `upload_to_app_store_connect=true`. The uploader removes the temporary private-key file during cleanup. Upload means Apple receives the signed build for processing; it does not submit the build for App Review, approve it, or release it publicly. Complete the App Store Connect build processing, compliance, TestFlight/App Review and release steps in Apple's portal. The admin iOS version/build/store URL/release notes must match the version Apple actually makes available.

### Windows production desktop installer

The Windows job in `build-desktop-multiplatform.yml` builds the NSIS installer, signs it with Authenticode in production mode, verifies the signing certificate thumbprint and runs a same-install upgrade preservation test.

Production mode requires:

- `WINDOWS_RELEASE_CERTIFICATE_PFX_BASE64`
- `WINDOWS_RELEASE_CERTIFICATE_PASSWORD`
- `WINDOWS_RELEASE_CERTIFICATE_SHA1`

### macOS and Linux production desktop installers

macOS Developer ID signing/notarization requires `APPLE_CERTIFICATE_BASE64`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`.

Linux release-manifest signatures require `LINUX_RELEASE_GPG_PRIVATE_KEY_BASE64`, `LINUX_RELEASE_GPG_PRIVATE_KEY_PASSPHRASE`, `LINUX_RELEASE_GPG_KEY_ID` and `LINUX_RELEASE_GPG_KEY_FINGERPRINT`.

The Windows, macOS and Linux workflow uploads platform artifacts to GitHub Actions. Publishing the verified artifact to **Admin → App Releases → Desktop releases** is a separate release-manager action.

## Native Tauri updater is a separate release channel

The current desktop in-app action remains a user-approved download and installer replacement. Do not mark it as a native automatic updater. Before enabling the Tauri updater, an authorized release owner must generate and escrow a dedicated Tauri updater keypair, put the public key in the desktop Tauri configuration, store the private key and its passphrase only in protected CI secrets, register the updater plugin and permission, and publish the platform-specific signed updater bundles plus their signatures through a public HTTPS updater endpoint. The updater private key must never be committed to GitHub or stored in Supabase.

Key generation uses the Tauri CLI, for example:

```sh
cd desktop
npx tauri signer generate -w "$HOME/.tauri/beboss-updater.key"
```

The public key may be embedded in the application; the private key must be backed up securely and supplied only to the signing workflow. Existing desktop installations must receive a compatible client release containing the public key before any signed native update can be installed. Until this bootstrap release and platform artifact publishing are verified, retain the installer-based update path.

## Data-preservation invariants

- Preserve each platform's application identifier, signing identity, app data directory and secure credential namespace.
- Never delete the BeBoss app-data directory, SQLCipher database, operating-system credential-vault entries, encrypted recovery archives, or pending sync/outbox records as part of an update or installer hook.
- Do not use uninstall/reinstall instructions for ordinary releases. Never clear application storage as an update troubleshooting step.
- Before a schema migration, create and verify an encrypted recovery backup. Prefer additive migrations, preserve existing record IDs and sync/tombstone metadata, and keep the new app able to read data written by the previous supported version.
- Never acknowledge a pending offline write as synchronized until the server confirms the exact write or snapshot generation.
- Validate a release artifact before making it current. A failed download, checksum, signing or identity check must stop installation and leave the installed application untouched.
- Do not rotate Android signing material casually. Any signing-key migration must use and test Android's supported signing lineage and compatibility path before publishing.

## Release acceptance checklist

- [ ] Build each target using the production bundle/application identifier and production signing credentials.
- [ ] Verify monotonically increasing Android versionCode / iOS marketing version / desktop semantic version.
- [ ] Confirm the release is public and current in its platform's distribution channel.
- [ ] Test upgrade over an installed previous release without uninstalling.
- [ ] Verify local database integrity, shop identity, staff roles, Keychain / Keystore / credential-vault access, pending sync outbox and offline checkout after restart.
- [ ] Test interruption during download and installation; an incomplete artifact must not replace the current app.
- [ ] Test cloud reconnect and snapshot reconciliation after update.
- [ ] Exercise an encrypted backup restore on a separate test device before declaring the release production-ready.
- [ ] Verify the banner can be dismissed and that manual update checking can rediscover the same release.
- [ ] Test physical Android devices, iPhones, Windows, macOS and supported Linux distributions; CI compilation alone is not device acceptance.
