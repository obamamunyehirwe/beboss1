# BeBoss production provider configuration

Keep Edge Function credentials in Supabase Edge Function secrets. Configure phone OTP vendor credentials only in the protected Supabase Auth Phone provider settings. Never commit populated secrets or expose them through VITE_ variables, Android BuildConfig, or desktop renderer code.

## Owner phone OTP through Supabase Auth

BeBoss uses Supabase Auth for OTP generation, rate limiting and verification. The desktop owner sign-in and Android "Join Existing Shop" flow both call Supabase Auth `signInWithOtp({ phone })` and verify with `verifyOtp({ phone, token, type: "sms" })`. The application does not generate local SMS codes and does not send SMS through a BeBoss-owned vendor adapter.

Supabase Auth requires a supported SMS gateway for phone OTP delivery. In the Supabase Dashboard for project `ahlpvlhmpfiyeoercxol`:

1. Open **Authentication → Providers → Phone** and enable phone authentication.
2. Choose a supported SMS provider in the Supabase Phone provider settings (for example, Twilio, MessageBird, Vonage or TextLocal) and enter credentials issued by that provider. Supabase Auth owns OTP generation and verification; the configured gateway transports the SMS.
3. Set the sender/origin and message template as required by the provider and your Rwanda route. Keep the provider credentials in Supabase Auth's protected configuration, never in the desktop renderer, Android app, GitHub source, or `VITE_*` variables.
4. Open **Authentication → Hooks** and disable/delete the legacy **Send SMS** HTTP hook that targets `/functions/v1/send-auth-sms`. That endpoint has been retired and intentionally returns HTTP 410; it must not remain enabled.
5. Test an OTP on an authorized shop-owner number after saving the provider. Check Supabase Auth logs and the SMS gateway delivery report to confirm both Auth acceptance and final handset delivery.

The app's `request-desktop-owner-otp` Edge Function validates the registered shop username/phone pair, enforces the per-phone request limit and asks Supabase Auth to send the OTP. The client then verifies the code with Supabase Auth. A successful function response means the request was accepted by Auth, not that the SMS has reached the handset. Configure the provider before enabling owner OTP in production.

### Retire the legacy SMS hook and remove its Edge Function secrets

The repository includes `scripts/retire-africastalking-otp.ps1`. It uses the Supabase Management API to disable and detach only the legacy Send SMS Auth Hook, then delete only the five legacy Edge Function secret names used by the old adapter. It reads back the hosted Auth configuration and secret-name inventory before reporting success. It never prints or stores secret values and leaves unrelated BeBoss secrets untouched. It also disables Supabase anonymous Auth sign-ins (the BeBoss codebase has no anonymous sign-in flow) and independently attempts to enable leaked-password protection; that feature requires Supabase Pro or above, and a plan restriction is reported as a warning without blocking the SMS retirement.

Create a scoped Supabase Personal Access Token for this project with:
- Auth configuration read/write and project admin write permissions
- Edge Function secrets read/write permissions

Do not paste the token into ChatGPT, commit it, or store it in a file. Run these commands in PowerShell from the BeBoss repository root:

```powershell
$secureToken = Read-Host "Supabase Management API token" -AsSecureString
$env:SUPABASE_ACCESS_TOKEN = [System.Net.NetworkCredential]::new("", $secureToken).Password
.\scripts\retire-africastalking-otp.ps1 -DryRun
.\scripts\retire-africastalking-otp.ps1
Remove-Item Env:SUPABASE_ACCESS_TOKEN
```

The dry run lists the exact secret names that would be deleted and changes nothing. The execution disables `hook_send_sms_enabled`, clears the hook URI and signing secret, deletes only `AFRICASTALKING_ENV`, `AFRICASTALKING_USERNAME`, `AFRICASTALKING_API_KEY`, `AFRICASTALKING_FROM`, and `SEND_SMS_HOOK_SECRET`, then verifies both changes. It then disables anonymous Auth sign-ins and reads the setting back. Leaked-password protection is enabled and verified when the project plan supports it. The secret deletion is permanent; do not run it if you still use those values for another integration.

