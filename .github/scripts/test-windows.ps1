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
$taskName = "Stackyard CI $suffix"
$state = (New-Item -ItemType Directory -Path (Join-Path $env:RUNNER_TEMP $username)).FullName
$log = Join-Path $state 'cargo.log'
$config = Join-Path $state 'test.json'
$taskRegistered = $false
$testUser = $null
$linesPrinted = 0

try {
    # Install only the per-job identity. Task Scheduler creates its own Windows logon session.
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
    $action = New-ScheduledTaskAction -Execute (Get-Process -Id $PID).Path -WorkingDirectory $workspace -Argument (
        '-NoLogo -NoProfile -NonInteractive -File "{0}" -Config "{1}"' -f $worker, $config
    )
    $registration = @{
        TaskName = $taskName
        Action = $action
        Settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit (New-TimeSpan -Minutes 25) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
        Trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddSeconds(15)
        RunLevel = 'Limited'
        User = "$env:COMPUTERNAME\$username"
        Password = $password
    }
    Register-ScheduledTask @registration | Out-Null
    $taskRegistered = $true
    $registration.Remove('Password')
    $password = $null

    $previous = Get-ScheduledTaskInfo -TaskName $taskName
    $task = Get-ScheduledTask -TaskName $taskName
    Write-Host "Scheduled Windows workspace tests. Logon type: $($task.Principal.LogonType)."
    if ($task.Principal.LogonType -ne 'Password') { throw 'The Windows test task requires a password logon.' }
    $started = [Diagnostics.Stopwatch]::StartNew()
    do {
        $lines = @(Get-Content -LiteralPath $log | Select-Object -Skip $linesPrinted)
        $lines | Write-Host
        $linesPrinted += $lines.Count
        $info = Get-ScheduledTaskInfo -TaskName $taskName
        $running = (Get-ScheduledTask -TaskName $taskName).State -in 'Queued', 'Running'
        $finished = -not $running -and $info.LastTaskResult -ne 0x41301 -and (
            $info.LastRunTime -ne $previous.LastRunTime -or
            $info.LastTaskResult -ne $previous.LastTaskResult
        )
        if ($finished) { break }
        if ($linesPrinted -eq 0 -and $started.Elapsed.TotalSeconds -ge 75) {
            schtasks.exe /Query /TN $taskName /V /FO LIST
            Get-WinEvent -FilterHashtable @{
                LogName = 'Microsoft-Windows-TaskScheduler/Operational'
                StartTime = (Get-Date).AddMinutes(-2)
            } -ErrorAction SilentlyContinue | Where-Object Message -Like "*$taskName*" |
                Select-Object -First 10 Id, Message | Format-List
            throw ('Windows test session did not start writing its log. Task result 0x{0:X8}.' -f $info.LastTaskResult)
        }
        if ($started.Elapsed.TotalMinutes -ge 26) { throw 'Windows workspace tests timed out.' }
        Start-Sleep -Seconds 2
    } while ($true)

    Get-Content -LiteralPath $log | Select-Object -Skip $linesPrinted | Write-Host
    if ($info.LastTaskResult -ne 0) {
        throw ('Windows workspace test task failed with result 0x{0:X8}.' -f $info.LastTaskResult)
    }
} finally {
    if ($taskRegistered) {
        if ((Get-ScheduledTask -TaskName $taskName).State -in 'Queued', 'Running') {
            Stop-ScheduledTask -TaskName $taskName
        }
        Unregister-ScheduledTask -TaskName $taskName -Confirm:$false
    }
    if ($testUser) { Remove-LocalUser -SID $testUser.SID }
}
