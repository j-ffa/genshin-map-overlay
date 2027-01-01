# Old installer = main (013326c, offers both install modes). New installer = this branch. Upgrade a per-user install in place.
$ErrorActionPreference = 'Stop'
$old = (Get-ChildItem dist-old -Filter 'GenshinMapOverlay-Setup-*.exe' | Select-Object -First 1).FullName
$new = (Get-ChildItem dist-new -Filter 'GenshinMapOverlay-Setup-*.exe' | Select-Object -First 1).FullName
Write-Host "old: $old`nnew: $new"
$script:failed = $false
function Check($name, $ok, $detail = '') { $tag = if ($ok) { 'PASS' } else { 'FAIL' }; Write-Host "[$tag] $name $detail"; if (-not $ok) { $script:failed = $true } }
function Loc($hive) {
  $k = Get-ChildItem "$hive\Software" -ErrorAction SilentlyContinue | Where-Object { $_.PSChildName -match '^\{?[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-' -and (Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue).InstallLocation } | Select-Object -First 1
  if ($k) { return (Get-ItemProperty $k.PSPath).InstallLocation }
  return $null
}
function Run($exe, $a) { $p = Start-Process -FilePath $exe -ArgumentList $a -PassThru; if (-not $p.WaitForExit(180000)) { $p.Kill(); return -1 }; return $p.ExitCode }

$code = Run $old '/S /currentuser'
$loc = Loc 'HKCU:'
Check 'old installer (main) installed per-user' (($code -eq 0) -and $loc) "exit=$code loc=$loc"
$asar = Join-Path $loc 'resources\app.asar'
$uninst = Join-Path $loc 'Uninstall Genshin Map Overlay.exe'
$h1 = (Get-FileHash $asar).Hash; $u1 = (Get-FileHash $uninst).Hash

# stand-ins for the user's data in %APPDATA%
$data = Join-Path $env:APPDATA 'Genshin Map Overlay'
New-Item -ItemType Directory -Force (Join-Path $data 'backups') | Out-Null
Set-Content (Join-Path $data 'profiles.json') '{"marker":"keep-me-profiles"}'
Set-Content (Join-Path $data 'settings.json') '{"marker":"keep-me-settings"}'
Set-Content (Join-Path $data 'backups\b1.json') '{"marker":"keep-me-backup"}'

$code = Run $new '/S'
$loc2 = Loc 'HKCU:'
Check 'new installer exits 0 over the old install' ($code -eq 0) "exit=$code"
Check 'upgraded in the same folder' ($loc2 -eq $loc) "$loc -> $loc2"
Check 'program files replaced (app.asar differs)' ((Get-FileHash (Join-Path $loc2 'resources\app.asar')).Hash -ne $h1) ''
Check 'uninstaller replaced' ((Get-FileHash (Join-Path $loc2 'Uninstall Genshin Map Overlay.exe')).Hash -ne $u1) ''
Check 'no machine-wide key created' (-not (Loc 'HKLM:')) ''
Check 'profiles.json untouched' ((Get-Content (Join-Path $data 'profiles.json')) -eq '{"marker":"keep-me-profiles"}') ''
Check 'settings.json untouched' ((Get-Content (Join-Path $data 'settings.json')) -eq '{"marker":"keep-me-settings"}') ''
Check 'backups untouched' ((Get-Content (Join-Path $data 'backups\b1.json')) -eq '{"marker":"keep-me-backup"}') ''
$u = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | Where-Object { $_.DisplayName -like 'Genshin Map Overlay*' }
Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' | ForEach-Object { Write-Host "apps entry: $($_.DisplayName)" }
Check 'one Apps entry' (@($u).Count -eq 1) "count=$(@($u).Count)"
if ($script:failed) { exit 1 }