The script does not configure an SMS vendor account. A real SMS provider must be configured separately under Supabase Dashboard → Authentication → Providers → Phone. The provider and Phone sign-in status are displayed by the script so a missing gateway is not mistaken for successful SMS readiness.

## MTN MoMo Collection (direct Rwanda wallet prompt)

The repository includes a server-side MTN MoMo Collections Request-to-Pay adapter. It is asynchronous: HTTP 202 means MTN accepted the prompt, not that the payer completed the payment. The owner approves the wallet prompt, My Shop asks the server to query transaction status, and the server verifies the final RWF amount, external reference, payer MSISDN and financial transaction ID. Only then is the payment marked provider-verified and placed in the admin review queue. No subscription or unlock code is automatically activated.

### Supabase Edge Function secrets

Configure these only in Supabase Edge Function secrets. Do not put them in VITE_ variables, Android BuildConfig, desktop renderer settings or committed files.

Sandbox:
```text
MTN_MOMO_ENV=sandbox
MTN_MOMO_BASE_URL=https://sandbox.momodeveloper.mtn.com
MTN_MOMO_TARGET_ENVIRONMENT=sandbox
MTN_MOMO_COLLECTIONS_SUBSCRIPTION_KEY=<sandbox Collections primary/secondary key>
MTN_MOMO_API_USER=<sandbox API User>
MTN_MOMO_API_KEY=<sandbox API Key>
```

Rwanda production (new MoMo platform):
```text
MTN_MOMO_ENV=production
MTN_MOMO_BASE_URL=https://momoapi.momo.africa
MTN_MOMO_TARGET_ENVIRONMENT=mtnrwanda
MTN_MOMO_COLLECTIONS_SUBSCRIPTION_KEY=<production Collections primary/secondary key>
MTN_MOMO_USER_ID=<Partner Portal System User ID>
MTN_MOMO_CREDENTIAL_TOKEN=<Partner Portal System Credential Token>
```

Use the correct Collections subscription key, not the Disbursements or Remittance key. Production uses the new system credential pair; do not copy the legacy sandbox API User/API Key into the production variables. MTN documents that token creation requires the `X-Target-Environment` header, and its Rwanda portal identifies `mtnrwanda` as the production target. Review the [MTN MoMo platform migration notice](https://momodevelopercommunity.mtn.com/product-updates) and the [Rwanda API common error reference](https://momoapi.mtn.co.rw/content/html_widgets/30c89.html) during merchant onboarding.

### Important operating boundaries

- A payment request is stored before the provider POST. If the network response is uncertain, the ledger is held for reconciliation; do not create duplicate requests until status is checked.
- A provider failure marks the payment request rejected. A successful provider status still requires BeBoss admin approval before a BB3 code is issued.
- The current implementation uses authenticated server-side status polling rather than a provider callback. Do not configure an unused callback URL.
- Complete MTN contractual onboarding, sandbox validation, production credential setup and a real RWF test settlement before enabling production credentials. CI tests mock the provider and do not certify real-money payments.
- Flutterwave hosted checkout continues to support its own activated Rwanda mobile-money options (including eligible MTN/Airtel methods) and card rails.
- Direct Airtel Money API collection is not enabled. The Rwanda developer portal requires account registration, API product selection, application registration, testing and production approval. Complete provider-specific onboarding and confirm the signed API contract and callback/status semantics before adding a direct Airtel adapter. See the [Airtel Rwanda developer portal](https://developers.airtel.co.rw/home).


## Extra-device subscription pricing

Each additional active device beyond the included owner terminal adds FRw 2,000 per month. Paused or removed devices are not counted as active billable terminals. Confirm the shop's displayed subscription total after device changes; do not treat an invitation as a successful device activation until pairing is completed.
