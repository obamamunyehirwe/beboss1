# BeBoss Desktop sync and data integrity audit — 29 November 2026

## Scope

Review of the desktop Tauri/Rust host, SQLCipher storage, offline outbox, cloud snapshot flow, HLC/tombstone merge rules, LAN peer sharing, portable backup and signed DataShare import path. This is a source and connected-schema review; it is not a physical-device acceptance certificate or an independent penetration test.

## Existing architecture verified in source

- Local business snapshots and retry transactions are stored in SQLCipher-backed SQLite. The database key is held in the operating-system credential vault; Windows uses an additional DPAPI-protected recovery copy.
- Outbox rows are scoped by shop identity. Legacy rows without a trustworthy tenant are retained with an empty tenant id and are not automatically uploaded to a different shop.
- Desktop writes are durably queued before cloud upload. Rows are acknowledged only after server acceptance; conflicts are reconciled against the latest snapshot using the shared version/HLC/tombstone merge logic.
- Cloud snapshots use the `beboss-desktop` Edge Function and the `branch_sync_snapshots` snapshot-generation schema.
- LAN sharing uses a per-shop server-issued credential, OS-protected storage, HMAC-authenticated AES-GCM payloads, replay-bound requests, private-LAN address checks and bounded payload decompression.
- Portable backups use passphrase-derived AES-GCM encryption. Signed branch DataShare packages are verified by the cloud service and merged only after user review.

## Fixes in this change

1. **Sync Hub queue truthfulness:** outbox count, pending rows and unassigned-queue count must all be read successfully before the UI can claim the local queue is empty or synchronized. Native database read errors now produce an unverified state, not a fake zero.
2. **DataShare replay-history fail-closed behavior:** import stays disabled unless the protected replay history has been read and parsed successfully. A retry action is available if the protected store is temporarily unavailable.
3. **Versioned local schema migration:** the SQLCipher database now uses SQLite `PRAGMA user_version` as a migration cursor. Migration 1 transactionally adds/validates tenant-scoped outbox metadata and its ready index. Existing unassigned rows are preserved and quarantined. A binary that does not understand a newer schema refuses to mutate it.
4. **Regression coverage:** legacy outbox data preservation, migration version recording, idempotent migration reruns and forward-schema refusal are covered by native tests.

## Connected cloud database review

The connected Supabase project `beboss` reports PostgreSQL 17 and an applied migration history through `20261129105902` (`owner_otp_private_shop_lookup`) at the time of this audit. The current desktop source changes do not require a new cloud DDL migration; the local SQLCipher schema and Supabase schema are distinct migration domains. Do not reset production or blindly reapply historical migrations.

The live advisor snapshot reported leaked-password protection disabled and policy warnings about anonymous-access roles. Those need review in the actual Auth and RLS configuration; broad policy replacement without validating intended anonymous flows and tenant predicates would risk locking out legitimate operations. The health advisor returned no lints in the captured check. Unused-index notices are informational and should be evaluated against production query telemetry before removing indexes.

### Confirmed cloud tenant-authentication blocker

A read-only query of the live project found 2 shop accounts, with **2 still accepting the legacy `X-Shop-Sync-Key` header and 0 with legacy sync retired**. An aggregate device-inventory query found **1 active registered device across those shops and 0 active devices with a valid, current per-device credential**; its identifier is neither `IOS:` nor `DESKTOP:`. The deployed tenant resolver validates random per-device token digests when device-auth headers are present and fails closed on invalid device credentials; otherwise, it still accepts the legacy key for shops whose `legacy_sync_disabled` flag remains false. Repository security audits document that this legacy key is derived from public-ish owner identifiers (normalized username plus phone suffix), so it must not be treated as an enterprise-grade secret.

The desktop source uses the confirmed-owner `beboss-desktop` Edge Function flow and registers a `DESKTOP:<installation UUID>` row in `shop_devices`; its normal cloud snapshot API calls are owner-JWT/OTP protected rather than raw direct tenant-header writes. However, the reviewed desktop client has no `device_enroll`/rotating device-credential lifecycle or protected access/refresh-token storage call. The existing retirement RPC counts all active `shop_devices` entries and requires a valid credential for every active entry, so desktop terminals must be explicitly covered in the migration plan before a shop-wide legacy cutover can pass.

**Do not disable the live legacy flag as a quick fix.** That could break Android or other active terminals that have not been securely enrolled, and a cutover is one-way. Required release work is to implement or formally exclude desktop credential enrollment, inventory every active terminal, issue and test per-device credentials, prove rotation/revocation and offline-outbox preservation, then perform owner-approved per-shop retirement and forged-header/cross-shop tests in staging before production.

The current connected database also reports Supabase Auth leaked-password protection as disabled. Enable it through the project Auth security configuration after a compatibility check and verify owner sign-in/OTP flows; the setting was not changed during this source audit.

## Acceptance still required before a production-readiness claim

- Run the desktop CI matrix including TypeScript tests/build, Rust SQLCipher tests and Windows installer smoke tests on the exact PR head.
- Exercise upgrade migrations from real supported prior desktop releases with existing encrypted data and pending outbox records; include interrupted upgrade and rollback scenarios.
- Run two or more real Android/desktop devices through offline writes, simultaneous edits, tombstone deletion, reconnect, duplicate delivery, partial chunk/network failure and process termination.
- Verify full encrypted backup restore on a separate clean installation, including the correct recovery key and a restore of pending offline transactions.
- Verify LAN pairing, discovery, HMAC rejection, replay rejection, invalid/private IP handling and 5 MB decompression boundary on physical devices and supported firewalls/hotspots.
- Validate production Supabase RLS/tenant isolation and role permissions with actual owner, staff, admin, anonymous and revoked identities. Enable leaked-password protection in Supabase Auth after owner/admin review and rerun security advisors.
- Complete owner-controlled Windows/macOS/Linux code signing, release provenance, monitoring/alert delivery, disaster-recovery drills and an independent security review.

Source tests and CI can establish deterministic code behavior, but cannot substitute for these production infrastructure, credential, hardware and operational checks.
