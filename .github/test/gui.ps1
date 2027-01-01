. "$PSScriptRoot\common.ps1"
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -TypeDefinition @'
using System; using System.Text; using System.Runtime.InteropServices; using System.Collections.Generic;
public class W {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr parent, EnumProc p, IntPtr l);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr h);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessageTimeout(IntPtr h, int msg, IntPtr w, StringBuilder l, int flags, int timeout, out IntPtr result);
  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr h, int msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, int msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, R, B; }
  public static string Text(IntPtr h) { var s = new StringBuilder(2048); IntPtr r; SendMessageTimeout(h, 0x000D, (IntPtr)2048, s, 2, 1000, out r); return s.ToString(); }
  public static string Cls(IntPtr h) { var s = new StringBuilder(256); GetClassName(h, s, 256); return s.ToString(); }
  public static List<IntPtr> Children(IntPtr p) { var l = new List<IntPtr>(); EnumChildWindows(p, (h, x) => { l.Add(h); return true; }, IntPtr.Zero); return l; }
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint dx, uint dy, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern IntPtr GetParent(IntPtr h);
  public static void Click(IntPtr h) { RECT r; GetWindowRect(h, out r); SetCursorPos((r.L + r.R) / 2, (r.T + r.B) / 2); System.Threading.Thread.Sleep(150); mouse_event(2, 0, 0, 0, UIntPtr.Zero); mouse_event(4, 0, 0, 0, UIntPtr.Zero); }
  public static List<IntPtr> AllTops() { var l = new List<IntPtr>(); EnumWindows((h, x) => { if (IsWindowVisible(h)) l.Add(h); return true; }, IntPtr.Zero); return l; }
  public static uint Pid(IntPtr h) { uint p; GetWindowThreadProcessId(h, out p); return p; }
  public static List<IntPtr> Tops(uint pid) { var l = new List<IntPtr>(); EnumWindows((h, x) => { uint p; GetWindowThreadProcessId(h, out p); if (p == pid && IsWindowVisible(h)) l.Add(h); return true; }, IntPtr.Zero); return l; }
}
'@

