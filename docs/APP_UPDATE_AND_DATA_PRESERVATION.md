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

### iPhone / iOS

1. Publish the signed iOS build through the Apple App Store / App Store Connect release process using the existing bundle identifier `rw.beboss.ios` and the established Apple developer team.
2. The app searches Apple's public Rwanda App Store catalogue and filters results by this exact bundle ID. When Apple exposes a newer public version, BeBoss shows the update banner and opens the official App Store listing.
3. The user confirms the update in iOS. The binary is not side-loaded or replaced by BeBoss itself. TestFlight-only releases and unpublished App Store Connect builds do not appear in Apple's public lookup response.
4. Keep the bundle ID and signing team consistent for upgrades. Do not remove the app from the iPhone. App Store updates preserve the app container and Keychain items associated with the app.

**Release owner action:** keep `IOS_INSTALLED_VERSION` in `ios-app/App.tsx` aligned with Xcode `MARKETING_VERSION` whenever preparing a new iOS binary. The current repository marketing version is 1.0.

### Windows, macOS and Linux desktop

1. Admin publishes a signed platform installer in **Admin → App Releases → Desktop releases**.
2. BeBoss checks the server-side public release endpoint and validates the platform, newer semantic version, installer filename, size metadata, SHA-256 format and trusted same-origin HTTPS download URL. The current desktop client does not independently re-hash the downloaded installer bytes, so do not describe the download as client-side checksum-verified.
3. The app opens the BeBoss installer download from the trusted release endpoint. The user runs the installer over the existing installation. Windows uses the current-user NSIS in-place upgrade; macOS uses the signed/notarized app bundle; Linux replaces the distributed AppImage.
4. The present desktop flow is a **user-approved installer update**, not a silent Tauri binary updater. Do not describe it as an automatic background install. Tauri's native updater must remain disabled until a separate updater keypair, signed updater artifacts and release endpoint are provisioned.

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
