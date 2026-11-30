import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from './den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TARGET = process.env.DEN_TARGET ?? path.join(ROOT, 'target', 'debug');
const FAKE = process.env.FAKE_CLAUDE ?? path.join(TARGET, 'fake-claude.exe');
const EXE = process.env.DEN_EXE ?? path.join(TARGET, 'den.exe');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'tests', 'spikes', 'out');
const which = process.argv[2] ?? 'all';
fs.mkdirSync(OUT, { recursive: true });

const results = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function processes(pid) {
  const script = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, CommandLine; $ids = [System.Collections.Generic.HashSet[int]]::new(); [void]$ids.Add(${pid}); do { $n = $ids.Count; foreach ($p in $all) { if ($ids.Contains([int]$p.ParentProcessId)) { [void]$ids.Add([int]$p.ProcessId) } } } while ($ids.Count -ne $n); $mem = @{}; Get-CimInstance Win32_PerfRawData_PerfProc_Process | ForEach-Object { $mem[[int]$_.IDProcess] = $_.WorkingSetPrivate }; $all | Where-Object { $ids.Contains([int]$_.ProcessId) } | ForEach-Object { $kind = if ($_.CommandLine -match '--type=([\\w-]+)') { $Matches[1] } else { '' }; [pscustomobject]@{ pid = [int]$_.ProcessId; name = $_.Name; kind = $kind; mb = [math]::Round($mem[[int]$_.ProcessId] / 1MB, 1) } } | ConvertTo-Json -Compress -AsArray`;
  return JSON.parse(spawnSync('pwsh', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).stdout || '[]');
}

const DEN = /^(den|msedgewebview2)\.exe$/;
const denMemory = (pid) => {
  const list = processes(pid).filter((p) => DEN.test(p.name));
  return Math.round(list.reduce((sum, p) => sum + p.mb, 0) * 10) / 10;
};

async function launch(page, { program = FAKE, args = '', cwd = 'C:\\', env = '' } = {}) {
  await page.evaluate(`(() => {
    const [program, args, cwd, cols, rows] = document.querySelectorAll('.launch input');
    const set = (el, v) => { el.value = v; };
    set(program, ${JSON.stringify(program)}); set(args, ${JSON.stringify(args)}); set(cwd, ${JSON.stringify(cwd)});
    document.querySelector('.launch textarea').value = ${JSON.stringify(env)};
    document.querySelector('.launch button').click();
  })()`);
  await page.waitFor(`document.querySelectorAll('.term-row').length > 0`);
}

const rowTexts = (page) => page.evaluate(`[...document.querySelectorAll('.term-row .info')].map((e) => e.textContent)`);
const sendText = (page, text) => page.evaluate(`(() => { const i = document.querySelector('.send-box input'); i.value = ${JSON.stringify(text)}; document.querySelector('.send-box button').click(); })()`);

async function flood(page, pid) {
  const before = denMemory(pid);
  const start = Date.now();
  await launch(page, { args: `flood ${process.env.FLOOD_MB ?? 100}` });
  let peak = before;
  let last = '';
  while (Date.now() - start < 180_000) {
    await sleep(1000);
    peak = Math.max(peak, denMemory(pid));
    last = (await rowTexts(page)).at(-1);
    if (/exited/.test(last)) break;
  }
  const seconds = (Date.now() - start) / 1000;
  const after = denMemory(pid);
  await sleep(20_000);
  const settled = processes(pid);
  await page.send('HeapProfiler.collectGarbage');
  await sleep(3000);
  results.flood = { seconds, row: last, memoryBeforeMB: before, memoryPeakMB: peak, memoryAfterMB: after, settled, collectedMB: denMemory(pid), heap: await page.send('Runtime.getHeapUsage') };
  console.log(JSON.stringify(results.flood));
}

async function ctrlC(page) {
  await launch(page, { args: 'flood-forever' });
  await sleep(3000);
  const start = Date.now();
  await sendText(page, '\\x03');
  let row = '';
  while (Date.now() - start < 20_000) {
    row = (await rowTexts(page)).at(-1);
    if (/exited/.test(row)) break;
    await sleep(50);
  }
  results.ctrlC = { seconds: (Date.now() - start) / 1000, row };
  console.log(JSON.stringify(results.ctrlC));
}

async function six(page, pid) {
  const start = Date.now();
  for (let i = 0; i < 6; i++) await launch(page, { args: 'flood 20' });
  let peak = 0;
  while (Date.now() - start < 240_000) {
    await sleep(1000);
    peak = Math.max(peak, denMemory(pid));
    const rows = await rowTexts(page);
    if (rows.filter((r) => /exited/.test(r)).length >= rows.length && rows.length >= 6) break;
  }
  const rows = await rowTexts(page);
  results.six = { seconds: (Date.now() - start) / 1000, memoryPeakMB: peak, rows };
  console.log(JSON.stringify(results.six));
}

function cpuSeconds(pid) {
  const tree = processes(pid).filter((p) => DEN.test(p.name));
  const ids = tree.map((p) => p.pid).join(',');
  const out = spawnSync('pwsh', ['-NoProfile', '-Command', `Get-Process -Id ${ids} -ErrorAction SilentlyContinue | ForEach-Object { "$($_.Id) $($_.TotalProcessorTime.TotalSeconds)" }`], { encoding: 'utf8' }).stdout;
  const byPid = new Map(out.trim().split(/\r?\n/).map((l) => l.split(' ').map(Number)));
  const sum = (test) => tree.filter(test).reduce((s, p) => s + (byPid.get(p.pid) ?? 0), 0);
  const kinds = {};
  for (const p of tree) kinds[p.kind || p.name] = (kinds[p.kind || p.name] ?? 0) + (byPid.get(p.pid) ?? 0);
  return { den: sum((p) => p.name === 'den.exe'), view: sum((p) => p.name !== 'den.exe'), kinds };
}

async function cpuOver(pid, seconds) {
  const a = cpuSeconds(pid);
  const start = Date.now();
  await sleep(seconds * 1000);
  const b = cpuSeconds(pid);
  const wall = (Date.now() - start) / 1000;
  const pct = (x, y) => Math.round(((y - x) / wall) * 1000) / 10;
  const kinds = Object.fromEntries(Object.keys(b.kinds).map((k) => [k, pct(a.kinds[k] ?? 0, b.kinds[k])]));
  return { denPercentOneCore: pct(a.den, b.den), viewPercentOneCore: pct(a.view, b.view), kinds, seconds: wall };
}

async function cpu(page, pid) {
  if (process.env.PAUSE_LOG) await page.evaluate(`document.querySelector('.log-toolbar input[type=checkbox]').click()`);
  for (let i = 0; i < 6; i++) await launch(page, { args: 'trickle 40 45' });
  await sleep(5000);
  const streaming = await cpuOver(pid, 20);
  const streamingMB = denMemory(pid);
  while ((await rowTexts(page)).some((r) => /running/.test(r))) await sleep(1000);
  await sleep(5000);
  const idle = await cpuOver(pid, 30);
  results.cpu = { streaming, streamingMB, idle, idleMB: denMemory(pid), sessions: await rowTexts(page) };
  console.log(JSON.stringify(results.cpu));
}

const KEYS = [
  ['Esc', 'Escape', 'Escape', 27, 0],
  ['Enter', 'Enter', 'Enter', 13, 0, '\r'],
  ['Shift+Enter', 'Enter', 'Enter', 13, 8],
  ['Ctrl+Enter', 'Enter', 'Enter', 13, 2],
  ['Alt+Enter', 'Enter', 'Enter', 13, 1],
  ['Alt+V', 'v', 'KeyV', 86, 1, 'v'],
  ['Ctrl+X', 'x', 'KeyX', 88, 2],
  ['Ctrl+K', 'k', 'KeyK', 75, 2],
  ['Ctrl+/', '/', 'Slash', 191, 2],
  ['Ctrl+C', 'c', 'KeyC', 67, 2],
  ['Ctrl+O', 'o', 'KeyO', 79, 2],
  ['Ctrl+G', 'g', 'KeyG', 71, 2],
  ['Ctrl+R', 'r', 'KeyR', 82, 2],
  ['Ctrl+T', 't', 'KeyT', 84, 2],
  ['Ctrl+S', 's', 'KeyS', 83, 2],
  ['Ctrl+U', 'u', 'KeyU', 85, 2],
  ['Ctrl+Y', 'y', 'KeyY', 89, 2],
  ['Ctrl+V', 'v', 'KeyV', 86, 2],
  ['Shift+Tab', 'Tab', 'Tab', 9, 8],
  ['Tab', 'Tab', 'Tab', 9, 0],
  ['Up', 'ArrowUp', 'ArrowUp', 38, 0],
  ['Ctrl+Left', 'ArrowLeft', 'ArrowLeft', 37, 2],
  ['Home', 'Home', 'Home', 36, 0],
  ['PageUp', 'PageUp', 'PageUp', 33, 0],
  ['F1', 'F1', 'F1', 112, 0],
  ['Backspace', 'Backspace', 'Backspace', 8, 0],
  ['Ctrl+Backspace', 'Backspace', 'Backspace', 8, 2],
  ['Delete', 'Delete', 'Delete', 46, 0],
];

async function keys(page) {
  const log = path.join(OUT, 'keys-window.log');
  fs.rmSync(log, { force: true });
  await launch(page, { args: `echo-bytes ${log}` });
  await page.waitFor(`document.querySelector('.xterm-rows')?.textContent.includes('READY')`, { timeoutMs: 15_000 });
  await page.evaluate(`document.querySelector('.xterm-helper-textarea').focus()`);
  const rows = [];
  for (const [label, key, code, keyCode, modifiers, text] of KEYS) {
    const before = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).length : 0;
    await page.key(key, code, keyCode, { modifiers, text });
    await sleep(350);
    const lines = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [];
    rows.push([label, lines.slice(before).map((l) => l.split(' ').slice(1).join('')).join(' ') || '(nothing)']);
  }
  results.keys = Object.fromEntries(rows);
  for (const [label, hex] of rows) console.log(label.padEnd(16), hex);
}

const { process: proc, page, stop } = await startDen({ exe: EXE, env: { DEN_DEV: '1' }, page: 'dev/index.html', userDataFolder: path.join(OUT, 'profile') });
try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  if (which === 'all' || which === 'flood') await flood(page, proc.pid);
  if (which === 'all' || which === 'ctrlc') await ctrlC(page);
  if (which === 'all' || which === 'six') await six(page, proc.pid);
  if (which === 'all' || which === 'cpu') await cpu(page, proc.pid);
  if (which === 'keys') await keys(page);
  await page.screenshot(path.join(OUT, 'window.png'));
} finally {
  await stop();
  fs.writeFileSync(path.join(OUT, 'window.json'), JSON.stringify(results, null, 1) + '\n');
}
