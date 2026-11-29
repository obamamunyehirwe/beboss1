[CmdletBinding()]
param(
    [string]$ProjectRef = "ahlpvlhmpfiyeoercxol"
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($env:SUPABASE_ACCESS_TOKEN)) {
    throw "Set SUPABASE_ACCESS_TOKEN to a scoped Supabase Personal Access Token. Do not put the token in this script or commit it."
}
if ([string]::IsNullOrWhiteSpace($ProjectRef) -or $ProjectRef -notmatch '^[a-z0-9]{15,30}$') {
    throw "The Supabase project reference is invalid."
}

$headers = @{
    Authorization = "Bearer $($env:SUPABASE_ACCESS_TOKEN)"
    "Content-Type" = "application/json"
}
$uri = "https://api.supabase.com/v1/projects/$ProjectRef/config/auth"
$body = @{ password_hibp_enabled = $true } | ConvertTo-Json -Compress

try {
    $null = Invoke-RestMethod -Method Patch -Uri $uri -Headers $headers -Body $body
    $verified = Invoke-RestMethod -Method Get -Uri $uri -Headers $headers
} catch {
    $detail = $_.Exception.Message
    if ($detail -match '403|permission|scope|plan|Pro') {
        throw "Supabase rejected the Auth configuration update. Confirm the project is on the Pro plan or above and the token has auth_config_write and project_admin_write permissions for PATCH plus auth_config_read permission for GET verification. Details: $detail"
    }
    throw "Could not update or verify Supabase Auth configuration: $detail"
}

if ($verified.password_hibp_enabled -ne $true) {
    throw "Supabase did not confirm password_hibp_enabled=true. No success is reported."
}

Write-Host "Leaked-password protection is ENABLED and verified for Supabase project $ProjectRef."
