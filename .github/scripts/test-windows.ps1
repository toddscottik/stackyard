$ErrorActionPreference = 'Stop'

Add-Type -Path (Join-Path $PSScriptRoot 'WindowsTestProcess.cs')
$cargo = (Get-Command cargo.exe -CommandType Application).Source
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
exit [WindowsTestProcess]::Run($cargo, 'test --workspace', $repo)
