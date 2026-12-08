$ErrorActionPreference = 'Stop'

if ($args.Count -eq 0) {
    throw 'Cargo did not supply a Windows test executable.'
}
$testExecutable, $testArguments = $args
$testExecutable = (Resolve-Path -LiteralPath $testExecutable).ProviderPath
Write-Host "Starting non-elevated test $([IO.Path]::GetFileName($testExecutable))"
Add-Type -Path (Join-Path $PSScriptRoot 'WindowsTestProcess.cs')

$stdoutPath = [IO.Path]::GetTempFileName()
$stderrPath = [IO.Path]::GetTempFileName()
try {
    $testExit = [WindowsTestProcess]::Run(
        $testExecutable, [string[]]($testArguments ?? @()), (Get-Location).ProviderPath,
        $stdoutPath, $stderrPath
    )
} finally {
    [Console]::Out.Write([string](Get-Content -LiteralPath $stdoutPath -Raw -Encoding utf8))
    [Console]::Error.Write([string](Get-Content -LiteralPath $stderrPath -Raw -Encoding utf8))
    Remove-Item -LiteralPath $stdoutPath, $stderrPath
}
if ($testExit -ne 0) {
    [Console]::Error.WriteLine("$([IO.Path]::GetFileName($testExecutable)) exited with code $testExit.")
}
exit $testExit
