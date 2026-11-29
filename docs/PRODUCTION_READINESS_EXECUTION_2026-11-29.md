# BeBoss production-readiness execution record

**Execution date:** 29 November 2026  
**Repository:** `obamamunyehirwe/beboss1`  
**Supabase project:** `ahlpvlhmpfiyeoercxol`

This record separates database work performed through the connected Supabase project from build, signing and hardware work that still needs independent evidence. It contains no credentials.

## Completed against the connected Supabase database

The following repository migrations were applied successfully:

| Supabase migration version | Migration | Purpose |
|---|---|---|
| `20261129080823` | `atomic_admin_release_audit` | Transactional audit events for Android and desktop release metadata; guarded delete RPCs |
| `20261129080922` | `atomic_shop_payment_owner_audit` | Transactional audit events for sensitive shop, staff, device, payment, refund, unlock-code, owner-membership and branch-snapshot changes |
| `20261129081240` | `atomic_admin_team_roles` | Atomic delegated/Super Admin role grants and revocations, exact permission mapping, last-Super-Admin protection and audit records |

The Supabase migration ledger reports both versions. A read-only catalog query confirmed that the corresponding release, shop, payment, device, owner-membership and snapshot triggers are installed and that the trigger/RPC functions have their expected fixed search paths.

Sensitive mutations write an audit row inside the same PostgreSQL transaction as the row mutation. If the audit insert fails, PostgreSQL rolls back the originating mutation. Ordinary sync timestamps are excluded from sensitive-change auditing. The audit payload records changed field names and limited resulting state, not unlock codes, passwords, tokens, provider secrets or DataShare payloads.

The owner-membership revocation path calls `admin_revoke_shop_owner_membership_atomic`, which checks the authenticated administrator, serializes concurrent revocations for a shop/user pair, locks the membership row and performs the membership update under the audit trigger.

The administrator-team grant/revoke RPCs are now installed in the live database. They require an authenticated Master Admin, serialize global role changes under a transaction lock, recheck caller authority after acquiring the lock, preserve the last-Super-Admin invariant, update role/profile/grant rows and write the audit event in the same transaction. Anonymous and service-role execution are revoked; the RPCs are called through the authenticated administrator session.

The source also uses transactional admin-team grant/revoke RPCs for role/profile/grant rows. Supabase Auth invitations occur outside PostgreSQL; a failed role-grant transaction can therefore leave an invitation pending, but it does not grant the administrator role unless the database RPC commits.

## Security advisor observations after the migrations

The post-migration security advisor returned:

- **12 informational RLS-without-policy findings.** These are private or server-only tables, including credential, rate-limit, payment ledger, secret and admin-grant tables. They are intentionally not made publicly readable; do not add permissive policies merely to silence this informational warning.
- **11 authenticated-callable SECURITY DEFINER warnings.** The functions include intentional admin RPCs used by the application, plus the newly installed guarded delete/revocation RPCs. Their internal role/permission checks and anonymous denial tests must remain in place. This warning is not proof of a bypass, but it is a reason to keep the permission tests and review each exposed function.
- **Leaked-password protection remains disabled.** This is an Auth dashboard setting and was not changed by the SQL migrations. Enable it in Supabase Dashboard → Authentication → Security and Protection, then rerun the security advisor.

The advisor reported no health lints. The informational unused-index findings are not removed automatically; index removal needs query-plan and workload evidence.

## Verification and limits

The database catalog checks verified migration ledger entries, trigger installation, function presence and function search paths. The repository's isolated PostgreSQL test harness runs:

- `admin_team_atomicity.sql`
- `admin_release_audit_atomicity.sql`
- `sensitive_admin_audit_atomicity.sql`
- RLS, tenant-isolation, device-credential and payment-state regression tests.

Those SQL regression files are designed for the isolated CI database and use fixtures that roll back. They should be run by the current branch's CI workflow; this record does not claim that the entire test suite has passed for this change. Do not run fixture-creation tests against customer data unless they are explicitly adapted and reviewed for the target environment.

