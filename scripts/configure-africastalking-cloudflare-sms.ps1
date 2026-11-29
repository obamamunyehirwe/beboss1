[CmdletBinding()]
param(
    [Parameter()]
    [ValidatePattern('^https://[a-z0-9.-]+/v1/send-sms

    [Parameter()]
    [ValidatePattern('^[a-z0-9]{20}$')]
    [string]$ProjectRef = "ahlpvlhmpfiyeoercxol",

    [Parameter()]
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$scriptName = "beboss-sms-gateway"

$requiredEnvironment = @(
    "SUPABASE_ACCESS_TOKEN",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "AT_API_KEY",
    "AT_USERNAME",
    "AT_ENV"
)
foreach ($name in $requiredEnvironment) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name, "Process"))) {
        throw "Set $name in this PowerShell session. Secret values are never written to disk or printed."
    }
}

$atEnvironment = [Environment]::GetEnvironmentVariable("AT_ENV", "Process").ToLowerInvariant()
if ($atEnvironment -notin @("production", "sandbox")) {
    throw "AT_ENV must be either production or sandbox."
}
$apiKey = [Environment]::GetEnvironmentVariable("AT_API_KEY", "Process")
$username = [Environment]::GetEnvironmentVariable("AT_USERNAME", "Process")
$sender = [Environment]::GetEnvironmentVariable("AT_FROM", "Process")
$cfToken = [Environment]::GetEnvironmentVariable("CLOUDFLARE_API_TOKEN", "Process")
$cfAccount = [Environment]::GetEnvironmentVariable("CLOUDFLARE_ACCOUNT_ID", "Process")
$sbToken = [Environment]::GetEnvironmentVariable("SUPABASE_ACCESS_TOKEN", "Process")

if ($username -notmatch '^[a-zA-Z0-9._-]{2,100}$') {
    throw "AT_USERNAME has an invalid format."
}

function Invoke-SupabaseManagement {
    param(
        [Parameter(Mandatory)][ValidateSet("GET", "PATCH", "DELETE")][string]$Method,
        [Parameter(Mandatory)][string]$Uri,
        [Parameter()][object]$Body
    )
    $headers = @{ Authorization = "Bearer $sbToken"; Accept = "application/json" }
    try {
        if ($PSBoundParameters.ContainsKey("Body")) {
            return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $headers -ContentType "application/json" -Body ($Body | ConvertTo-Json -Depth 10 -Compress)
        }
        return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $headers
    } catch {
        $status = ""
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            $status = " HTTP " + [int]$_.Exception.Response.StatusCode
        }
        throw "Supabase Management API failed ($Method).$status Check token scopes and project access. Response details are suppressed."
    }
}

function Set-CloudflareSecret {
    param(
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][string]$Value
    )
    $uri = "https://api.cloudflare.com/client/v4/accounts/$cfAccount/workers/scripts/$scriptName/secrets"
    $body = @{
        name = $Name
        text = $Value
        type = "secret_text"
    } | ConvertTo-Json -Compress
    try {
        $response = Invoke-RestMethod -Method Put -Uri $uri -Headers @{
            Authorization = "Bearer $cfToken"
            Accept = "application/json"
        } -ContentType "application/json" -Body $body
        if ($response.success -ne $true) {
            throw "Cloudflare did not confirm secret binding update."
        }
    } catch {
        throw "Could not securely set the Cloudflare Worker secret '$Name'. Check the Cloudflare Workers Scripts Write permission. Response details are suppressed."
    }
}

$base = "https://api.supabase.com/v1/projects/$ProjectRef"
$authUri = "$base/config/auth"
$currentAuth = Invoke-SupabaseManagement -Method GET -Uri $authUri
if ($currentAuth.external_phone_enabled -ne $true) {
    $null = Invoke-SupabaseManagement -Method PATCH -Uri $authUri -Body @{
        external_phone_enabled = $true
    }
    $currentAuth = Invoke-SupabaseManagement -Method GET -Uri $authUri
    if ($currentAuth.external_phone_enabled -ne $true) {
        throw "Supabase did not confirm that Phone Authentication is enabled."
    }
}
if ($currentAuth.hook_send_sms_enabled -eq $true -and
    [string]$currentAuth.hook_send_sms_uri -eq $WorkerUrl) {
    Write-Output "The external SMS hook is already connected to the requested Worker URL."
} else {
    Write-Output "Project: $ProjectRef"
    Write-Output "Worker: $WorkerUrl"
    Write-Output "Africa's Talking environment: $atEnvironment"
}

