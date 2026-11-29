[CmdletBinding()]
param(
    [Parameter()]
    [ValidatePattern('^[a-z0-9]{20}$')]
    [string]$ProjectRef = "ahlpvlhmpfiyeoercxol",

    [Parameter()]
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$token = [Environment]::GetEnvironmentVariable("SUPABASE_ACCESS_TOKEN", "Process")

if ([string]::IsNullOrWhiteSpace($token)) {
    throw "Set SUPABASE_ACCESS_TOKEN in this PowerShell session. The token is never written to disk by this script."
}

$headers = @{
    Authorization = "Bearer $token"
    Accept = "application/json"
}
$base = "https://api.supabase.com/v1/projects/$ProjectRef"
$authEndpoint = "$base/config/auth"
$secretsEndpoint = "$base/secrets"

# Complete set of legacy SMS-hook secrets used by BeBoss.
# Values are deliberately never printed, logged, or copied into this script.
$legacySecretNames = @(
    "AFRICASTALKING_ENV",
    "AFRICASTALKING_USERNAME",
    "AFRICASTALKING_API_KEY",
    "AFRICASTALKING_FROM",
    "SEND_SMS_HOOK_SECRET"
)

function Invoke-ManagementApi {
    param(
        [Parameter(Mandatory)][ValidateSet("GET", "PATCH", "DELETE")][string]$Method,
        [Parameter(Mandatory)][string]$Uri,
        [Parameter()][object]$Body
    )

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
        throw "Supabase Management API request failed ($Method $Uri).$status Check token scopes and project access. Response details were suppressed to avoid exposing configuration secrets."
    }
}

# Read current Auth config and secret-name inventory before making changes.
# The secrets endpoint returns values, but this script only reads their names.
$currentAuth = Invoke-ManagementApi -Method GET -Uri $authEndpoint
$currentSecrets = @(Invoke-ManagementApi -Method GET -Uri $secretsEndpoint)
$presentLegacySecrets = @(
    $currentSecrets |
        Where-Object { $_.name -in $legacySecretNames } |
        ForEach-Object { [string]$_.name } |
        Sort-Object -Unique
)

$provider = if ($currentAuth.sms_provider) { [string]$currentAuth.sms_provider } else { "not configured" }
$phoneEnabled = $currentAuth.external_phone_enabled -eq $true

Write-Output "Project: $ProjectRef"
Write-Output ("Phone provider currently configured: " + $provider)
Write-Output ("Phone authentication enabled: " + $phoneEnabled)
Write-Output ("Legacy Send SMS hook currently enabled: " + ($currentAuth.hook_send_sms_enabled -eq $true))
Write-Output ("Legacy Edge Function secrets found: " + $presentLegacySecrets.Count)

if ($DryRun) {
    Write-Output "DRY RUN: no changes were made."
    Write-Output "Would disable the Send SMS hook, clear its URI/signing secret, and delete only:"
    if ($presentLegacySecrets.Count -gt 0) {
        $presentLegacySecrets | ForEach-Object { Write-Output ("  - " + $_) }
    } else {
        Write-Output "  (none)"
    }
    Write-Output "Would disable anonymous Auth sign-ins if currently enabled."
    Write-Output "Would enable leaked-password protection when the Supabase plan supports it."
    exit 0
}

# Disable and detach the legacy hook while preserving all unrelated Auth settings.
$authPatch = @{
    hook_send_sms_enabled = $false
    hook_send_sms_uri = ""
    hook_send_sms_secrets = ""
}
$null = Invoke-ManagementApi -Method PATCH -Uri $authEndpoint -Body $authPatch

# Verify the hosted Auth config before deleting any Edge Function secrets.
$verifiedAuth = Invoke-ManagementApi -Method GET -Uri $authEndpoint
if ($verifiedAuth.hook_send_sms_enabled -ne $false -or
    -not [string]::IsNullOrWhiteSpace([string]$verifiedAuth.hook_send_sms_uri) -or
    -not [string]::IsNullOrWhiteSpace([string]$verifiedAuth.hook_send_sms_secrets)) {
    throw "Supabase did not confirm that the legacy Send SMS hook is disabled and detached. Legacy Edge Function secrets were not deleted."
}
Write-Output "Verified: hosted Supabase Send SMS hook is disabled and detached."

# Delete only the known old provider/hook secrets. Other BeBoss secrets are untouched.
if ($presentLegacySecrets.Count -gt 0) {
    $null = Invoke-ManagementApi -Method DELETE -Uri $secretsEndpoint -Body $presentLegacySecrets
}

# Verify every targeted secret name is absent. Secret values are never printed.
$verifiedSecrets = @(Invoke-ManagementApi -Method GET -Uri $secretsEndpoint)
$remaining = @(
    $verifiedSecrets |
        Where-Object { $_.name -in $legacySecretNames } |
        ForEach-Object { [string]$_.name } |
        Sort-Object -Unique
)
if ($remaining.Count -gt 0) {
    throw ("The Auth hook is disabled, but these legacy function secrets remain: " + ($remaining -join ", "))
}

Write-Output "Verified: all legacy Africa's Talking / Send SMS hook Edge Function secrets are absent."
Write-Output "Verified: unrelated Supabase and BeBoss secrets were not targeted."

# BeBoss does not use Supabase anonymous sign-in. Disable it to prevent anonymous
# sessions from matching policies intended for trusted authenticated users.
if ($currentAuth.external_anonymous_users_enabled -eq $true) {
    $null = Invoke-ManagementApi -Method PATCH -Uri $authEndpoint -Body @{
        external_anonymous_users_enabled = $false
    }
    $verifiedAnonymous = Invoke-ManagementApi -Method GET -Uri $authEndpoint
    if ($verifiedAnonymous.external_anonymous_users_enabled -ne $false) {
        throw "Supabase did not confirm that anonymous Auth sign-ins were disabled."
    }
    Write-Output "Verified: anonymous Auth sign-ins are disabled."
} else {
    Write-Output "Verified: anonymous Auth sign-ins were already disabled."
}

# Supabase offers leaked-password checks on Pro and above. Attempt this
# independently so a plan restriction cannot block SMS-hook retirement.
if ($currentAuth.password_hibp_enabled -ne $true) {
    try {
        $null = Invoke-ManagementApi -Method PATCH -Uri $authEndpoint -Body @{
            password_hibp_enabled = $true
        }
        $verifiedPasswordPolicy = Invoke-ManagementApi -Method GET -Uri $authEndpoint
        if ($verifiedPasswordPolicy.password_hibp_enabled -eq $true) {
            Write-Output "Verified: leaked-password protection is enabled."
        } else {
            Write-Warning "Supabase did not confirm leaked-password protection. Check the project Auth password settings and plan eligibility."
        }
    } catch {
        Write-Warning "Legacy OTP retirement is complete, but leaked-password protection could not be enabled by this project plan or token. Check Supabase Auth password settings manually."
    }
} else {
    Write-Output "Verified: leaked-password protection was already enabled."
}

if (-not $phoneEnabled -or $provider -eq "not configured") {
    Write-Warning "Phone OTP delivery is not yet verified: configure a supported Supabase Auth Phone SMS provider before testing handset delivery."
} else {
    Write-Output "Phone provider is configured. Complete a real owner-phone OTP test and check Auth/provider delivery logs."
}
