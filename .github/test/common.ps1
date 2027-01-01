$ErrorActionPreference = 'Stop'
$script:exe = (Get-ChildItem dist -Filter 'GenshinMapOverlay-Setup-*.exe' | Select-Object -First 1).FullName
New-Item -ItemType Directory -Force shots | Out-Null
$script:failed = $false
function Check($name, $ok, $detail = '') {
  $tag = if ($ok) { 'PASS' } else { 'FAIL' }
  Write-Host "[$tag] $name $detail"
  if (-not $ok) { $script:failed = $true }
}
function Guid-Keys($hive) {
  Get-ChildItem "$hive\Software" -ErrorAction SilentlyContinue |
    Where-Object { $_.PSChildName -match '^\{?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-' } |
    Where-Object { (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).InstallLocation }
}
function Install-Loc($hive) {
  $k = Guid-Keys $hive | Select-Object -First 1
  if ($k) { return (Get-ItemProperty $k.PSPath).InstallLocation }
  return $null
}
function Run-Installer($installerArgs) {
  $p = Start-Process -FilePath $script:exe -ArgumentList $installerArgs -PassThru
  if (-not $p.WaitForExit(120000)) { Write-Host 'installer did not finish in 120 s, killing it'; $p.Kill(); return -1 }
  return $p.ExitCode
}
function Uninstall-User() {
  $loc = Install-Loc 'HKCU:'
  if ($loc) {
    $u = Get-ChildItem $loc -Filter 'Uninstall*.exe' | Select-Object -First 1
    if ($u) { $p = Start-Process -FilePath $u.FullName -ArgumentList '/S' -PassThru; $p.WaitForExit(60000) | Out-Null }
    Start-Sleep 3
  }
}