if ($DryRun) {
    Write-Output "DRY RUN: no changes were made."
    Write-Output "Would generate a new Supabase Standard Webhooks signing secret."
    Write-Output "Would store Africa's Talking credentials and the hook signing secret only in Cloudflare Worker secrets."
    Write-Output "Would configure Supabase Auth Send SMS hook to call the external Worker."
    Write-Output "Would remove legacy Africa's Talking sender secrets from Supabase Edge Function secrets."
    exit 0
}

# Confirm that the external Worker is deployed before enabling the Auth hook.
try {
    $health = Invoke-RestMethod -Method Get -Uri ($WorkerUrl -replace '/v1/send-sms$', '/health') -TimeoutSec 5
    if ($health.status -ne "ok") { throw "Worker health response is not valid." }
} catch {
    throw "The external SMS Worker health check failed. Deploy it before configuring Supabase Auth."
}

# Generate a fresh Standard Webhooks secret in memory. It is copied only to
# Cloudflare Worker secret storage and the Supabase Auth hook configuration.
$randomBytes = New-Object byte[] 32
$rng = New-Object System.Security.Cryptography.RNGCryptoServiceProvider
try {
    $rng.GetBytes($randomBytes)
} finally {
    $rng.Dispose()
}
$hookSecret = "v1,whsec_" + [Convert]::ToBase64String($randomBytes)

# Store all provider and signing credentials outside Supabase.
Set-CloudflareSecret -Name "AT_API_KEY" -Value $apiKey
Set-CloudflareSecret -Name "AT_USERNAME" -Value $username
Set-CloudflareSecret -Name "AT_ENV" -Value $atEnvironment
Set-CloudflareSecret -Name "SUPABASE_SEND_SMS_HOOK_SECRETS" -Value $hookSecret
if (-not [string]::IsNullOrWhiteSpace($sender)) {
    Set-CloudflareSecret -Name "AT_FROM" -Value $sender
}

# Point Supabase Auth at the external Worker. Supabase stores only its own
# webhook signing secret; the Africa's Talking API key remains in Cloudflare.
$null = Invoke-SupabaseManagement -Method PATCH -Uri $authUri -Body @{
    hook_send_sms_enabled = $true
    hook_send_sms_uri = $WorkerUrl
    hook_send_sms_secrets = $hookSecret
}
$verifiedAuth = Invoke-SupabaseManagement -Method GET -Uri $authUri
if ($verifiedAuth.hook_send_sms_enabled -ne $true -or
    [string]$verifiedAuth.hook_send_sms_uri -ne $WorkerUrl) {
    throw "Supabase did not confirm the external Send SMS hook URL and enabled state. Do not remove legacy secrets until this is corrected."
}
Write-Output "Verified: Supabase Auth Send SMS hook now targets the external Cloudflare Worker."

# Now that the external gateway is active, remove only the old Edge Function
# credentials. Do not delete or modify the Auth hook's newly generated secret.
$legacySecretNames = @(
    "AFRICASTALKING_ENV",
    "AFRICASTALKING_USERNAME",
    "AFRICASTALKING_API_KEY",
    "AFRICASTALKING_FROM",
    "SEND_SMS_HOOK_SECRET"
)
$secretsUri = "$base/secrets"
$currentSecrets = @(Invoke-SupabaseManagement -Method GET -Uri $secretsUri)
$presentLegacy = @(
    $currentSecrets |
        Where-Object { $_.name -in $legacySecretNames } |
        ForEach-Object { [string]$_.name } |
        Sort-Object -Unique
)
if ($presentLegacy.Count -gt 0) {
    $null = Invoke-SupabaseManagement -Method DELETE -Uri $secretsUri -Body $presentLegacy
}
$verifiedSecrets = @(Invoke-SupabaseManagement -Method GET -Uri $secretsUri)
$remaining = @(
    $verifiedSecrets |
        Where-Object { $_.name -in $legacySecretNames } |
        ForEach-Object { [string]$_.name } |
        Sort-Object -Unique
)
if ($remaining.Count -gt 0) {
    throw ("External hook is enabled, but old Supabase Edge Function secrets remain: " + ($remaining -join ", "))
}
Write-Output "Verified: legacy Africa's Talking credentials are absent from Supabase Edge Function secrets."
Write-Output "Verified: Africa's Talking credentials are stored only in Cloudflare Worker secrets."

