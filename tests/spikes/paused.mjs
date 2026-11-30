import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from './den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'target-oc', 'out');
fs.mkdirSync(OUT, { recursive: true });
const WIN = path.join(OUT, 'win.ps1');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const helper = String.raw`param(
  [Parameter(Mandatory = $true)][int]$ProcessId,
  [Parameter(Mandatory = $true)][ValidateSet('minimize', 'restore', 'hide', 'show')][string]$Action
)
Add-Type -Namespace Den -Name Win -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
[DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, System.Text.StringBuilder text, int count);
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
'@
# Den owns two top-level windows (the app's "Tauri Window" and tao's helper); MainWindowHandle
# can point at either one and reads zero while the window is hidden, so trust it only for the
# app's own class and otherwise enumerate the process's windows for that class.
$handle = [IntPtr]::Zero
$candidate = (Get-Process -Id $ProcessId).MainWindowHandle
if ($candidate -ne [IntPtr]::Zero) {
  $class = [System.Text.StringBuilder]::new(64)
  [void][Den.Win]::GetClassName($candidate, $class, 64)
  if ($class.ToString() -eq 'Tauri Window') { $handle = $candidate }
}
if ($handle -eq [IntPtr]::Zero) {
  $script:app = [IntPtr]::Zero
  $callback = [Den.Win+EnumWindowsProc]{
    param($hWnd, $lParam)
    [uint32]$owner = 0
    [void][Den.Win]::GetWindowThreadProcessId($hWnd, [ref]$owner)
    if ($owner -eq $ProcessId) {
      $class = [System.Text.StringBuilder]::new(64)
      [void][Den.Win]::GetClassName($hWnd, $class, 64)
      if ($class.ToString() -eq 'Tauri Window') { $script:app = $hWnd }
    }
    return $true
  }
  [void][Den.Win]::EnumWindows($callback, [IntPtr]::Zero)
  $handle = $script:app
}
if ($handle -eq [IntPtr]::Zero) {
  Write-Error ("no window handle for process " + $ProcessId)
  exit 1
}
$code = @{ minimize = 6; restore = 9; hide = 0; show = 5 }[$Action]
[void][Den.Win]::ShowWindow($handle, $code)
`;
fs.writeFileSync(WIN, helper);

const { process: proc, page, stop } = await startDen({
  exe: process.env.DEN_EXE ?? path.join(ROOT, 'target', 'debug', 'den.exe'),
  port: 9348,
  env: { DEN_DEV: '1' },
  page: 'dev/index.html',
  userDataFolder: path.join(OUT, 'profile-paused'),
});

const read = () =>
  Promise.race([
    page
      .evaluate(`(() => {
        const el = document.documentElement;
        const log = window.denWindowLog ?? [];
        return { state: el.dataset.denWindow ?? null, paused: el.classList.contains("den-paused"), n: log.length, last: log.at(-1) ?? null };
      })()`)
      .catch(() => 'stall'),
    sleep(1000).then(() => 'stall'),
  ]);

async function step(action, want) {
  const before = await read();
  const baseN = before === 'stall' ? null : before.n;
  const t0 = Date.now();
  const ran = spawnSync('pwsh', ['-NoProfile', '-File', WIN, '-ProcessId', String(proc.pid), '-Action', action], { encoding: 'utf8' });
  let stalled = false;
  for (;;) {
    const seen = await read();
    if (seen === 'stall') {
      stalled = true;
      // while the window is hidden reads may stall; the log is checked after showing it again
      if (want === false) break;
    } else {
      const grew = baseN === null ? true : seen.n > baseN;
      if (grew && seen.last && seen.last[1] === want && seen.state === (want ? 'shown' : 'hidden') && seen.paused === !want) {
        return { ok: true, ms: Date.now() - t0, helperStatus: ran.status };
      }
    }
    if (Date.now() - t0 >= 2000) break;
    await sleep(50);
  }
  return { ok: false, ms: Date.now() - t0, helperStatus: ran.status, stalled, baseN };
}

const results = {};
let initial = null;
let log = null;
try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  initial = await read();
  results.minimize = await step('minimize', false);
  results.restore = await step('restore', true);
  results.hide = await step('hide', false);
  results.show = await step('show', true);
  log = await page.evaluate('window.denWindowLog ?? []').catch(() => null);
  // If reads stalled while hidden, the log still shows whether the page flipped.
  const expected = [['minimize', false], ['restore', true], ['hide', false], ['show', true]];
  if (log) {
    expected.forEach(([name, want], i) => {
      if (results[name].ok) return;
      const entry = log[i];
      if (entry && entry[1] === want) {
        results[name].ok = true;
        results[name].fromLog = true;
        results[name].ms = null;
      }
    });
  }
} finally {
  await stop();
}

console.log('initial ' + JSON.stringify(initial));
console.log('log ' + JSON.stringify(log));
console.log('steps ' + JSON.stringify(results));
const out = {};
for (const name of ['minimize', 'restore', 'hide', 'show']) {
  const r = results[name];
  out[name] = { ok: r.ok, ms: r.ms ?? null };
}
fs.writeFileSync(path.join(OUT, 'paused.json'), JSON.stringify(out, null, 1) + '\n');
console.log(JSON.stringify(out));
