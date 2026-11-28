param(
    [string]$Repository = "obamamunyehirwe/beboss1",
    [string]$KeystorePath = (Join-Path $env:USERPROFILE ".beboss\android-signing\beboss-upload-2026.p12"),
    [string]$CertificatePath = (Join-Path $env:USERPROFILE ".beboss\android-signing\beboss-upload-2026-certificate.pem"),
    [string]$KeyAlias = "beboss-upload-2026"
)

$ErrorActionPreference = "Stop"

if ($PSVersionTable.PSVersion.Major -lt 7) {
    throw "Run this helper with PowerShell 7 or later so secret values can be streamed to gh via redirected standard input."
}
$gh = Get-Command gh -ErrorAction SilentlyContinue
if (-not $gh) { throw "GitHub CLI (gh) is required. Install it and run 'gh auth login' first." }
if (-not (Test-Path -LiteralPath $KeystorePath -PathType Leaf)) {
    throw "The replacement PKCS#12 keystore is missing: $KeystorePath"
}
if (-not (Test-Path -LiteralPath $CertificatePath -PathType Leaf)) {
    throw "The public PEM certificate is missing: $CertificatePath"
}
if ([string]::IsNullOrWhiteSpace($KeyAlias)) { throw "KeyAlias is required." }

& $gh.Source auth status --hostname github.com
if ($LASTEXITCODE -ne 0) { throw "GitHub CLI authentication is not ready." }
$repositoryName = & $gh.Source repo view $Repository --json nameWithOwner --jq .nameWithOwner
if ($LASTEXITCODE -ne 0 -or $repositoryName.Trim() -ne $Repository) {
    throw "The selected GitHub repository could not be verified: $Repository"
}

$certificateText = Get-Content -Raw -LiteralPath $CertificatePath
$pemCertificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::CreateFromPem($certificateText)
$keystoreBytes = [IO.File]::ReadAllBytes($KeystorePath)
$storeSecure = Read-Host "Enter the replacement PKCS#12 keystore password" -AsSecureString
$keySecure = Read-Host "Enter the replacement private-key password" -AsSecureString

function Convert-SecureStringForProcess {
    param([System.Security.SecureString]$Value)
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($Value)
    try { return [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
}

$storePassword = Convert-SecureStringForProcess $storeSecure
$keyPassword = Convert-SecureStringForProcess $keySecure
$pfxCertificate = $null
$sha = $null
$keystoreBase64 = $null
try {
    $pfxCertificate = [System.Security.Cryptography.X509Certificates.X509Certificate2]::new(
        $keystoreBytes,
        $storePassword,
        [System.Security.Cryptography.X509Certificates.X509KeyStorageFlags]::EphemeralKeySet
    )
    if (-not $pfxCertificate.HasPrivateKey) {
        throw "The replacement PKCS#12 did not import a private key. Check the store/key passwords."
    }
    if (-not [Convert]::ToBase64String($pfxCertificate.RawData).Equals([Convert]::ToBase64String($pemCertificate.RawData))) {
        throw "The public PEM certificate does not match the replacement PKCS#12 keystore."
    }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $fingerprint = [BitConverter]::ToString($sha.ComputeHash($pemCertificate.RawData)).Replace("-", "")
    $keystoreBase64 = [Convert]::ToBase64String($keystoreBytes)

    function Set-GitHubActionSecret {
        param([string]$Name, [string]$Value)
        $start = [System.Diagnostics.ProcessStartInfo]::new()
        $start.FileName = $gh.Source
        $start.UseShellExecute = $false
        $start.RedirectStandardInput = $true
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        foreach ($argument in @("secret", "set", $Name, "--repo", $Repository)) {
            $start.ArgumentList.Add($argument)
        }
        $process = [System.Diagnostics.Process]::new()
        $process.StartInfo = $start
        if (-not $process.Start()) { throw "Could not start GitHub CLI for secret $Name." }
        $stdoutTask = $process.StandardOutput.ReadToEndAsync()
        $stderrTask = $process.StandardError.ReadToEndAsync()
        $process.StandardInput.Write($Value)
        $process.StandardInput.Close()
        $process.WaitForExit()
        $stdout = $stdoutTask.GetAwaiter().GetResult()
        $stderr = $stderrTask.GetAwaiter().GetResult()
        if ($process.ExitCode -ne 0) {
            throw "GitHub CLI failed to update $Name. $($stderr.Trim())"
        }
        Write-Host "Updated GitHub Actions secret: $Name"
    }

    Set-GitHubActionSecret "ANDROID_RELEASE_KEYSTORE_BASE64" $keystoreBase64
    Set-GitHubActionSecret "ANDROID_RELEASE_STORE_PASSWORD" $storePassword
    Set-GitHubActionSecret "ANDROID_RELEASE_KEY_PASSWORD" $keyPassword
    Set-GitHubActionSecret "ANDROID_RELEASE_KEY_ALIAS" $KeyAlias
    Set-GitHubActionSecret "ANDROID_RELEASE_CERT_SHA256" $fingerprint
    Write-Host "All five Android release-signing secrets were submitted to $Repository."
    Write-Host "The private key was not written to the repository or printed to the console."
    Write-Host "Next, run the protected Android production workflow and verify customer upgrade compatibility before publishing."
}
finally {
    if ($sha) { $sha.Dispose() }
    if ($pfxCertificate) { $pfxCertificate.Dispose() }
    if ($pemCertificate) { $pemCertificate.Dispose() }
    if ($keystoreBytes) { [Array]::Clear($keystoreBytes, 0, $keystoreBytes.Length) }
    if ($storeSecure) { $storeSecure.Dispose() }
    if ($keySecure) { $keySecure.Dispose() }
    $keystoreBase64 = $null
    $storePassword = $null
    $keyPassword = $null
}