# BeBoss does not use anonymous Auth sign-in; close this unused public auth path.
if ($currentAuth.external_anonymous_users_enabled -eq $true) {
    $null = Invoke-SupabaseManagement -Method PATCH -Uri $authUri -Body @{
        external_anonymous_users_enabled = $false
    }
    $verifiedAnonymous = Invoke-SupabaseManagement -Method GET -Uri $authUri
    if ($verifiedAnonymous.external_anonymous_users_enabled -ne $false) {
        throw "Supabase did not confirm that anonymous Auth sign-ins were disabled."
    }
    Write-Output "Verified: anonymous Auth sign-ins are disabled."
}

# Supabase offers leaked-password checks on Pro and above. A plan restriction
# is reported separately so it cannot roll back the SMS gateway setup.
if ($currentAuth.password_hibp_enabled -ne $true) {
    try {
        $null = Invoke-SupabaseManagement -Method PATCH -Uri $authUri -Body @{
            password_hibp_enabled = $true
        }
        $verifiedPasswordPolicy = Invoke-SupabaseManagement -Method GET -Uri $authUri
        if ($verifiedPasswordPolicy.password_hibp_enabled -eq $true) {
            Write-Output "Verified: leaked-password protection is enabled."
        } else {
            Write-Warning "SMS gateway configured, but leaked-password protection is not enabled. Check Supabase plan eligibility."
        }
    } catch {
        Write-Warning "SMS gateway configured. Leaked-password protection could not be enabled through this plan or token."
    }
}

Write-Output "The hook is configured. Test a real registered owner phone in BeBoss and confirm the handset delivery report in Africa's Talking."
)]
    [string]$WorkerUrl = "https://beboss-sms-gateway.bossi.workers.dev/v1/send-sms",

    [Parameter()]
    [ValidatePattern('^[a-z0-9]{20}$')]
    [string]$ProjectRef = "ahlpvlhmpfiyeoercxol",

    [Parameter()]
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$scriptName = "beboss-sms-gateway"

$requiredEnvironment = @(
    "SUPABASE_ACCESS_TOKEN",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_ACCOUNT_ID",
    "AT_API_KEY",
    "AT_USERNAME",
    "AT_ENV"
)
foreach ($name in $requiredEnvironment) {
    if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name, "Process"))) {
        throw "Set $name in this PowerShell session. Secret values are never written to disk or printed."
    }
}

$atEnvironment = [Environment]::GetEnvironmentVariable("AT_ENV", "Process").ToLowerInvariant()
if ($atEnvironment -notin @("production", "sandbox")) {
    throw "AT_ENV must be either production or sandbox."
}
$apiKey = [Environment]::GetEnvironmentVariable("AT_API_KEY", "Process")
$username = [Environment]::GetEnvironmentVariable("AT_USERNAME", "Process")
$sender = [Environment]::GetEnvironmentVariable("AT_FROM", "Process")
$cfToken = [Environment]::GetEnvironmentVariable("CLOUDFLARE_API_TOKEN", "Process")
$cfAccount = [Environment]::GetEnvironmentVariable("CLOUDFLARE_ACCOUNT_ID", "Process")
$sbToken = [Environment]::GetEnvironmentVariable("SUPABASE_ACCESS_TOKEN", "Process")

if ($username -notmatch '^[a-zA-Z0-9._-]{2,100}$') {
    throw "AT_USERNAME has an invalid format."
}

