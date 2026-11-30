import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attach } from '../cdp.mjs';
import { startDen } from './den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const TARGET = process.env.DEN_TARGET ?? path.join(ROOT, 'target', 'debug');
const EXE = process.env.DEN_EXE ?? path.join(TARGET, 'den.exe');
const FAKE = path.join(TARGET, 'fake-claude.exe');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'tests', 'spikes', 'out');
const PORT = 9334;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = {};

function viewProcess(denPid, kind) {
  const script = `Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" | Select-Object ProcessId, ParentProcessId, CommandLine | ConvertTo-Json -Compress -AsArray`;
  const all = JSON.parse(spawnSync('pwsh', ['-NoProfile', '-Command', script], { encoding: 'utf8' }).stdout || '[]');
  const browser = all.find((p) => p.ParentProcessId === denPid && !/--type=/.test(p.CommandLine));
  if (kind === 'browser') return browser?.ProcessId;
  return all.find((p) => p.ParentProcessId === browser?.ProcessId && /--type=renderer/.test(p.CommandLine))?.ProcessId;
}

async function state(page) {
  await page.waitFor(`document.querySelectorAll('.term-row').length >= 2`, { timeoutMs: 20_000 });
  const rows = await page.evaluate(`[...document.querySelectorAll('.term-row .info')].map((e) => e.textContent)`);
  await page.evaluate(`document.querySelectorAll('.term-row')[0].click()`);
  await page.waitFor(`/F0\\d{7}/.test(document.querySelector('.xterm-rows')?.textContent ?? '')`, { timeoutMs: 15_000 });
  const lines = await page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent).filter((t) => /F0\\d{7}/.test(t)).length`);
  return { rows, linesShown: lines };
}

const { process: proc, page: first, stop } = await startDen({ exe: EXE, port: PORT, env: { DEN_DEV: '1' }, page: 'dev/index.html', userDataFolder: path.join(OUT, 'profile-crash') });
let page = first;
try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  for (let i = 0; i < 2; i++) {
    await page.evaluate(`(() => {
      const [program, args, cwd] = document.querySelectorAll('.launch input');
      program.value = ${JSON.stringify(FAKE)}; args.value = 'trickle 5 600'; cwd.value = 'C:\\\\';
      document.querySelector('.launch button').click();
    })()`);
    await sleep(500);
  }
  results.before = await state(page);

  for (const kind of ['renderer', 'browser']) {
    const pid = viewProcess(proc.pid, kind);
    if (!pid) throw new Error('no ' + kind + ' process');
    const start = Date.now();
    spawnSync('taskkill', ['/F', '/PID', String(pid)], { stdio: 'ignore' });
    await page.close().catch(() => {});
    await sleep(1500);
    page = await attach(PORT, { match: 'dev/index.html', timeoutMs: 30_000 });
    const after = await state(page);
    results[kind] = { ...after, secondsToBack: (Date.now() - start) / 1000, denAlive: proc.exitCode === null };
    await page.screenshot(path.join(OUT, `crash-${kind}.png`));
  }
} catch (error) {
  results.error = String(error.message ?? error);
} finally {
  console.log(JSON.stringify(results, null, 1));
  fs.writeFileSync(path.join(OUT, 'crash.json'), JSON.stringify(results, null, 1) + '\n');
  await page.close().catch(() => {});
  spawnSync('taskkill', ['/T', '/F', '/PID', String(proc.pid)], { stdio: 'ignore' });
  await stop().catch(() => {});
}
