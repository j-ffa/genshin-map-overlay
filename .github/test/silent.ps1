. "$PSScriptRoot\common.ps1"
Write-Host "installer: $exe"
Write-Host "running as admin: $(([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator))"

# A: fresh silent install
$code = Run-Installer '/S'
$loc = Install-Loc 'HKCU:'
Check 'A fresh silent install exits 0' ($code -eq 0) "exit=$code"
Check 'A per-user key written' ([bool]$loc) "loc=$loc"
Check 'A installed under LOCALAPPDATA\Programs' ($loc -and $loc.StartsWith("$env:LOCALAPPDATA\Programs", 'OrdinalIgnoreCase')) $loc
Check 'A app exe exists' ($loc -and (Test-Path (Join-Path $loc 'Genshin Map Overlay.exe'))) ''
Check 'A no machine-wide key' (-not (Install-Loc 'HKLM:')) ''
$guidKey = (Guid-Keys 'HKCU:' | Select-Object -First 1).PSChildName
Write-Host "app guid key: $guidKey"

# B: silent upgrade in place, same folder
$code = Run-Installer '/S'
$loc2 = Install-Loc 'HKCU:'
Check 'B silent reinstall exits 0' ($code -eq 0) "exit=$code"
Check 'B same folder' ($loc -eq $loc2) "$loc -> $loc2"
Check 'B still no machine-wide key' (-not (Install-Loc 'HKLM:')) ''

# C: uninstall
Uninstall-User
Check 'C per-user key removed' (-not (Install-Loc 'HKCU:')) ''

# D: a machine-wide copy exists (seeded), silent => must not elevate/upgrade it, must not install
$fake = 'C:\Program Files\Genshin Map Overlay'
New-Item "HKLM:\Software\$guidKey" -Force | Out-Null
New-ItemProperty "HKLM:\Software\$guidKey" -Name InstallLocation -Value $fake -PropertyType String -Force | Out-Null
$uk = "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\$guidKey"
New-Item $uk -Force | Out-Null
New-ItemProperty $uk -Name DisplayName -Value 'Genshin Map Overlay' -PropertyType String -Force | Out-Null
New-ItemProperty $uk -Name UninstallString -Value "`"$fake\Uninstall Genshin Map Overlay.exe`" /allusers" -PropertyType String -Force | Out-Null
$code = Run-Installer '/S'
Check 'D silent with all-users copy: exit 3 (declined)' ($code -eq 3) "exit=$code"
Check 'D nothing installed per-user' (-not (Install-Loc 'HKCU:')) ''
Check 'D machine key untouched' ((Install-Loc 'HKLM:') -eq $fake) ''
Check 'D fake machine dir not created' (-not (Test-Path $fake)) ''

# E: same, with /currentuser => installs per-user next to it, machine key untouched
$code = Run-Installer '/S /currentuser'
$loc = Install-Loc 'HKCU:'
Check 'E /currentuser exits 0' ($code -eq 0) "exit=$code"
Check 'E per-user install present' ([bool]$loc) $loc
Check 'E machine key untouched' ((Install-Loc 'HKLM:') -eq $fake) ''
Write-Host "before E uninstall: HKCU=$(Install-Loc 'HKCU:') HKLM=$(Install-Loc 'HKLM:')"
Uninstall-User
for ($i = 0; $i -lt 30 -and (Install-Loc 'HKCU:'); $i++) { Start-Sleep 1 }
Write-Host "E uninstall waited $i s; HKCU still: $(Install-Loc 'HKCU:')"
Get-ChildItem "$env:TEMP" -Filter '*uninst*' -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "temp: $($_.Name)" }

# clean up seeded keys
Remove-Item "HKLM:\Software\$guidKey" -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $uk -Recurse -Force -ErrorAction SilentlyContinue
Write-Host "after E uninstall: HKCU=$(Install-Loc 'HKCU:') HKLM=$(Install-Loc 'HKLM:')"
Check 'cleanup: no per-user, no machine' ((-not (Install-Loc 'HKCU:')) -and (-not (Install-Loc 'HKLM:'))) ''
$guidKey | Out-File shots\guid.txt
if ($script:failed) { exit 1 }