function Shot($name, $h) {
  $r = New-Object W+RECT
  [W]::GetWindowRect($h, [ref]$r) | Out-Null
  $w = $r.R - $r.L; $hh = $r.B - $r.T
  if ($w -le 0 -or $hh -le 0) { return }
  $bmp = New-Object System.Drawing.Bitmap $w, $hh
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.CopyFromScreen($r.L, $r.T, 0, 0, (New-Object System.Drawing.Size $w, $hh))
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
  Write-Host "SHOT-BEGIN $name"
  $b64 = [Convert]::ToBase64String($ms.ToArray())
  for ($i = 0; $i -lt $b64.Length; $i += 200) { Write-Host ("SHOT " + $b64.Substring($i, [Math]::Min(200, $b64.Length - $i))) }
  Write-Host "SHOT-END $name"
}
function Dump($h, $label) {
  Write-Host "--- $label | title: '$([W]::Text($h))'"
  foreach ($c in [W]::Children($h)) {
    if (-not [W]::IsWindowVisible($c)) { continue }
    $t = [W]::Text($c) -replace "`r?`n", ' / '
    Write-Host ("  [{0}] '{1}' enabled={2}" -f [W]::Cls($c), $t, [W]::IsWindowEnabled($c))
  }
}
function Click-Button($h, $pattern) {
  foreach ($c in [W]::Children($h)) {
    if ([W]::Cls($c) -ne 'Button' -or -not [W]::IsWindowVisible($c) -or -not [W]::IsWindowEnabled($c)) { continue }
    $n = [W]::Text($c) -replace '&', ''
    if ($n -match $pattern) { [W]::PostMessage($c, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null; return $n }
  }
  return $null
}
function Find-Button($h, $pattern) {
  foreach ($c in [W]::Children($h)) {
    if ([W]::Cls($c) -ne 'Button' -or -not [W]::IsWindowVisible($c) -or -not [W]::IsWindowEnabled($c)) { continue }
    $n = [W]::Text($c) -replace '&', ''
    if ($n -match $pattern) { return $c }
  }
  return $null
}
function Press($h, $btn, $method) {
  switch ($method) {
    0 { [W]::PostMessage($btn, 0x00F5, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null }
    1 { [W]::PostMessage($h, 0x0111, [IntPtr]1, $btn) | Out-Null }
    2 { [W]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 300; [System.Windows.Forms.SendKeys]::SendWait('{ENTER}') }
    3 { [W]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 300; [W]::Click($btn) }
  }
}
function Uncheck-Run($h) {
  foreach ($c in [W]::Children($h)) {
    if ([W]::Cls($c) -eq 'Button' -and [W]::IsWindowVisible($c) -and ([W]::Text($c) -match 'Run ')) {
      [W]::PostMessage($c, 0x00F1, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null
    }
  }
}
function Drive($proc, $tag, $buttonPattern, $maxSteps) {
  $last = ''; $method = 0; $prevClickState = ''
  for ($i = 1; $i -le $maxSteps; $i++) {
    Start-Sleep -Milliseconds 1500
    if ($proc.HasExited) { Write-Host "installer exited ($($proc.ExitCode))"; return }
    $tops = [W]::Tops($proc.Id)
    if ($tops.Count -eq 0) { continue }
    $h = $tops[0]
    # skip identical consecutive states (waiting for the install to finish)
    $state = (([W]::Children($h) | Where-Object { [W]::IsWindowVisible($_) } | ForEach-Object { [W]::Text($_) + '|' + [W]::IsWindowEnabled($_) }) -join ';') + [W]::Text($h)
    if ($state -ne $last) {
      $last = $state
      Dump $h "$tag step $i"
      Shot ("{0}-step{1:00}" -f $tag, $i) $h
    }
    Uncheck-Run $h
    $btn = Find-Button $h $buttonPattern
    $clicked = $null
    if ($btn) {
      $clicked = [W]::Text($btn)
      # the same state twice in a row: the last method did nothing, try the next one
      if ($state -eq $prevClickState) { $method = ($method + 1) % 4 }
      $prevClickState = $state
      Write-Host "  clicking '$clicked' with method $method (iteration $i)"
      Press $h $btn $method
    }
    if ($clicked) {
      if ($i -ge 4 -and $i % 6 -eq 0) {
        Start-Sleep -Seconds 2
        Write-Host "  all visible top-level windows:"
        foreach ($t in [W]::AllTops()) {
          $tt = [W]::Text($t)
          if ($tt -or [W]::Cls($t) -match '32770') { Write-Host ("    pid={0} [{1}] '{2}'" -f [W]::Pid($t), [W]::Cls($t), $tt) }
        }
        Write-Host ("  installer windows: " + ([W]::Tops($proc.Id).Count) + ", exited=" + $proc.HasExited)
        Get-Process | Where-Object { $_.ProcessName -match 'Genshin|GenshinMapOverlay|Setup' } | ForEach-Object { Write-Host "    proc $($_.Id) $($_.ProcessName)" }
      }
    }
  }
}

# Scenario 1: fresh GUI install, pages in order
Write-Host "=== GUI 1: fresh install"
$proc = Start-Process -FilePath $exe -PassThru
Drive $proc 'gui1' '^(Next|Install|Finish)' 30
if (-not $proc.WaitForExit(30000)) { Write-Host 'installer still open, killing it'; $proc.Kill() }
$loc = Install-Loc 'HKCU:'
Check 'GUI1 per-user install done' ([bool]$loc) $loc
if ($loc) {
  $lt = Join-Path $loc 'language.txt'
  Check 'GUI1 language.txt written' (Test-Path $lt) ''
  if (Test-Path $lt) { Write-Host ("language.txt = " + (Get-Content $lt)) }
}
Check 'GUI1 no machine-wide key' (-not (Install-Loc 'HKLM:')) ''
Get-Process 'Genshin Map Overlay' -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2
$guidKey = 'c6c26de0-1452-5782-96df-c9b85870f4a1'
Write-Host "guid: $guidKey"
Uninstall-User

# Scenario 2: seeded all-users copy, GUI => prompt, click No
Write-Host "=== GUI 2: all-users copy present, answer No"
$fake = 'C:\Program Files\Genshin Map Overlay'
New-Item "HKLM:\Software\$guidKey" -Force | Out-Null
New-ItemProperty "HKLM:\Software\$guidKey" -Name InstallLocation -Value $fake -PropertyType String -Force | Out-Null
$proc = Start-Process -FilePath $exe -PassThru
Drive $proc 'gui2' '^No$' 8
if (-not $proc.WaitForExit(30000)) { Write-Host 'installer still open, killing it'; $proc.Kill() }
Check 'GUI2 answered No: exit 3' ($proc.ExitCode -eq 3) "exit=$($proc.ExitCode)"
Check 'GUI2 nothing installed per-user' (-not (Install-Loc 'HKCU:')) ''

# Scenario 3: same, answer Yes => installs for the user next to it
Write-Host "=== GUI 3: all-users copy present, answer Yes, then the normal pages"
$proc = Start-Process -FilePath $exe -PassThru
Drive $proc 'gui3' '^(Yes|Next|Install|Finish)' 30
if (-not $proc.WaitForExit(30000)) { Write-Host 'installer still open, killing it'; $proc.Kill() }
$loc = Install-Loc 'HKCU:'
Check 'GUI3 per-user install done' ([bool]$loc) $loc
Check 'GUI3 not in Program Files' ($loc -and -not $loc.StartsWith('C:\Program Files', 'OrdinalIgnoreCase')) $loc
Check 'GUI3 machine key untouched' ((Install-Loc 'HKLM:') -eq $fake) ''
Get-Process 'Genshin Map Overlay' -ErrorAction SilentlyContinue | Stop-Process -Force; Start-Sleep 2
Uninstall-User
Remove-Item "HKLM:\Software\$guidKey" -Recurse -Force -ErrorAction SilentlyContinue
if ($script:failed) { exit 1 }
