// These programs are constant strings. Every path and PID travels as an argument, never code.
export const SH_HELPER = String.raw`#!/bin/sh
set -eu
install=$1
staged=$2
backup=$3
work=$4
result=$5
core_pid=$6
app_pid=$7
platform=$8
shift 8
cd /
old_moved=0
new_moved=0
wait_complete=0
write_result() { printf '%s\n' "$1" > "$result"; }
launch() {
  if [ "$platform" = darwin ]; then
    /usr/bin/open -n -a "$install" "$@"
  else
    "$install/controller-plus" "$@" </dev/null >/dev/null 2>&1 &
    launched=$!
    sleep 1
    kill -0 "$launched" 2>/dev/null
  fi
}
failed() {
  trap - EXIT HUP INT TERM
  if [ "$new_moved" = 1 ]; then mv "$install" "$staged" || exit 1; fi
  if [ "$old_moved" = 1 ]; then mv "$backup" "$install" || exit 1; fi
  write_result '{"status":"failed"}' || true
  # The app has already quit, even if the first rename left its folder untouched.
  if [ "$wait_complete" = 1 ]; then launch "$@" || true; fi
  rm -rf "$work"
  exit 1
}
trap 'failed "$@"' EXIT HUP INT TERM
printf 'ready\n' > "$work/ready"
tries=0
while kill -0 "$core_pid" 2>/dev/null || { [ "$app_pid" != 0 ] && kill -0 "$app_pid" 2>/dev/null; }; do
  tries=$((tries + 1))
  [ "$tries" -lt 120 ] || exit 1
  sleep 1
done
wait_complete=1
if [ -e "$backup" ] || [ -L "$backup" ]; then exit 1; fi
mv "$install" "$backup"
old_moved=1
mv "$staged" "$install"
new_moved=1
write_result '{"status":"installed"}'
launch "$@"
# The replacement is live. A cleanup failure must never roll back underneath it.
trap - EXIT HUP INT TERM
rm -rf "$backup"
rm -rf "$work"
`;
export const PS_HELPER = String.raw`param(
  [string]$Install, [string]$Staged, [string]$Backup, [string]$Work,
  [string]$Result, [int]$CoreProcess, [int]$AppProcess,
  [ValidateSet('normal','headless')][string]$LaunchMode = 'normal'
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $env:SystemRoot
$oldMoved = $false
$newMoved = $false
$waitComplete = $false
function Launch-App {
  $options = @{ FilePath = (Join-Path $Install 'controller-plus.exe'); WorkingDirectory = $Install; PassThru = $true }
  if ($LaunchMode -eq 'headless') { $options.ArgumentList = @('--headless', '--json') }
  $launched = Start-Process @options
  Start-Sleep -Seconds 1
  if ($launched.HasExited) { throw 'Replacement exited during launch' }
}
try {
  Set-Content -LiteralPath (Join-Path $Work 'ready') -Value 'ready'
  $deadline = (Get-Date).AddSeconds(120)
  while ((Get-Process -Id $CoreProcess -ErrorAction SilentlyContinue) -or ($AppProcess -gt 0 -and (Get-Process -Id $AppProcess -ErrorAction SilentlyContinue))) {
    if ((Get-Date) -gt $deadline) { throw 'App did not exit' }
    Start-Sleep -Seconds 1
  }
  $waitComplete = $true
  if (Test-Path -LiteralPath $Backup) { throw 'Backup already exists' }
  Move-Item -LiteralPath $Install -Destination $Backup
  $oldMoved = $true
  Move-Item -LiteralPath $Staged -Destination $Install
  $newMoved = $true
  # Moves preserve the staging ACL. Inherit from the actual install parent instead;
  # only the private work folder (and anything still inside it) keeps the private ACL.
  & icacls.exe $Install /reset /T /Q
  if ($LASTEXITCODE -ne 0) { throw 'Could not restore installation permissions' }
  Set-Content -LiteralPath $Result -Value '{"status":"installed"}' -Encoding ascii
  Launch-App
} catch {
  if ($newMoved) { Move-Item -LiteralPath $Install -Destination $Staged }
  if ($oldMoved) { Move-Item -LiteralPath $Backup -Destination $Install }
  try { Set-Content -LiteralPath $Result -Value '{"status":"failed"}' -Encoding ascii } catch {}
  if ($waitComplete) { try { Launch-App } catch {} }
  Remove-Item -LiteralPath $Work -Recurse -Force
  exit 1
}
Remove-Item -LiteralPath $Backup -Recurse -Force
Remove-Item -LiteralPath $Work -Recurse -Force
`;
