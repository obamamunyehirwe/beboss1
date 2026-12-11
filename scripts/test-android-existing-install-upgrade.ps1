[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [string] $BaselineApk,

    [Parameter(Mandatory = $true)]
    [string] $UpdateApk,

    [string] $PackageName = "com.beboss.shopmgmt",

    [string] $DeviceSerial
)

$ErrorActionPreference = "Stop"

function Resolve-AndroidTool {
    param(
        [Parameter(Mandatory = $true)][string] $Name,
        [Parameter(Mandatory = $true)][string] $SdkFileName
    )

    $command = Get-Command $Name -ErrorAction SilentlyContinue
    if ($command) { return $command.Source }

    $sdk = $env:ANDROID_SDK_ROOT
    if (-not $sdk) { $sdk = $env:ANDROID_HOME }
    if ($sdk) {
        $matches = @(Get-ChildItem -Path $sdk -Filter $SdkFileName -Recurse -File -ErrorAction SilentlyContinue |
            Where-Object { $_.FullName -match '\\build-tools\\' -or $_.DirectoryName -match '\\platform-tools$' } |
            Sort-Object FullName -Descending)
        if ($matches.Count -gt 0) { return $matches[0].FullName }
    }

    throw "Android SDK tool '$Name' was not found. Install Android SDK Platform Tools and Build Tools, then add them to PATH or set ANDROID_SDK_ROOT."
}

function Invoke-AndroidTool {
    param(
        [Parameter(Mandatory = $true)][string] $Executable,
        [Parameter(Mandatory = $true)][string[]] $Arguments
    )

    $output = & $Executable @Arguments 2>&1
    if ($LASTEXITCODE -ne 0) {
        throw "Command failed ($Executable $($Arguments -join ' ')):$([Environment]::NewLine)$($output -join [Environment]::NewLine)"
    }
    return @($output | ForEach-Object { "$_" })
}

function Read-ApkMetadata {
    param([Parameter(Mandatory = $true)][string] $ApkPath, [string] $Aapt, [string] $ApkSigner)

    $badging = Invoke-AndroidTool -Executable $Aapt -Arguments @("dump", "badging", $ApkPath)
    $packageLine = $badging | Where-Object { $_ -match "^package: " } | Select-Object -First 1
    $packageMatch = [regex]::Match([string]$packageLine, "name='([^']+)'.*versionCode='([0-9]+)'.*versionName='([^']*)'")
    if (-not $packageLine -or -not $packageMatch.Success) {
        throw "Could not read package name/version code/version name from $ApkPath."
    }
    $packageName = $packageMatch.Groups[1].Value
    $versionCode = [long]$packageMatch.Groups[2].Value
    $versionName = $packageMatch.Groups[3].Value

    $signature = Invoke-AndroidTool -Executable $ApkSigner -Arguments @("verify", "--print-certs", $ApkPath)
    $signatureText = $signature -join [Environment]::NewLine
    $signerMatch = [regex]::Match($signatureText, "Signer #1 certificate SHA-256 digest:\s*([A-Fa-f0-9]{64})")
    if (-not $signerMatch.Success) {
        throw "Could not read a verified SHA-256 APK signer certificate from $ApkPath."
    }

    return [pscustomobject]@{
        Path = (Resolve-Path $ApkPath).Path
        PackageName = $packageName
        VersionCode = $versionCode
        VersionName = $versionName
        SignerSha256 = $signerMatch.Groups[1].Value.ToUpperInvariant()
    }
}

foreach ($apk in @($BaselineApk, $UpdateApk)) {
    if (-not (Test-Path -LiteralPath $apk -PathType Leaf)) {
        throw "APK file does not exist: $apk"
    }
}

$adb = Resolve-AndroidTool -Name "adb" -SdkFileName "adb.exe"
$aapt = Resolve-AndroidTool -Name "aapt" -SdkFileName "aapt.exe"
$apksigner = Resolve-AndroidTool -Name "apksigner" -SdkFileName "apksigner.bat"

$baseline = Read-ApkMetadata -ApkPath $BaselineApk -Aapt $aapt -ApkSigner $apksigner
$update = Read-ApkMetadata -ApkPath $UpdateApk -Aapt $aapt -ApkSigner $apksigner

