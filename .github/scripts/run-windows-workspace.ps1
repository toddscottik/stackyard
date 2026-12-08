param([Parameter(Mandatory)][string]$Config)

$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $false
$state = Split-Path -Parent $Config
$log = Join-Path $state 'cargo.log'
$testExit = 1

try {
    Add-Content -LiteralPath $log -Value 'Windows test session started.'
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Windows tests must run as a standard user.'
    }

    $settings = Get-Content -LiteralPath $Config -Raw | ConvertFrom-Json
    $env:Path = $settings.SearchPath
    $env:RUSTC = $settings.Rustc
    $env:RUSTDOC = $settings.Rustdoc
    $env:CARGO_HOME = Join-Path $state 'cargo'
    $env:CARGO_TARGET_DIR = Join-Path $state 'target'
    $env:CARGO_INCREMENTAL = '0'
    $env:CARGO_PROFILE_DEV_DEBUG = '0'
    $env:CARGO_PROFILE_TEST_DEBUG = '0'
    $env:TEMP = Join-Path $state 'temp'
    $env:TMP = $env:TEMP

    Add-Content -LiteralPath $log -Value 'Running cargo test --locked --workspace --no-fail-fast.'
    & $settings.Cargo test --locked --workspace --no-fail-fast 2>&1 | ForEach-Object {
        Add-Content -LiteralPath $log -Value $_.ToString()
    }
    $testExit = $LASTEXITCODE
} catch {
    Add-Content -LiteralPath $log -Value ($_ | Out-String)
}
exit $testExit
