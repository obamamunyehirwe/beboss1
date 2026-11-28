$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$required = @(
    "scripts/create-android-signing-lineage.ps1",
    "scripts/sign-android-apk-with-lineage.ps1",
    "scripts/verify-android-release-signing.ps1",
    "scripts/rotate-android-upload-key.ps1",
    "scripts/publish-android-signing-secrets.ps1",
    "scripts/build-first-production-apk.ps1"
)
foreach ($relative in $required) {
    $path = Join-Path $root $relative
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
        throw "Missing Android signing helper: $relative"
    }
    $tokens = $null
    $parseErrors = $null
    [System.Management.Automation.Language.Parser]::ParseFile(
        (Join-Path $root $relative),
        [ref]$tokens,
        [ref]$parseErrors
    ) | Out-Null
    if ($parseErrors.Count -gt 0) {
        throw ("PowerShell parse error in " + $relative + ": " + $parseErrors[0].Message)
    }
}

$sign = Get-Content -Raw -LiteralPath (Join-Path $root "scripts/sign-android-apk-with-lineage.ps1")
foreach ($pattern in @(
    "--lineage",
    "--rotation-min-sdk-version",
    "Min=24;\s*Max=27",
    "Min=28;\s*Max=32",
    "Min=33;\s*Max=100",
    "API 24–27 still use the exposed historical signer",
    "remain dependent on the exposed historical private key"
)) {
    if ($sign -notmatch $pattern) {
        throw "Android signing helper is missing its rotation/compatibility check: $pattern"
    }
}
$lineage = Get-Content -Raw -LiteralPath (Join-Path $root "scripts/create-android-signing-lineage.ps1")
foreach ($pattern in @(
    '"--set-installed-data", "true"',
    '"--set-shared-uid", "false"',
    '"--set-permission", "false"',
    '"--set-rollback", "false"',
    '"--set-auth", "false"'
)) {
    if (-not $lineage.Contains($pattern)) {
        throw "Android signing lineage must constrain the previous compromised signer capability: $pattern"
    }
}
$gradleConfig = Get-Content -Raw -LiteralPath (Join-Path $root "app/build.gradle.kts")
foreach ($approvalName in @(
    "ANDROID_FIRST_PRODUCTION_RELEASE",
    "SECURE_CREDENTIAL_MIGRATION_APPROVED",
    "ANDROID_SECURE_UPDATES_APPROVED"
)) {
    if (-not $gradleConfig.Contains($approvalName)) {
        throw "Android release gate is missing an explicit approval path: $approvalName"
    }
}
if ($gradleConfig -notmatch '"ANDROID_RELEASE_CERT_SHA256"\s*->\s*signingSecret\(key\)\s*\?:\s*signingSecret\("ANDROID_UPLOAD_CERT_SHA256"\)') {
    throw "Android BuildConfig must embed the same legacy-compatible signing certificate fingerprint accepted by release validation."
}
$productionBuild = Get-Content -Raw -LiteralPath (Join-Path $root "scripts/build-first-production-apk.ps1")
foreach ($pattern in @(
    "app-secure-release.apk",
    "100 MB",
    "zipalign",
    "aapt dump badging",
    "verify-android-release-signing.ps1"
)) {
    if ($productionBuild -notmatch [regex]::Escape($pattern)) {
        throw "The production APK build helper is missing its required output/package safety check: $pattern"
    }
}
$verify = Get-Content -Raw -LiteralPath (Join-Path $root "scripts/verify-android-release-signing.ps1")
if (-not $verify.Contains('Signer #\d+')) {
    throw "Android release verifier does not inspect every signing certificate."
}
$publisher = Get-Content -Raw -LiteralPath (Join-Path $root "scripts/publish-android-signing-secrets.ps1")
foreach ($requiredSecret in @(
    "ANDROID_RELEASE_KEYSTORE_BASE64",
    "ANDROID_RELEASE_STORE_PASSWORD",
    "ANDROID_RELEASE_KEY_PASSWORD",
    "ANDROID_RELEASE_KEY_ALIAS",
    "ANDROID_RELEASE_CERT_SHA256",
    "StandardInput"
)) {
    if (-not $publisher.Contains($requiredSecret)) {
        throw "The protected GitHub signing-secret publisher is missing required behavior: $requiredSecret"
    }
}
Write-Host "Android standalone signing helper PowerShell syntax and structure checks passed."
Write-Host "A real signing run still requires owner-held old/new keystores, a generated lineage and physical/emulator acceptance."