A live read-only probe using a synthetic non-member authenticated identity returned zero rows from `shop_accounts`, `shop_users`, `shop_devices`, `shop_branches` and `shop_stock_transfers`; RLS is enabled on all five tables. The `admin_release_definer_permissions.sql` SQL regression test was also executed against the live project and completed without an error. A narrow positive/negative matrix using real master-admin, delegated-admin, support, shop-owner and staff accounts remains outstanding; a synthetic identity cannot prove valid users receive only their intended access.

## Remaining release gates

### Android

- Run the secure and transition build/test variants on a clean CI runner. Previous runs included cancelled Android jobs; a cancelled job is not a pass.
- Test supported physical devices for existing-install upgrade, first launch, SQLCipher migration with a non-empty WAL, interrupted migration, low storage, reboot/power-loss recovery, offline sales/payments, queue replay, duplicate events, multi-device merge, revoked devices and encrypted backup restore.
- The historical Android release keystore remains reachable in public Git history. Treat it as compromised until the replacement signing identity and existing-install upgrade path are validated, the old identity is retired, and the protected all-ref history cleanup is completed and verified.
- The provided keystore file is not available to this execution, so its password, alias, certificate and APK signer could not be verified here.
- Exactly one Android release approval flag must be true: first production release only when there are no previous customer production installs or legacy credential backups; migration approval only after every legacy terminal has completed the Transition credential migration; or secure-update approval for an already-secure install base. Do not set two flags true together.
- Keep the legacy DataShare verifier key server-side. The old credential pepper is for the transition build only; it must not be embedded in the Secure APK. The legacy global LAN secret is intentionally retired in favor of shop-scoped keys.

### Windows, Linux and macOS desktop

- Windows customer distribution requires the protected Authenticode PFX and successful signature verification.
- Linux production packaging requires the protected GPG signing key, passphrase, key ID and fingerprint; an unsigned testing bundle is not a customer release.
- macOS customer distribution requires the Apple Developer ID certificate, notarization credentials and successful staple/verification checks.
- Run install, upgrade, data-preservation, rollback and encrypted restore tests on clean target operating systems.

### iOS

- A signed IPA requires the Apple Team ID, Apple Distribution certificate, provisioning profile and their protected Actions secrets. An unsigned iPhone build is not an installable customer release.
- Complete physical iPhone tests for enrollment, revoked devices, offline POS, Keychain/SQLCipher upgrade, backup restore, barcode scanning, supported BLE printer models, branch transfers, background/foreground recovery and payment-provider sandbox callbacks.
- iOS background execution is opportunistic and cannot be represented as continuous background sync.

### Backup and disaster recovery

- Restore encrypted backups into a clean test installation and verify record counts, balances, stock quantities, audit history, tenant identity, schema upgrade and credential preservation.
- Test wrong-password, corrupted/truncated file, interrupted restore, low storage, stale backup, duplicate/replayed data and cross-shop rejection.
- Verify backup retention, encryption-key recovery/rotation, private storage access and a documented recovery point/recovery time objective. A successful export alone is not proof of a successful restore.

## Safe environment handling

- Never commit the ignored root `.env`, desktop `.env.local`, JKS/P12/PFX files, signing passwords, Supabase secret keys, service-role keys, HMAC secrets or the transition pepper.
- Use publishable Supabase keys and public Sentry DSNs only in client build environments. Keep `SUPABASE_SECRET_KEY`, legacy DataShare HMAC and payment/provider credentials in server-only secret stores.
- `BEBOSS_LAN_SYNC_SECRET` has intentionally been removed from Android and must not be reintroduced. `BEBOSS_UNLOCK_SIGNING_SECRET` has no consumer in the reviewed source and must not be wired into a new feature without a defined protocol and key lifecycle.
- The credentials pasted in the implementation request must be rotated before production release. Do not put replacement secrets in a chat, issue, commit or build log.

**Release decision:** the two database audit migrations are installed and catalog-verified. BeBoss is **not yet certified production-ready** until the outstanding CI, live identity matrix, secret rotation, signing, physical-device acceptance and restore/disaster-recovery evidence is recorded.
