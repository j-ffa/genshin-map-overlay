. "$PSScriptRoot\common.ps1"
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms, System.Drawing
$UIA = [System.Windows.Automation.AutomationElement]
$scope = [System.Windows.Automation.TreeScope]

function Shot($name) {
  $b = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
  $bmp = New-Object System.Drawing.Bitmap $b.Width, $b.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size)
  $bmp.Save("$PWD\shots\$name.png")
  $g.Dispose(); $bmp.Dispose()
}
function Find-Win($pattern, $timeout = 60) {
  $end = (Get-Date).AddSeconds($timeout)
  while ((Get-Date) -lt $end) {
    foreach ($w in $UIA::RootElement.FindAll($scope::Children, [System.Windows.Automation.Condition]::TrueCondition)) {
      if ($w.Current.Name -match $pattern) { return $w }
    }
    Start-Sleep -Milliseconds 500
  }
  return $null
}
function Controls($win, $type) {
  $c = New-Object System.Windows.Automation.PropertyCondition($UIA::ControlTypeProperty, $type)
  return $win.FindAll($scope::Descendants, $c)
}
function Dump($win, $label) {
  Write-Host "--- $label | window: $($win.Current.Name)"
  foreach ($t in (Controls $win ([System.Windows.Automation.ControlType]::Text))) { if ($t.Current.Name) { Write-Host "  text: $($t.Current.Name -replace "`r?`n", ' / ')" } }
  foreach ($t in (Controls $win ([System.Windows.Automation.ControlType]::RadioButton))) { Write-Host "  radio: $($t.Current.Name)" }
  foreach ($t in (Controls $win ([System.Windows.Automation.ControlType]::CheckBox))) { Write-Host "  checkbox: $($t.Current.Name)" }
  foreach ($t in (Controls $win ([System.Windows.Automation.ControlType]::Button))) { Write-Host "  button: $($t.Current.Name) enabled=$($t.Current.IsEnabled)" }
}
function Click-Button($win, $pattern) {
  foreach ($b in (Controls $win ([System.Windows.Automation.ControlType]::Button))) {
    $n = $b.Current.Name -replace '&', ''
    if ($b.Current.IsEnabled -and $n -match $pattern) {
      $b.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern).Invoke()
      return $n
    }
  }
  return $null
}

# Scenario 1: fresh GUI install, pages in order
Write-Host "=== GUI 1: fresh install"
$proc = Start-Process -FilePath $exe -PassThru
$pages = @()
for ($i = 1; $i -le 60; $i++) {
  $win = Find-Win 'Setup' 20
  if (-not $win) { Write-Host 'no setup window (closed)'; break }
  Start-Sleep -Milliseconds 800
  Shot ("gui1-step{0:00}" -f $i)
  Dump $win ("step $i")
  # uncheck "run after finish" so the app does not start
  foreach ($cb in (Controls $win ([System.Windows.Automation.ControlType]::CheckBox))) {
    try { $tp = $cb.GetCurrentPattern([System.Windows.Automation.TogglePattern]::Pattern); if ($tp.Current.ToggleState -eq 'On') { $tp.Toggle() } } catch {}
  }
  $clicked = Click-Button $win '^(Next|Install|Finish)'
  Write-Host "  clicked: $clicked"
  Start-Sleep -Seconds 2
  if ($proc.HasExited) { break }
}
$proc.WaitForExit(30000) | Out-Null
$loc = Install-Loc 'HKCU:'
Check 'GUI1 per-user install done' ([bool]$loc) $loc
if ($loc) { Check 'GUI1 language.txt written' (Test-Path (Join-Path $loc 'language.txt')) ''; if (Test-Path (Join-Path $loc 'language.txt')) { Write-Host ("language.txt = " + (Get-Content (Join-Path $loc 'language.txt'))) } }
Check 'GUI1 no machine-wide key' (-not (Install-Loc 'HKLM:')) ''
Get-Process 'Genshin Map Overlay' -ErrorAction SilentlyContinue | Stop-Process -Force
Uninstall-User

# Scenario 2: seeded all-users copy, GUI => prompt, click No
Write-Host "=== GUI 2: all-users copy present"
$guidKey = (Get-Content shots\guid.txt).Trim()
$fake = 'C:\Program Files\Genshin Map Overlay'
New-Item "HKLM:\Software\$guidKey" -Force | Out-Null
New-ItemProperty "HKLM:\Software\$guidKey" -Name InstallLocation -Value $fake -PropertyType String -Force | Out-Null
$proc = Start-Process -FilePath $exe -PassThru
$win = Find-Win 'Setup' 30
if ($win) {
  Start-Sleep -Milliseconds 800
  Shot 'gui2-prompt'
  Dump $win 'prompt'
  Write-Host ("  clicked: " + (Click-Button $win '^No$'))
}
$proc.WaitForExit(30000) | Out-Null
Write-Host "exit code after No: $($proc.ExitCode)"
Check 'GUI2 prompt declined: exit 3' ($proc.ExitCode -eq 3) "exit=$($proc.ExitCode)"
Check 'GUI2 nothing installed per-user' (-not (Install-Loc 'HKCU:')) ''
Remove-Item "HKLM:\Software\$guidKey" -Recurse -Force -ErrorAction SilentlyContinue
if ($script:failed) { exit 1 }
