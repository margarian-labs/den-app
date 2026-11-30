// Memory, idle CPU and tab switch time with the real page and N real Haiku sessions.
// Needs a `measure` build (cargo build --release --features measure) and a PC nobody is using.
// Env: DEN_EXE (the exe), DEN_OUT (scratch and results), N (default 5).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from '../spikes/den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = process.env.DEN_EXE ?? path.join(ROOT, 'target', 'release', 'den.exe');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'tests', 'measure', 'out');
const N = Number(process.env.N ?? 5);
const ROUNDS = 3;
const WORK = path.join(OUT, 'work');
const HOME = path.join(OUT, 'den-home');
fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(HOME, { recursive: true });
const settings = path.join(OUT, 'settings-real.json');
fs.writeFileSync(settings, JSON.stringify({ remoteControlAtStartup: false }) + '\n');
fs.writeFileSync(path.join(HOME, 'den.json'), JSON.stringify({ options: { claudeArgs: ['--model', 'haiku', '--settings', settings] } }));
process.chdir(WORK);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { process: den, page, stop } = await startDen({
  exe: EXE,
  port: Number(process.env.DEN_PORT ?? 9341),
  env: { DEN_HOME: HOME, CLAUDE_TITLE_GEN: '1' },
  userDataFolder: path.join(OUT, 'profile'),
});

const screen = `[...document.querySelectorAll('.den-term-host:not(.den-term-hidden) .xterm-rows > div')].map(d => d.textContent).join('\\n')`;
const enter = () => page.key('Enter', 'Enter', 13, { text: '\r' });
const tabCount = () => page.evaluate(`document.querySelectorAll('.v17t-tab').length`);

async function startSession(i) {
  await page.evaluate(`(document.querySelector('.v17lg-btn-p') ?? document.querySelector('.v17t-new'))?.click()`);
  await page.waitFor(`!!document.querySelector('.v17n-page textarea')`, { timeoutMs: 10_000 });
  await page.evaluate(`document.querySelector('.v17n-page textarea').focus()`);
  await page.type('Reply with the single word ok.');
  await enter();
  await page.waitFor(`document.querySelectorAll('.v17t-tab').length === ${i + 1}`, { timeoutMs: 15_000 });
}

async function waitDone(i) {
  const end = Date.now() + 120_000;
  let trusted = false;
  while (Date.now() < end) {
    const title = await page.evaluate(`document.querySelectorAll('.v17t-tab')[${i}]?.getAttribute('title') ?? ''`);
    if (/- done$/.test(title.trim())) return;
    if (!trusted) {
      const text = await page.evaluate(screen);
      if (/trust/i.test(text) && /folder/i.test(text)) {
        await page.evaluate(`document.querySelector('.den-term-host:not(.den-term-hidden) textarea')?.focus()`);
        await enter();
        trusted = true;
      }
    }
    await sleep(500);
  }
  throw new Error(`session ${i}: not done within 120 s`);
}

const switchOnce = (i) =>
  page.evaluate(`new Promise((done) => {
    const t0 = performance.now();
    document.querySelectorAll('.v17t-tab')[${i}].click();
    let frames = 0;
    const tick = () => {
      frames++;
      const host = document.querySelector('.den-term-host:not(.den-term-hidden)');
      const rows = host && host.querySelector('.xterm-rows');
      const visible = host && host.getBoundingClientRect().width > 0;
      if (frames >= 2 && visible && rows && rows.textContent.trim().length > 0) done(Math.round((performance.now() - t0) * 10) / 10);
      else if (performance.now() - t0 > 5000) done(null);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })`);

const result = { n: N, sessions: [], switchMs: [], errors: [] };
try {
  await page.waitFor('window.denReady === true', { timeoutMs: 20_000 });
  for (let i = 0; i < N; i++) {
    try {
      await startSession(i);
      await waitDone(i);
      result.sessions.push({ index: i, ok: true });
    } catch (error) {
      result.sessions.push({ index: i, ok: false, error: String(error.message ?? error) });
      await page.screenshot(path.join(OUT, `real-ui-fail-${i}.png`)).catch(() => {});
    }
  }
  const tabs = await tabCount();
  result.tabs = tabs;
  for (let round = 0; round < ROUNDS; round++) {
    for (let i = 0; i < tabs; i++) {
      result.switchMs.push(await switchOnce((i + 1) % tabs));
      await sleep(400);
    }
  }
  const timed = result.switchMs.filter((v) => v !== null).sort((a, b) => a - b);
  result.switchMedianMs = timed.length ? timed[Math.floor(timed.length / 2)] : null;
  result.switchMaxMs = timed.length ? timed[timed.length - 1] : null;
  result.switchMissed = result.switchMs.length - timed.length;

  await sleep(60_000);
  const treeOut = path.join(OUT, `real-ui-tree-${N}.json`);
  const ps = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'tests', 'measure', 'tree.ps1'), '-Root', String(den.pid), '-Window', '60', '-Out', treeOut], { encoding: 'utf8' });
  if (ps.status !== 0) throw new Error('tree.ps1 failed: ' + ps.stderr);
  result.tree = JSON.parse(fs.readFileSync(treeOut, 'utf8').replace(/^﻿/, ''));
  await page.screenshot(path.join(OUT, `real-ui-${N}.png`));
} catch (error) {
  result.errors.push(String(error.message ?? error));
} finally {
  await stop();
  spawnSync('taskkill', ['/T', '/F', '/PID', String(den.pid)], { stdio: 'ignore' });
  const { tree, ...summary } = result;
  fs.writeFileSync(path.join(OUT, `real-ui-${N}.json`), JSON.stringify(result, null, 1) + '\n');
  console.log(JSON.stringify({ ...summary, groups: tree?.groups }, null, 1));
}