function Invoke-SupabaseManagement {
    param(
        [Parameter(Mandatory)][ValidateSet("GET", "PATCH", "DELETE")][string]$Method,
        [Parameter(Mandatory)][string]$Uri,
        [Parameter()][object]$Body
    )
    $headers = @{ Authorization = "Bearer $sbToken"; Accept = "application/json" }
    try {
        if ($PSBoundParameters.ContainsKey("Body")) {
            return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $headers -ContentType "application/json" -Body ($Body | ConvertTo-Json -Depth 10 -Compress)
        }
        return Invoke-RestMethod -Method $Method -Uri $Uri -Headers $headers
    } catch {
        $status = ""
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            $status = " HTTP " + [int]$_.Exception.Response.StatusCode
        }
        throw "Supabase Management API failed ($Method).$status Check token scopes and project access. Response details are suppressed."
    }
}

function Set-CloudflareSecret {
    param(
        [Parameter(Mandatory)][string]$Name,
        [Parameter(Mandatory)][string]$Value
    )
    $uri = "https://api.cloudflare.com/client/v4/accounts/$cfAccount/workers/scripts/$scriptName/secrets"
    $body = @{
        name = $Name
        text = $Value
        type = "secret_text"
    } | ConvertTo-Json -Compress
    try {
        $response = Invoke-RestMethod -Method Put -Uri $uri -Headers @{
            Authorization = "Bearer $cfToken"
            Accept = "application/json"
        } -ContentType "application/json" -Body $body
        if ($response.success -ne $true) {
            throw "Cloudflare did not confirm secret binding update."
        }
    } catch {
        throw "Could not securely set the Cloudflare Worker secret '$Name'. Check the Cloudflare Workers Scripts Write permission. Response details are suppressed."
    }
}

$base = "https://api.supabase.com/v1/projects/$ProjectRef"
$authUri = "$base/config/auth"
$currentAuth = Invoke-SupabaseManagement -Method GET -Uri $authUri
if ($currentAuth.external_phone_enabled -ne $true) {
    $null = Invoke-SupabaseManagement -Method PATCH -Uri $authUri -Body @{
        external_phone_enabled = $true
    }
    $currentAuth = Invoke-SupabaseManagement -Method GET -Uri $authUri
    if ($currentAuth.external_phone_enabled -ne $true) {
        throw "Supabase did not confirm that Phone Authentication is enabled."
    }
}
if ($currentAuth.hook_send_sms_enabled -eq $true -and
    [string]$currentAuth.hook_send_sms_uri -eq $WorkerUrl) {
    Write-Output "The external SMS hook is already connected to the requested Worker URL."
} else {
    Write-Output "Project: $ProjectRef"
    Write-Output "Worker: $WorkerUrl"
    Write-Output "Africa's Talking environment: $atEnvironment"
}

if ($DryRun) {
    Write-Output "DRY RUN: no changes were made."
    Write-Output "Would generate a new Supabase Standard Webhooks signing secret."
    Write-Output "Would store Africa's Talking credentials and the hook signing secret only in Cloudflare Worker secrets."
    Write-Output "Would configure Supabase Auth Send SMS hook to call the external Worker."
    Write-Output "Would remove legacy Africa's Talking sender secrets from Supabase Edge Function secrets."
    exit 0
}

# Confirm that the external Worker is deployed before enabling the Auth hook.
try {
    $health = Invoke-RestMethod -Method Get -Uri ($WorkerUrl -replace '/v1/send-sms$', '/health') -TimeoutSec 5
    if ($health.status -ne "ok") { throw "Worker health response is not valid." }
} catch {
    throw "The external SMS Worker health check failed. Deploy it before configuring Supabase Auth."
}

# Generate a fresh Standard Webhooks secret in memory. It is copied only to
# Cloudflare Worker secret storage and the Supabase Auth hook configuration.
$randomBytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Fill($randomBytes)
$hookSecret = "v1,whsec_" + [Convert]::ToBase64String($randomBytes)

# Store all provider and signing credentials outside Supabase.
Set-CloudflareSecret -Name "AT_API_KEY" -Value $apiKey
Set-CloudflareSecret -Name "AT_USERNAME" -Value $username
Set-CloudflareSecret -Name "AT_ENV" -Value $atEnvironment
Set-CloudflareSecret -Name "SUPABASE_SEND_SMS_HOOK_SECRETS" -Value $hookSecret
if (-not [string]::IsNullOrWhiteSpace($sender)) {
    Set-CloudflareSecret -Name "AT_FROM" -Value $sender
}

