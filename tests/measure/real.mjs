// Spike 5 with real sessions: memory, idle CPU and switch time with N real Claude Code sessions.
// Needs a `measure` build (cargo build --release --features measure) and a PC nobody is using.
// Env: DEN_EXE (the exe), DEN_WORK (a scratch folder the sessions start in), DEN_OUT (results), N (default 5).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from '../spikes/den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = process.env.DEN_EXE ?? path.join(ROOT, 'target', 'release', 'den.exe');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'tests', 'measure', 'out');
const WORK = process.env.DEN_WORK;
const N = Number(process.env.N ?? 5);
const ROUNDS = 3;
if (!WORK) throw new Error('set DEN_WORK to a scratch folder for the sessions');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(WORK, { recursive: true });
const settings = path.join(OUT, 'settings-real.json');
fs.writeFileSync(settings, JSON.stringify({ remoteControlAtStartup: false }) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { process: den, page, stop } = await startDen({
  exe: EXE,
  port: Number(process.env.DEN_PORT ?? 9341),
  env: { DEN_DEV: '1', CLAUDE_TITLE_GEN: '1' },
  page: 'dev/index.html',
  userDataFolder: path.join(OUT, 'profile'),
});

const screen = () => page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')`);
const rows = () => page.evaluate(`[...document.querySelectorAll('.term-row .info')].map((e) => e.textContent)`);
const focus = () => page.evaluate(`document.querySelector('.xterm-helper-textarea').focus()`);
const enter = () => page.key('Enter', 'Enter', 13, { text: '\r' });
const selectRow = (i) => page.evaluate(`document.querySelectorAll('.term-row')[${i}].click()`);

async function until(what, test, timeoutMs) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const text = await screen();
    if (test(text)) return text;
    if (Date.now() > end) throw new Error(`timeout: ${what}`);
    await sleep(200);
  }
}

async function launch(count) {
  await page.evaluate(`(() => {
    const [program, args, cwd, cols, rows] = document.querySelectorAll('.launch input');
    program.value = ''; args.value = ${JSON.stringify(`--model haiku --permission-mode default --settings ${settings}`)};
    cwd.value = ${JSON.stringify(WORK)}; cols.value = 120; rows.value = 30;
    document.querySelector('.launch button').click();
  })()`);
  await page.waitFor(`document.querySelectorAll('.term-row').length === ${count}`, { timeoutMs: 20_000 });
}

async function ready(i) {
  await selectRow(i);
  const first = await until('first screen', (t) => /trust|❯/.test(t) && t.trim().length > 40, 60_000);
  if (/trust/i.test(first)) {
    await focus();
    await enter();
  }
  await until('prompt', (t) => /❯/.test(t) && !/trust this folder/i.test(t), 60_000);
  await sleep(1500);
  await focus();
  await page.type('Reply with the single word ok.');
  await sleep(300);
  await enter();
  const end = Date.now() + 90_000;
  while (Date.now() < end) {
    const info = (await rows())[i] ?? '';
    if (/ done\b/.test(info)) return;
    await sleep(500);
  }
  throw new Error(`session ${i}: no answer within 90 s`);
}

const switchOnce = (i) =>
  page.evaluate(`new Promise((done) => {
    const t0 = performance.now();
    document.querySelectorAll('.term-row')[${i}].click();
    const tick = () => {
      const text = [...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent).join('\\n');
      if (/❯/.test(text)) done(Math.round((performance.now() - t0) * 10) / 10);
      else if (performance.now() - t0 > 5000) done(null);
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  })`);

const result = { n: N, sessions: [], switchMs: [], errors: [] };
try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  for (let i = 0; i < N; i++) {
    await launch(i + 1);
    try {
      await ready(i);
      result.sessions.push({ index: i, ok: true });
    } catch (error) {
      result.sessions.push({ index: i, ok: false, error: String(error.message ?? error) });
      await page.screenshot(path.join(OUT, `real-fail-${i}.png`));
    }
  }
  for (let round = 0; round < ROUNDS; round++) {
    for (let i = 0; i < N; i++) {
      const target = (i + 1) % N;
      result.switchMs.push(await switchOnce(target));
      await sleep(400);
    }
  }
  const timed = result.switchMs.filter((v) => v !== null).sort((a, b) => a - b);
  result.switchMedianMs = timed.length ? timed[Math.floor(timed.length / 2)] : null;
  result.switchMaxMs = timed.length ? timed[timed.length - 1] : null;
  result.switchMissed = result.switchMs.length - timed.length;

  await sleep(60_000);
  const treeOut = path.join(OUT, `real-tree-${N}.json`);
  const ps = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'tests', 'measure', 'tree.ps1'), '-Root', String(den.pid), '-Window', '60', '-Out', treeOut], { encoding: 'utf8' });
  if (ps.status !== 0) throw new Error('tree.ps1 failed: ' + ps.stderr);
  result.tree = JSON.parse(fs.readFileSync(treeOut, 'utf8').replace(/^﻿/, ''));
  await page.screenshot(path.join(OUT, `real-${N}.png`));
} catch (error) {
  result.errors.push(String(error.message ?? error));
} finally {
  for (let id = 1; id <= N; id++) await page.evaluate(`window.__TAURI__.core.invoke('terminal_kill', { id: ${id} })`).catch(() => {});
  await sleep(1500);
  await stop();
  const { tree, ...summary } = result;
  fs.writeFileSync(path.join(OUT, `real-${N}.json`), JSON.stringify(result, null, 1) + '\n');
  console.log(JSON.stringify({ ...summary, groups: tree?.groups }, null, 1));
}
