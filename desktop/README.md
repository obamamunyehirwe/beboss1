# BeBoss Desktop

BeBoss Desktop is the native Windows/macOS/Linux retail client built with **Tauri 2**. It installs as a real desktop application with an operating-system window, native printing, secure credential storage and file export. The installed computer runs the frontend and device integrations; **Supabase PostgreSQL is the authoritative business database** shared by the shop's mobile and desktop devices.

## Shop-owner sign-in

Desktop sign-in uses exactly three credentials: the registered shop-owner username, the registered Rwanda mobile number, and the owner's password. The desktop sends the phone and password to Supabase Auth over HTTPS; after password authentication, the BeBoss server independently verifies that the supplied username and phone identify the same active shop account and owner membership. A new desktop installation must also present a recent password-authenticated session before it can be enrolled.

There is no SMS OTP form or OTP request in the desktop sign-in flow. This does not disable separate phone-verification workflows used by Android device invitations or account recovery.

**Existing Android-only accounts need a supported credential-provisioning path before desktop password sign-in.** Android PIN/password hashes remain in the encrypted local database and are deliberately not synchronized to Supabase. BeBoss cannot retrieve the original Android password from the database, and desktop does not bypass authentication or copy a local hash into Supabase Auth. An account without a confirmed Supabase phone identity and a password already associated with that identity cannot sign in on desktop until BeBoss implements and verifies an owner-authorized provisioning/migration path. Creating an Auth identity from username and phone alone or copying the device-local hash would be unsafe. Never share passwords, OTPs, signing keys or service-role secrets with support.

## Local desktop builds and manual release uploads

Desktop installers are built locally on the operating system they target. The Admin → App Releases → Desktop releases workspace does not dispatch GitHub Actions, fetch source files from GitHub, or download installer binaries from GitHub Releases. The administrator selects the locally built installer and the matching local `desktop/package.json`; the version is read from that manifest before the upload can proceed.

Run the checks from this directory before packaging:

```powershell
npm ci
npm run check:versions
npm run check:types
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```

| Platform | Build command | Output directory |
| --- | --- | --- |
| Windows | `npm run release:win:local` | `src-tauri/target/release/bundle/nsis` |
| macOS | `npm run dist:mac` | `src-tauri/target/release/bundle/dmg` |
| Linux | `npm run dist:linux` | `src-tauri/target/release/bundle/appimage` and `src-tauri/target/release/bundle/deb` |

These are native builds, not cross-compilation commands. Run each command on its target operating system. On Windows, the macOS and Linux commands now stop immediately with a clear platform message instead of passing unsupported bundle types to the Windows Tauri CLI. To build the other platforms from a Windows workstation, run the **Build BeBoss Desktop for Windows, Linux and macOS** GitHub Actions workflow in testing mode.

Build on the target operating system. Complete the required Windows Authenticode signing, macOS signing/notarization and Linux runtime checks before distribution. Then upload the finished artifact manually in the Admin release workspace. SHA-256 is calculated in the browser and retained with the private release metadata.
## Local recovery, credentials and uninstall

The local SQLCipher database is a protected recovery/cache store, not the primary shop database. It keeps the encrypted last-known view, pending cloud-write queue, minimal desktop preferences and secure values needed for continuity and retry. It does not replace Supabase PostgreSQL as the authoritative source of business records.

The SQLCipher key seed is held in the operating-system credential vault. Uninstalling BeBoss removes the installed binaries and shortcuts but deliberately preserves the per-user application-data directory so that pending recovery data, protected credentials and local backups are not silently discarded. Before moving to another Windows profile or reinstalling Windows, reconnect to the cloud, confirm all pending writes are accepted, and export a portable encrypted backup.

## Verification

From the `desktop` directory:

```powershell
npm run check:versions
npm run check:types
npm run build
cargo test --locked --manifest-path src-tauri/Cargo.toml
npm run release:win:local
```

GitHub Actions may run source validation and native tests as CI checks, but it is not the desktop release publisher. Customer installers are built on the target computer and uploaded manually through the Admin release workspace. For Windows distribution, use the local `release:win:local` script with a valid, trusted Authenticode certificate; macOS signing/notarization and Linux runtime validation must be completed on their corresponding platforms.


## Windows NSIS upgrades and encrypted shop data

The Windows setup package performs an in-place application upgrade: it replaces the installed BeBoss program files, refreshes its shortcuts and handles the WebView2 bootstrapper. It does **not** replace or delete the user's SQLCipher database, operating-system credentials, DPAPI-protected key backup, pending sync queue or recovery archives. The native app validates an available key and performs database recovery after launch. When the original key cannot be recovered, the existing encrypted files are retained for manual recovery; an installer cannot decrypt a database after its only key has been permanently lost.

The Windows release command runs version-coherence, installer-policy, TypeScript, regression and Rust tests before building the NSIS package. The Windows CI smoke test installs, upgrades, launches and uninstalls the package while verifying that recovery data survives both upgrade and uninstall.
