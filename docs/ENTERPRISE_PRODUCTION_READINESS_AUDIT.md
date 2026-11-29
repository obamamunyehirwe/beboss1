# BeBoss enterprise production-readiness audit

**Audit date:** 2026-11-29  
**Reviewed main commit:** `64cd73ec95237e74b5ad95f21a6299de25423dbf`  
**Scope:** Android POS app, Tauri desktop app, web Admin Center, Supabase Edge Functions/migrations, and Android/Windows/Linux/macOS/iOS release workflows.

This is a repository-level engineering audit using source review and CI evidence. It is not an independent penetration test, a live-production security certification, a physical-device qualification, or proof that a backup can be restored.

## Executive status

**Full production readiness is not yet established.** The codebase contains substantial enterprise controls and automated coverage, but the latest verification run for the reviewed head was still in progress while this audit was prepared. The previous Android run exposed compiler failures; production signing, live role/tenant checks, real-device upgrade/recovery and restore drills remain release gates.

### Main findings

| Priority | Area | Finding | Status |
|---|---|---|---|
| P0 | Historical Android signing key | The root-level `release.keystore` remains in the reachable public Git history (path history includes commits `61627cf8` and `fd0fb8fd`) even though it is no longer tracked by the current branch. Removing the file from the working tree does not revoke the exposed private key. | Not resolved. Rotate the production signing identity/fingerprint using a validated existing-install upgrade plan, then manually execute and verify the guarded all-ref purge workflow. Request GitHub cache/PR-reference cleanup and require collaborators to re-clone. |
| P0 | Android build | The original `syncAllDataToCloud` coroutine exceeded the JVM 64 KB bytecode-method limit. It has been extracted into smaller sync stages. The first extracted revision then exposed Kotlin scope/syntax errors in dead-letter handling and sync retry. | The owner has since adjusted sync-stage state and disabled incremental KSP processing. Latest verification is running; Android is not marked green until it completes. |
| P1 | Android encrypted database upgrade | Legacy plaintext-to-SQLCipher migration deleted the source database before confirming that the encrypted replacement could be promoted, and did not explicitly checkpoint the WAL before export. | A safer checkpoint/export/atomic-promotion change is included with this audit; it requires CI and physical-device testing. |
| P1 | Android authentication throttling | Mutable failed-login counters could lose increments when simultaneous authentication attempts raced. | Rate-limiter operations are serialized and a concurrent regression test is included; automated test result pending. |
| P1 | Admin audit durability | Critical shop/payment/owner paths use fail-closed audit writes, but multiple Android/desktop release publication, current-release, visibility and deletion paths use best-effort audit writes after mutation. | Open. Move each sensitive release mutation and audit insert into a database transaction/RPC so the state change and audit event commit together. |
| P1 | Release integrity | Android signing is gated by protected credentials, an expected certificate fingerprint and one explicit secure/legacy-release approval. Desktop macOS signing/notarization is optional; Linux bundles are unsigned; the Windows CI smoke-test installer is not a signed customer release. | Open until every customer distribution channel has verified signing and provenance. |
| P1 | Tenant/RBAC assurance | Server-side JWT validation, admin permission RPCs and tenant-isolation tests exist. | Automated checks have passed in recent runs; live-project testing with real role identities is still required. |
| P1 | Recovery/operations | Encrypted local data, outbox/dead-letter recovery and backup features exist in source. | Real-device power-loss/low-storage tests and a production-like backup/restore drill have not been evidenced by this audit. |

## CI evidence

At the reviewed head `64cd73e`, the current `Verify BeBoss` run (`46230236425`) and iPhone app build run (`46230236426`) were still in progress. At that checkpoint:

- The web Admin Center lint, tests, production build and Cloudflare worker-bundle validation had completed successfully.
- Supabase tenant-isolation database tests had completed successfully.
- GitHub Actions workflow lint had completed successfully.
- Android verification and the desktop release smoke-test job were still running.
- The React Native iPhone physical-device build was still running.