# Point Supabase Auth at the external Worker. Supabase stores only its own
# webhook signing secret; the Africa's Talking API key remains in Cloudflare.
$null = Invoke-SupabaseManagement -Method PATCH -Uri $authUri -Body @{
    hook_send_sms_enabled = $true
    hook_send_sms_uri = $WorkerUrl
    hook_send_sms_secrets = $hookSecret
}
$verifiedAuth = Invoke-SupabaseManagement -Method GET -Uri $authUri
if ($verifiedAuth.hook_send_sms_enabled -ne $true -or
    [string]$verifiedAuth.hook_send_sms_uri -ne $WorkerUrl) {
    throw "Supabase did not confirm the external Send SMS hook URL and enabled state. Do not remove legacy secrets until this is corrected."
}
Write-Output "Verified: Supabase Auth Send SMS hook now targets the external Cloudflare Worker."

# Now that the external gateway is active, remove only the old Edge Function
# credentials. Do not delete or modify the Auth hook's newly generated secret.
$legacySecretNames = @(
    "AFRICASTALKING_ENV",
    "AFRICASTALKING_USERNAME",
    "AFRICASTALKING_API_KEY",
    "AFRICASTALKING_FROM",
    "SEND_SMS_HOOK_SECRET"
)
$secretsUri = "$base/secrets"
$currentSecrets = @(Invoke-SupabaseManagement -Method GET -Uri $secretsUri)
$presentLegacy = @(
    $currentSecrets |
        Where-Object { $_.name -in $legacySecretNames } |
        ForEach-Object { [string]$_.name } |
        Sort-Object -Unique
)
if ($presentLegacy.Count -gt 0) {
    $null = Invoke-SupabaseManagement -Method DELETE -Uri $secretsUri -Body $presentLegacy
}
$verifiedSecrets = @(Invoke-SupabaseManagement -Method GET -Uri $secretsUri)
$remaining = @(
    $verifiedSecrets |
        Where-Object { $_.name -in $legacySecretNames } |
        ForEach-Object { [string]$_.name } |
        Sort-Object -Unique
)
if ($remaining.Count -gt 0) {
    throw ("External hook is enabled, but old Supabase Edge Function secrets remain: " + ($remaining -join ", "))
}
Write-Output "Verified: legacy Africa's Talking credentials are absent from Supabase Edge Function secrets."
Write-Output "Verified: Africa's Talking credentials are stored only in Cloudflare Worker secrets."

# BeBoss does not use anonymous Auth sign-in; close this unused public auth path.
if ($currentAuth.external_anonymous_users_enabled -eq $true) {
    $null = Invoke-SupabaseManagement -Method PATCH -Uri $authUri -Body @{
        external_anonymous_users_enabled = $false
    }
    $verifiedAnonymous = Invoke-SupabaseManagement -Method GET -Uri $authUri
    if ($verifiedAnonymous.external_anonymous_users_enabled -ne $false) {
        throw "Supabase did not confirm that anonymous Auth sign-ins were disabled."
    }
    Write-Output "Verified: anonymous Auth sign-ins are disabled."
}

# Supabase offers leaked-password checks on Pro and above. A plan restriction
# is reported separately so it cannot roll back the SMS gateway setup.
if ($currentAuth.password_hibp_enabled -ne $true) {
    try {
        $null = Invoke-SupabaseManagement -Method PATCH -Uri $authUri -Body @{
            password_hibp_enabled = $true
        }
        $verifiedPasswordPolicy = Invoke-SupabaseManagement -Method GET -Uri $authUri
        if ($verifiedPasswordPolicy.password_hibp_enabled -eq $true) {
            Write-Output "Verified: leaked-password protection is enabled."
        } else {
            Write-Warning "SMS gateway configured, but leaked-password protection is not enabled. Check Supabase plan eligibility."
        }
    } catch {
        Write-Warning "SMS gateway configured. Leaked-password protection could not be enabled through this plan or token."
    }
}

Write-Output "The hook is configured. Test a real registered owner phone in BeBoss and confirm the handset delivery report in Africa's Talking."
