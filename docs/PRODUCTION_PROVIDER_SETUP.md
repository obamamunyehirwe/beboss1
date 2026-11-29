# BeBoss production provider configuration

BeBoss keeps its application and identity data in Supabase, but external SMS delivery runs in a separate Cloudflare Worker. Africa's Talking credentials are **Cloudflare Worker secrets only**. Never store the Africa's Talking API key in Supabase, GitHub source, browser code, Android BuildConfig, or the desktop renderer.

## Owner phone OTP: Supabase Auth + external Africa's Talking API

Desktop owner sign-in, Android "Join Existing Shop" and iOS owner verification first call the shared `request-desktop-owner-otp` Edge Function with both the shop-owner username and Rwanda phone number. The server checks the exact registered shop-owner record; only a matching pair can consume the per-phone OTP request quota. Unknown owner pairs and rate-limited requests receive the same generic acceptance response, and neither causes an SMS to be sent. For a valid, non-throttled pair, the Edge Function calls Supabase Auth `signInWithOtp({ phone, options: { shouldCreateUser: false, channel: "sms" } })`. Web owner verification continues to use its existing Supabase Auth flow. Supabase generates and verifies the OTP. The Send SMS Auth Hook hands the signed OTP event to an external Cloudflare Worker, which delivers the message using the Africa's Talking SMS API. This keeps the existing Supabase-authenticated session and owner-membership model intact; the Worker does not generate, store, or verify BeBoss OTP codes.

### Message path

1. The shared owner OTP Edge Function checks the exact registered username/phone pair. Only a valid pair consumes the phone's rolling OTP quota; invalid pairs do not burn the owner's quota, and invalid/throttled requests share the same public acceptance response.
2. Supabase Auth generates the OTP and calls the configured HTTP Send SMS Hook.
3. The dedicated `beboss-sms-gateway` Cloudflare Worker validates the Supabase Standard Webhooks signature and timestamp before reading the event.
4. The Worker calls Africa's Talking over HTTPS. Its API key, username, environment and optional approved sender ID are encrypted Cloudflare Worker secrets.
5. Supabase Auth remains responsible for verifying the code entered by the user.

The Worker rejects unsigned, altered or expired webhook requests, validates the E.164 phone and OTP format, limits request-body size, never logs the OTP or phone number, and does not expose provider credentials. It returns success only when Africa's Talking accepts the SMS for processing.

### Deploy the external SMS Worker

The repository contains:

- `services/sms-gateway/src/index.mjs` — the external SMS gateway.
- `services/sms-gateway/wrangler.toml` — its dedicated Cloudflare Worker configuration.
- `services/sms-gateway/test/index.test.mjs` — signature, replay, payload and provider-response tests.
- `.github/workflows/deploy-sms-gateway.yml` — deploys this Worker independently from the BeBoss web Worker.

The workflow requires the existing GitHub Actions secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The Cloudflare token needs Workers Scripts Write permission. Deploy by pushing changes to `services/sms-gateway/**` on `main`, or run **Deploy BeBoss external SMS gateway** manually in GitHub Actions. Deployment is complete. The public Worker URL is `https://beboss-sms-gateway.bossi.workers.dev`; its SMS endpoint is `https://beboss-sms-gateway.bossi.workers.dev/v1/send-sms`.

### Generate a fresh Africa's Talking API key

The Africa's Talking API key previously shared in chat must not be reused. Generate a fresh key in the Africa's Talking production application dashboard: **Settings → API Key → enter your account password → Generate**. Copy it once into a secure prompt only. Africa's Talking says a new key may take several minutes to become usable. Use the application username, not the application display name. Sandbox and production use different usernames and API keys.

Rwanda SMS is supported by Africa's Talking. A sender ID or shortcode must be provisioned for the relevant route; only provide `AT_FROM` when the sender ID is approved for your Rwanda account. If you use a sandbox account, messages are delivered to the Africa's Talking simulator rather than a real handset.

### Configure Cloudflare secrets and the Supabase hook

The PowerShell setup script creates a fresh Standard Webhooks signing secret, stores the Africa's Talking and hook-verification secrets in Cloudflare, configures Supabase Auth to call the external Worker, verifies the hosted hook URL, then removes the old Africa's Talking Edge Function secrets from Supabase. The Africa's Talking API key is never sent to Supabase.

Required access:
- Supabase Personal Access Token with Auth configuration read/write, project admin write, and Edge Function secrets read/write permissions.
- Cloudflare API token with Workers Scripts Write permission and the Cloudflare account ID.
- A fresh Africa's Talking production API key and its application username.

Run from the BeBoss repository root in PowerShell. Enter tokens and API keys through secure prompts; do not paste them into ChatGPT, commit them, or store them in a file:

```powershell
$sbToken = Read-Host "Supabase Management API token" -AsSecureString
$env:SUPABASE_ACCESS_TOKEN = [System.Net.NetworkCredential]::new("", $sbToken).Password

$cfToken = Read-Host "Cloudflare API token" -AsSecureString
$env:CLOUDFLARE_API_TOKEN = [System.Net.NetworkCredential]::new("", $cfToken).Password
$env:CLOUDFLARE_ACCOUNT_ID = Read-Host "Cloudflare account ID"

$atKey = Read-Host "New Africa's Talking production API key" -AsSecureString
$env:AT_API_KEY = [System.Net.NetworkCredential]::new("", $atKey).Password
$env:AT_USERNAME = Read-Host "Africa's Talking application username"
$env:AT_ENV = "production"
$env:AT_FROM = Read-Host "Approved Rwanda sender ID (leave blank if not applicable)"

$workerUrl = "https://YOUR-DEPLOYED-WORKER.workers.dev/v1/send-sms"
.scriptsconfigure-africastalking-cloudflare-sms.ps1 -WorkerUrl $workerUrl -DryRun
.scriptsconfigure-africastalking-cloudflare-sms.ps1 -WorkerUrl $workerUrl

Remove-Item Env:SUPABASE_ACCESS_TOKEN, Env:CLOUDFLARE_API_TOKEN, Env:CLOUDFLARE_ACCOUNT_ID, Env:AT_API_KEY, Env:AT_USERNAME, Env:AT_ENV, Env:AT_FROM -ErrorAction SilentlyContinue
```

Replace the sample Worker URL with the exact deployed address. The script does not print secret values. It creates the same random hook-signing secret in Supabase Auth and Cloudflare so that the Worker can authenticate requests from Supabase. That signing secret is separate from the Africa's Talking API key.

The compatibility command `scripts/retire-africastalking-otp.ps1` now delegates to the external-gateway setup. It no longer disables the Send SMS hook. Once the script confirms the hook is routed to the Worker, the five old Edge Function secrets (`AFRICASTALKING_ENV`, `AFRICASTALKING_USERNAME`, `AFRICASTALKING_API_KEY`, `AFRICASTALKING_FROM`, and `SEND_SMS_HOOK_SECRET`) are removed from Supabase.

### Delivery verification

A successful Supabase Auth request means Auth accepted the hook response. An Africa's Talking API status of **100 (Processed)**, **101 (Sent)** or **102 (Queued)** means the provider accepted or queued the message; it does not prove that the handset received it. Complete a real OTP test on an authorized Rwanda shop-owner number and check the Africa's Talking delivery report for the final **Success/Delivered** result. Resolve sender-ID approvals, account balance and Rwanda operator routing before production use.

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
