# Android signing-key rotation and public Git history purge

**Status at 28 November 2026: tooling prepared; owner-controlled signing rotation and history rewrite are not yet executed.**

The former root `release.keystore` was committed in two public commits on 25 November 2026. Removing it from the current branch does not revoke the certificate or remove old Git objects. Treat the old private key as compromised.

## Required order

1. **Establish the installed-app update path first.** Confirm whether Play App Signing is active and whether a customer has a production APK signed by the historical certificate. Check the app-signing certificate and upload certificate separately.
2. **Generate a fresh replacement key on the release owner's machine.** Run `scripts/rotate-android-upload-key.ps1`. Keep the PKCS#12 and passwords outside the repository and in secure backups. At keytool's private-key password prompt, press Enter to reuse the PKCS#12 store password; the publisher helper checks this. Never reuse the exposed key.
3. **Register the correct certificate.** For Play distribution with Play App Signing, submit the new public PEM through Play Console's upload-key reset process. Resetting the upload key does not change the Google-managed app-signing certificate used on customer devices. For direct APK distribution, only use the new signer as the first production signer if no customer install needs an upgrade from the old signer; otherwise create and physically test an Android proof-of-rotation lineage for supported API levels. API 24–27 do not support signer rotation and require a separately approved migration/retirement plan. Do not erase customer data or silently change the package ID.
4. **Publish protected CI secrets locally.** From a trusted PowerShell 7 terminal, run:

   `./scripts/publish-android-signing-secrets.ps1`

   It reads the local PKCS#12 and public PEM, prompts for passwords without echoing them, verifies the PEM matches the PKCS#12 certificate, computes the public certificate SHA-256 fingerprint, and streams the five values to GitHub CLI standard input. It sets `ANDROID_RELEASE_KEYSTORE_BASE64`, `ANDROID_RELEASE_STORE_PASSWORD`, `ANDROID_RELEASE_KEY_PASSWORD`, `ANDROID_RELEASE_KEY_ALIAS`, and `ANDROID_RELEASE_CERT_SHA256`. The GitHub CLI must already be authenticated with permission to update repository Actions secrets.
5. **Run and verify the protected Android production workflow.** Open Actions → **Build signed BeBoss Android production APK** → Run workflow. Confirm the signer fingerprint, package ID/version, migration approval gate, signature scheme/lineage (if used), and checksum. Test upgrades on representative physical devices/emulators and supported API ranges. Do not publish until the correct signer is accepted by the distribution channel and current installs.
6. **Only after steps 1–5, rewrite all Git refs.** Open Actions → **Purge exposed Android signing key from all Git history** and select `ROTATED_AND_READY_FOR_ALL_REF_REWRITE` only when rotation is actually active and customer upgrades have passed. The workflow fetches every branch and tag, records old keystore blob IDs, strips the path and those blob contents from every fetched ref, verifies the blobs are unreachable, checks remote refs did not change during the rewrite, then atomically force-pushes all branch/tag refs. If branch protection or rulesets reject the push, resolve those policies through repository administration; a failed workflow is not a successful purge.
7. **Finish GitHub cleanup after the ref rewrite.** Ask GitHub Support to remove cached views and pull-request references where possible, notify collaborators to delete/re-clone old checkouts, and review forks and other external clones. A branch/tag rewrite cannot retract already-downloaded copies or every GitHub cache.

## Safety boundary

- Never commit the new keystore, private key, passwords, base64 encoding, or signing lineage. Do not paste them into a chat, issue, commit or workflow log.
- The repository tools used here cannot read or write protected GitHub Actions secret values and cannot access Google Play Console. The local publisher script is the owner-controlled bridge for protected GitHub secrets.
- The history workflow runs only after explicit manual confirmation. It does not rotate the key, register a Play upload certificate, create a lineage, perform device upgrade tests, purge GitHub internal caches, or modify forks and collaborators' clones.
- Android DataShare/credential compatibility migrations remain separate release gates. Changing the signing certificate does not approve those migrations.

## Verifiable postconditions

After the history workflow succeeds, `release.keystore` must be absent from every advertised branch and tag, and the old blob IDs captured before rewriting must be unreachable from every rewritten ref. Confirm the Actions log shows the atomic all-ref push completed. GitHub Support cleanup and collaborator re-clones remain required external work.