The preceding run on `7fe083c` failed. Its Android logs reported unresolved references in `CloudSyncManager.kt` around dead-letter methods and sync retry, plus syntax errors at the companion-object/class close. The separate iPhone shared-Kotlin workflow also failed in its additional Android compile step with a KSP JSON-decoding error on empty input. The owner has since disabled incremental KSP state and corrected further sync-stage state handling; only the current run can determine whether these regressions are resolved.

The database migration and authentication hardening in this audit are not marked passed until the new verification run completes.

## Android audit

Existing controls observed:

- SQLCipher-backed Room storage and versioned database migrations.
- Android Keystore-backed protected credentials and per-device transfer-approval signatures.
- Device enrollment and shop-scoped synchronization keys.
- Payload validation, sync outbox, retry/backoff and dead-letter handling.
- Shop/branch stock-transfer workflows with server-verifiable approval evidence.
- TLS pinning and build-time rejection of service-role/secret API keys in the client.
- Separate transition and secure build flavors for controlled legacy credential migration.

Required completion before customer release:

1. Require secure and transition Android variants to compile and test on a clean runner; resolve every compiler/KSP error.
2. Test SQLCipher upgrades on physical supported devices with representative legacy databases and non-empty WAL files, interrupted upgrades, low storage and recovery conditions.
3. Verify the release keystore certificate SHA-256 against the owner-controlled fingerprint. Never distribute a debug-signed APK.
4. Treat the previously exposed root-level `release.keystore` as compromised until a replacement signing identity has been registered and the old key has been retired. The repository contains a manual all-branch/all-tag history-rewrite workflow, but it has **not** been run in this pass. Do not run it until the replacement fingerprint is set in protected secrets and the update path for existing installations is approved and tested. After rewriting, verify that the old blob is unreachable from every branch/tag and request GitHub cache/PR-reference cleanup.
4. Confirm the exact migration approval path and inventory all installed legacy devices before removing compatibility support. An update cannot be assumed to have migrated an installation that never opened the transitional build.
5. Exercise offline sales, cash/debt/customer payments, sync replay, duplicate event handling, multi-device merge, revoked devices, time drift, transfer approval and encrypted backup restoration.
6. Confirm production Supabase URL/publishable key, real TLS SPKI pins and Sentry DSN. Never ship service-role credentials in the APK.

## Desktop audit

Existing controls observed:

- Tauri host-side secure storage and OS keyring integration, with platform-specific key protection.
- Encrypted local database and recovery-oriented installer safeguards.
- Tenant-aware owner authentication, synchronization and signed shop DataShare protocol.
- Regression coverage for snapshot conflict merge, offline queue/recovery and stock transfers.
- CI checks TypeScript, Rust, installer configuration and Windows NSIS install/upgrade/uninstall data-preservation.

Required completion before customer release:

1. Windows customer installers must be signed with the organization's trusted code-signing certificate and verified after packaging. The CI NSIS installer is a smoke-test artifact, not proof of signed release distribution.
2. The desktop packaging workflow now has a separate `production` mode: Linux AppImage/DEB checksum manifests are signed with the configured GPG key and fingerprint is verified; unsigned packages remain explicitly labeled for internal `testing` runs. Production mode fails closed until the protected Linux signing secrets are configured.
3. The same workflow now fails production mode unless macOS Developer ID signing and notarization are configured; its existing notarization/stapling checks must pass. Testing mode uses and verifies an ad-hoc code signature rather than asking Tauri to sign with an empty identity; these images are not trusted Developer ID releases.
4. Validate upgrade, rollback, uninstall-with-data-preservation, keyring recovery, encrypted database restore, sleep/resume and network interruption on supported Windows, Linux distributions, Apple Silicon and Intel Macs.
5. Verify desktop update manifests, signatures and rollback protection against the actual production release server.

## Web Admin Center and Supabase audit

Existing controls observed:

