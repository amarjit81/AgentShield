$ErrorActionPreference = 'Stop'
$previewRoot = Split-Path -Parent $PSScriptRoot
$previewUrl = 'http://127.0.0.1:5174/'
# Start independently of the chat tool's terminal/session lifetime.
$previewNode = (Get-Command node -CommandType Application | Select-Object -First 1).Source
$previewScript = Join-Path $PSScriptRoot 'ui-preview.js'
$previewLogs = Join-Path $previewRoot 'tmp'
New-Item -ItemType Directory -Path $previewLogs -Force | Out-Null
$existing = Get-CimInstance Win32_Process | Where-Object {
  $_.Name -eq 'node.exe' -and $_.CommandLine -like "*$previewScript*"
}
if ($existing) {
  Write-Output "Preview manager already running. Open $previewUrl"
  exit 0
}
$previewProcess = Start-Process -FilePath $previewNode -ArgumentList ('"' + $previewScript + '"') -WorkingDirectory $previewRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $previewLogs 'ui-preview.stdout.log') -RedirectStandardError (Join-Path $previewLogs 'ui-preview.stderr.log')
Write-Output "Started preview manager PID $($previewProcess.Id). Open $previewUrl once ready."
Write-Output "Startup logs: $previewLogs\ui-preview.stdout.log and ui-preview.stderr.log"