if ($baseline.PackageName -ne $PackageName -or $update.PackageName -ne $PackageName) {
    throw "Package mismatch. Expected '$PackageName'; baseline='$($baseline.PackageName)', update='$($update.PackageName)'."
}
if ($baseline.VersionCode -ge $update.VersionCode) {
    throw "The update versionCode ($($update.VersionCode)) must be greater than baseline ($($baseline.VersionCode))."
}
if ($baseline.SignerSha256 -ne $update.SignerSha256) {
    throw "Signing identity mismatch. Refusing to test an APK that cannot safely update the baseline installation."
}

$deviceLines = Invoke-AndroidTool -Executable $adb -Arguments @("devices")
$devices = @($deviceLines | Select-Object -Skip 1 | Where-Object { $_ -match "^\S+\s+device$" })
if ($DeviceSerial) {
    $selected = $devices | Where-Object { $_ -match ("^" + [regex]::Escape($DeviceSerial) + "\s+device$") }
    if (-not $selected) { throw "Android device '$DeviceSerial' is not connected and authorized. Check USB debugging and the RSA prompt." }
} else {
    if ($devices.Count -eq 0) { throw "No authorized Android device is connected. Connect the phone by USB and accept its debugging prompt." }
    if ($devices.Count -gt 1) { throw "More than one Android device is connected. Rerun with -DeviceSerial from 'adb devices'." }
    $DeviceSerial = ($devices[0] -split '\s+')[0]
}

$installed = Invoke-AndroidTool -Executable $adb -Arguments @("-s", $DeviceSerial, "shell", "dumpsys", "package", $PackageName)
$installedText = $installed -join [Environment]::NewLine
$installedVersion = [regex]::Match($installedText, "versionCode=([0-9]+)")
if (-not $installedVersion.Success) {
    throw "BeBoss is not installed on device '$DeviceSerial'. This test requires the baseline release already installed; it never uninstalls or clears app data."
}
if ([long]$installedVersion.Groups[1].Value -ne $baseline.VersionCode) {
    throw "The device currently has versionCode $($installedVersion.Groups[1].Value), but the supplied baseline APK is $($baseline.VersionCode). Install/identify the correct existing baseline first."
}

Write-Host "Device: $DeviceSerial"
Write-Host "Existing installation: $PackageName $($baseline.VersionName) (versionCode $($baseline.VersionCode))"
Write-Host "Update target: $($update.VersionName) (versionCode $($update.VersionCode))"
Write-Host "APK signer SHA-256: $($update.SignerSha256)"
Write-Host "Installing the update over the existing package with adb install -r. No uninstall or clear-data command will be issued."

$installOutput = Invoke-AndroidTool -Executable $adb -Arguments @("-s", $DeviceSerial, "install", "-r", $update.Path)
if (-not (($installOutput -join [Environment]::NewLine) | Select-String -SimpleMatch "Success")) {
    throw "Android Package Manager did not confirm successful in-place update: $($installOutput -join ' ')"
}

$after = Invoke-AndroidTool -Executable $adb -Arguments @("-s", $DeviceSerial, "shell", "dumpsys", "package", $PackageName)
$afterMatch = [regex]::Match(($after -join [Environment]::NewLine), "versionCode=([0-9]+)")
if (-not $afterMatch.Success -or [long]$afterMatch.Groups[1].Value -ne $update.VersionCode) {
    throw "Android Package Manager does not report the expected updated versionCode $($update.VersionCode)."
}

Invoke-AndroidTool -Executable $adb -Arguments @("-s", $DeviceSerial, "shell", "monkey", "-p", $PackageName, "-c", "android.intent.category.LAUNCHER", "1") | Out-Null
$running = $false
for ($attempt = 0; $attempt -lt 15; $attempt++) {
    Start-Sleep -Seconds 2
    $pidOutput = Invoke-AndroidTool -Executable $adb -Arguments @("-s", $DeviceSerial, "shell", "pidof", $PackageName)
    if (($pidOutput -join "").Trim()) {
        $running = $true
        break
    }
}
if (-not $running) {
    throw "The updated BeBoss app did not remain running after launch. Inspect Android logcat before accepting the release."
}

Write-Host ""
Write-Host "PASS: Android installed the newer signed APK over the existing BeBoss installation and launched it."
Write-Warning "This automated check verifies package/signing continuity and a successful in-place install. Manually verify shop login, encrypted records, stored credentials, receipts and pending offline sync in the BeBoss UI on this device before production approval."
