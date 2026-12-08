$ErrorActionPreference = 'Stop'

$runner = @(
    (Get-Process -Id $PID).Path
    '-NoLogo'
    '-NoProfile'
    '-NonInteractive'
    '-File'
    (Join-Path $PSScriptRoot 'run-windows-test.ps1')
)
$runnerConfig = 'target.x86_64-pc-windows-msvc.runner=' + (ConvertTo-Json -InputObject $runner -Compress)
Write-Host 'Starting Cargo workspace tests with the Windows test runner'
& cargo --config $runnerConfig test @args
exit $LASTEXITCODE
