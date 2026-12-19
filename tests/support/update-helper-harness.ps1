# Run the actual helper with file operations and process launches replaced by test doubles.
param([string]$Helper, [string]$Scenario, [string]$Trace)
$global:Copies = @{ 'C:\Apps\Controller+' = 'old'; 'C:\Apps\.update\replacement' = 'new' }
$global:TestScenario = $Scenario
$global:TestTrace = $Trace
function Record($Event) { [IO.File]::AppendAllText($global:TestTrace, (($Event | ConvertTo-Json -Compress) + "`n")) }
function Join-Path { param($Path, $ChildPath) return $Path.TrimEnd('\') + '\' + $ChildPath }
function Set-Location { param($LiteralPath) }
function Get-Process { param($Id, $ErrorAction) return $null }
function Start-Sleep { param($Seconds) }
function Test-Path { param($LiteralPath) return $global:Copies.ContainsKey($LiteralPath) }
function Set-Content { param($LiteralPath, $Value, $Encoding) Record @{ op = 'write'; path = $LiteralPath; value = $Value } }
function Move-Item {
  param($LiteralPath, $Destination)
  Record @{ op = 'move'; source = $LiteralPath; destination = $Destination }
  if ($global:TestScenario -eq 'first-rename' -and $LiteralPath -eq 'C:\Apps\Controller+') { throw 'File in use' }
  if (!$global:Copies.ContainsKey($LiteralPath) -or $global:Copies.ContainsKey($Destination)) { throw 'Unexpected move' }
  $global:Copies[$Destination] = $global:Copies[$LiteralPath]
  $global:Copies.Remove($LiteralPath)
}
function icacls.exe {
  param($Target, $Reset, $Tree, $Quiet)
  Record @{ op = 'acl'; target = $Target; options = @($Reset, $Tree, $Quiet) }
  $global:LASTEXITCODE = if ($global:TestScenario -eq 'acl-failure') { 1 } else { 0 }
}
function Start-Process {
  param($FilePath, $WorkingDirectory, [switch]$PassThru, $ArgumentList)
  Record @{ op = 'launch'; copy = $global:Copies[$WorkingDirectory]; path = $FilePath }
  return [pscustomobject]@{ HasExited = $false }
}
function Remove-Item { param($LiteralPath, [switch]$Recurse, [switch]$Force) Record @{ op = 'remove'; path = $LiteralPath } }
# Exact arguments passed by installPlan; no real Windows path is read or modified.
& $Helper 'C:\Apps\Controller+' 'C:\Apps\.update\replacement' 'C:\Apps\.update\previous' 'C:\Apps\.update' 'C:\State\update-result.json' 12345 0 'normal'

exit $LASTEXITCODE
