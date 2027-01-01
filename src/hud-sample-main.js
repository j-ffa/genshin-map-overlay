// TEST BUILD ONLY (branch test/hud-sampler, never for main or a release): the main-process half of the corner pictures.
// - gameInFront(): is the game the window in front, and does it start at the top-left of the captured screen? Asked through
//   PowerShell (GetForegroundWindow); on any doubt the answer is NO, and then no picture is kept.
// - save(): writes a picture into the folder hud-samples of the data folder, at most 80 files (the oldest go first).
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const GAME_PROCESSES = /^(GenshinImpact|YuanShen)$/i;

const SCRIPT = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public struct GmoRect { public int Left, Top, Right, Bottom; }
public class GmoFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern int GetWindowThreadProcessId(IntPtr h, out int p);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, ref GmoRect r);
}
"@
$h = [GmoFg]::GetForegroundWindow()
$p = 0
[void][GmoFg]::GetWindowThreadProcessId($h, [ref]$p)
$r = New-Object GmoRect
[void][GmoFg]::GetWindowRect($h, [ref]$r)
$name = (Get-Process -Id $p -ErrorAction Stop).ProcessName
"$name|$($r.Left)|$($r.Top)|$($r.Right)|$($r.Bottom)"
`;

// "GenshinImpact|0|0|2560|1440" → { name, left, top, right, bottom } or null
function parseForeground(stdout) {
  const m = /^\s*([^|\r\n]+)\|(-?\d+)\|(-?\d+)\|(-?\d+)\|(-?\d+)\s*$/.exec(String(stdout || ''));
  if (!m) return null;
  return { name: m[1], left: +m[2], top: +m[3], right: +m[4], bottom: +m[5] };
}

// info from parseForeground, display = { x, y, width, height } (Electron: DIP) and scale (its scaleFactor). True only for the game,
// with its window covering the screen that is captured (the corner of a frame is the corner of the game only then)
function isGameInFront(info, display, scale = 1) {
  if (!info || !GAME_PROCESSES.test(info.name) || !display) return false;
  const near = (a, ...wanted) => wanted.some((b) => Math.abs(a - b) <= 8);
  const sf = scale > 0 ? scale : 1;
  const width = info.right - info.left;
  const height = info.bottom - info.top;
  return near(info.left, display.x, display.x * sf)
    && near(info.top, display.y, display.y * sf)
    && width >= Math.min(display.width, display.width * sf) - 16
    && height >= Math.min(display.height, display.height * sf) - 16;
}

function foreground(timeoutMs = 4000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve({ info: null, error: 'not windows' });
      return;
    }
    const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded], {
      windowsHide: true,
      timeout: timeoutMs,
      encoding: 'utf8',
    }, (err, stdout, stderr) => {
      if (err) resolve({ info: null, error: String((stderr || err.message || err)).trim().slice(0, 200) });
      else resolve({ info: parseForeground(stdout), error: null });
    });
  });
}

const NAME = /^hud-[\w-]{1,30}-\d{10,15}\.png$/;
const KEEP = 80;

function save(dir, name, bytes) {
  if (typeof name !== 'string' || !NAME.test(name) || !bytes || bytes.length > 2e6) return false;
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), Buffer.from(bytes));
  const stamp = (f) => Number((f.match(/-(\d{10,15})\.png$/) || [])[1]) || 0;
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.png')).sort((a, b) => stamp(a) - stamp(b));
  for (const old of files.slice(0, Math.max(0, files.length - KEEP))) fs.unlinkSync(path.join(dir, old));
  return true;
}

module.exports = { parseForeground, isGameInFront, foreground, save, SCRIPT };
