$ErrorActionPreference = 'Stop'

if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or -not $IsWindows) {
    throw 'This script provisions a temporary account on a GitHub-hosted Windows runner.'
}

$workspace = (Resolve-Path -LiteralPath $env:GITHUB_WORKSPACE).ProviderPath
$cargo = & rustup which cargo
if ($LASTEXITCODE -ne 0) { throw 'Could not locate Cargo for the pinned Rust toolchain.' }
$toolchainBin = Split-Path -Parent $cargo
$toolchain = Split-Path -Parent $toolchainBin

$suffix = [guid]::NewGuid().ToString('N').Substring(0, 10)
$username = "stackyard-$suffix"
$state = (New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP $username)).FullName
$log = Join-Path $state 'cargo.log'
$config = Join-Path $state 'test.json'
$process = $null
$testUser = $null
$linesPrinted = 0

try {
    # Install only the per-job test identity.
    $password = 'aA1!' + [Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(24))
    $testUser = New-LocalUser -Name $username -Password (ConvertTo-SecureString $password -AsPlainText -Force)
    $usersSid = [Security.Principal.SecurityIdentifier]::new('S-1-5-32-545')
    if (-not (Get-LocalGroupMember -SID $usersSid | Where-Object SID -eq $testUser.SID)) {
        Add-LocalGroupMember -SID $usersSid -Member $testUser
    }
    $sid = '*' + $testUser.SID.Value
    foreach ($directory in $workspace, $toolchain) {
        & icacls.exe $directory /grant ($sid + ':(OI)(CI)(RX)') | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "Could not grant the test account read access to $directory." }
    }
    & icacls.exe $state /grant ($sid + ':(OI)(CI)(M)') | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not grant the test account access to its working files.' }

    foreach ($folder in 'temp', 'cargo', 'target') {
        New-Item -ItemType Directory -Path (Join-Path $state $folder) | Out-Null
    }
    @{
        Cargo = $cargo
        Rustc = Join-Path $toolchainBin 'rustc.exe'
        Rustdoc = Join-Path $toolchainBin 'rustdoc.exe'
        SearchPath = $env:Path
    } | ConvertTo-Json | Set-Content -LiteralPath $config -Encoding utf8
    New-Item -ItemType File -Path $log | Out-Null

    $worker = Join-Path $PSScriptRoot 'run-windows-workspace.ps1'
    $launch = [Diagnostics.ProcessStartInfo]::new((Get-Process -Id $PID).Path)
    $launch.WorkingDirectory = $workspace
    $launch.UseShellExecute = $false
    $launch.CreateNoWindow = $true
    $launch.UserName = $username
    $launch.Domain = $env:COMPUTERNAME
    $launch.Password = ConvertTo-SecureString $password -AsPlainText -Force
    $launch.LoadUserProfile = $true
    $launch.RedirectStandardOutput = $true
    $launch.RedirectStandardError = $true
    foreach ($argument in '-NoLogo', '-NoProfile', '-NonInteractive', '-File', $worker, '-Config', $config) {
        $launch.ArgumentList.Add($argument)
    }
    $password = $null

    Write-Host 'Starting Windows workspace tests as a standard user.'
    $process = [Diagnostics.Process]::Start($launch)
    $stdout = $process.StandardOutput.ReadToEndAsync()
    $stderr = $process.StandardError.ReadToEndAsync()
    $elapsed = [Diagnostics.Stopwatch]::StartNew()
    do {
        $exited = $process.WaitForExit(2000)
        $lines = @(Get-Content -LiteralPath $log | Select-Object -Skip $linesPrinted)
        $lines | Write-Host
        $linesPrinted += $lines.Count
        if ($exited) { break }
        if ($linesPrinted -eq 0 -and $elapsed.Elapsed.TotalSeconds -ge 60) {
            throw 'The Windows test process did not start writing its log.'
        }
        if ($elapsed.Elapsed.TotalMinutes -ge 25) { throw 'Windows workspace tests timed out.' }
    } while ($true)

    [Console]::Out.Write($stdout.GetAwaiter().GetResult())
    [Console]::Error.Write($stderr.GetAwaiter().GetResult())
    if ($process.ExitCode -ne 0) {
        throw ('Windows workspace test process failed with result 0x{0:X8}.' -f $process.ExitCode)
    }
} finally {
    if ($process) {
        if (-not $process.HasExited) { $process.Kill($true) }
        $process.Dispose()
    }
    if ($testUser) { Remove-LocalUser -SID $testUser.SID }
}