- Server middleware verifies Supabase JWT claims, not merely the presence of an authorization header.
- Admin functions perform server-side master-admin/staff/permission RPC checks.
- Dedicated RBAC and owner-portal tenant-scope checks run in CI.
- Service-role database access is isolated to server/Edge Function code in the reviewed paths.
- RLS and tenant-isolation database tests are part of the verification workflow.
- Payment/refund flows use provider identity checks and idempotent refund reservation/finalization.
- Branch/stock-transfer audit transitions and device-credential primitives have automated tests.

Required completion before production sign-off:

1. Atomic release metadata auditing is implemented in migration `20261129080000_atomic_admin_release_audit.sql`: row-level triggers add audit entries in the same PostgreSQL transaction as Android/desktop release inserts, material updates, set-current changes, visibility updates and deletions. Master-admin-only delete RPCs write the audit record before returning the private storage path. A SQL regression test covers insert/update/delete events and ignores download-counter-only updates. The migration still must be applied to the production Supabase project and verified there.
2. Add audit repair/reconciliation for release rows whose storage file exists without metadata, or whose metadata exists without the file.
3. Run the full RBAC matrix against the live production-equivalent Supabase project using master admin, delegated admin, support, shop owner, staff, ordinary authenticated and anonymous identities. Verify allowed and denied reads and writes.
4. Verify every production migration is applied in order and run tenant-isolation tests against the intended release schema before rollout.
5. Exercise rate limiting, account lockout/recovery, admin role grant/revoke, device revoke, shop suspend/delete, payments/refunds and audit-storage failure.
6. Convert remaining shop/payment/owner actions that currently perform a database write followed by a separate `auditCritical`/`audit` insert into transactional database RPCs or triggers. The interim error now states that the change may already be committed and instructs the operator to refresh before retrying; this reduces duplicate actions but is not a substitute for atomic transactions.
7. Verify backups, retention, restore, storage policies, realtime authorization, Edge Function secrets, monitoring and alert delivery in the deployed environment.

## iOS scope and limitations

The iPhone project has its own release sign-off and physical-device workflow. The shared Kotlin arm64 test compilation and framework link completed on the earlier workflow, but the combined job then failed at its extra Android validation step. The current React Native iPhone build run was still in progress at audit time. The app documentation now explicitly narrows printer support to BLE devices exposing compatible ESC/POS GATT services; Bluetooth Classic and MFi/ExternalAccessory protocols are not implemented. Physical-device testing, Apple distribution signing and background-sync recovery remain external release gates.

## Release qualification checklist

- [ ] Latest `Verify BeBoss` passes all Android secure/transition compile and test tasks.
- [ ] The iPhone-device and React Native iOS build workflows pass independently.
- [ ] SQLCipher upgrade is tested on physical devices with interrupted and WAL-backed legacy databases.
- [ ] Android signing key has been rotated after the historical public exposure; all branches/tags are rewritten and the old blob is verified unreachable; GitHub caches/PR references are addressed; the new production certificate fingerprint and APK checksum are verified.
- [ ] Windows release installer signature is verified.
- [ ] macOS release is signed, notarized and stapled; Linux package signing/verification is defined.
- [ ] Web deployment and Supabase migration status are verified for the intended production environment.
- [ ] Live RBAC/tenant-isolation, offline sync, branch transfer and cross-platform conflict tests pass.
- [ ] Encrypted backup restoration and disaster-recovery drill succeed.
- [ ] Admin release mutations and their audit events commit atomically.
- [ ] Crash reporting, audit retention, alert delivery and incident ownership are tested.

## Conclusion

The reviewed repository is materially more mature than a basic POS application and already contains meaningful security, synchronization, audit and release safeguards. The remaining work is not cosmetic: Android compilation must be green; sensitive release auditing must be atomic; production binaries need verified signing; and real-device, live-environment and data-restore evidence must be produced. Do not claim full enterprise production readiness until every P0/P1 blocker and release checklist item has been completed and evidenced.
