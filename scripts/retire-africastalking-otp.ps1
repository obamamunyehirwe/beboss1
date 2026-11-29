[CmdletBinding()]
param(
    [Parameter()]
    [ValidatePattern('^https://[a-z0-9.-]+/v1/send-sms

    [Parameter()]
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$replacement = Join-Path $PSScriptRoot "configure-africastalking-cloudflare-sms.ps1"
if (-not (Test-Path -LiteralPath $replacement -PathType Leaf)) {
    throw "The external Africa's Talking Cloudflare setup script is missing."
}

Write-Warning "This compatibility command no longer disables the Supabase SMS hook. It configures the external Cloudflare SMS gateway and then removes legacy Supabase-side provider secrets."
& $replacement -WorkerUrl $WorkerUrl -DryRun:$DryRun
if (-not $?) {
    throw "External Africa's Talking SMS gateway setup failed."
}
)]
    [string]$WorkerUrl = "https://beboss-sms-gateway.bossi.workers.dev/v1/send-sms",

    [Parameter()]
    [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$replacement = Join-Path $PSScriptRoot "configure-africastalking-cloudflare-sms.ps1"
if (-not (Test-Path -LiteralPath $replacement -PathType Leaf)) {
    throw "The external Africa's Talking Cloudflare setup script is missing."
}

Write-Warning "This compatibility command no longer disables the Supabase SMS hook. It configures the external Cloudflare SMS gateway and then removes legacy Supabase-side provider secrets."
& $replacement -WorkerUrl $WorkerUrl -DryRun:$DryRun
if (-not $?) {
    throw "External Africa's Talking SMS gateway setup failed."
}
