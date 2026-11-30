// Records every hook message Den receives during three real Claude Code turns and writes the raw
// log to <scratch>/hooks-raw.jsonl. Clean it with scrub-hooks.mjs.
import fs from 'node:fs';
import path from 'node:path';
import { startDen } from './den-driver.mjs';

const EXE = process.env.DEN_EXE;
if (!EXE) throw new Error('set DEN_EXE to a debug den.exe');
const PORT = Number(process.env.DEN_PORT ?? 9361);
const SCRATCH = process.env.DEN_SCRATCH;
if (!SCRATCH) throw new Error('set DEN_SCRATCH to a scratch folder');
const WORK = path.join(SCRATCH, 'work');
const RAW = path.join(SCRATCH, 'hooks-raw.jsonl');
const SETTINGS = path.join(SCRATCH, 'settings.json');
const OUT = path.join(SCRATCH, 'shots');

fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(RAW, { force: true });
fs.writeFileSync(path.join(WORK, 'README.md'), '');
fs.writeFileSync(
  SETTINGS,
  JSON.stringify({ tui: 'fullscreen', remoteControlAtStartup: false, env: { CLAUDE_CODE_ENABLE_TODO_TOOLS: '1' } }) + '\n',
);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = { turns: [] };

const { page, stop } = await startDen({
  exe: EXE,
  port: PORT,
  env: { DEN_DEV: '1', CLAUDE_TITLE_GEN: '1', DEN_HOOK_LOG: RAW },
  page: 'dev/index.html',
  userDataFolder: path.join(SCRATCH, 'profile'),
});

const screen = () => page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')`);
const shot = (name) => page.screenshot(path.join(OUT, name + '.png'));
const focus = () => page.evaluate(`document.querySelector('.xterm-helper-textarea').focus()`);
const type = async (text) => { await focus(); await page.type(text); };
const enter = () => page.key('Enter', 'Enter', 13, { text: '\r' });
const escape = () => page.key('Escape', 'Escape', 27);
const lastRow = () => page.evaluate(`[...document.querySelectorAll('.term-row .info')].at(-1)?.textContent ?? ''`);

async function reachPrompt() {
  const end = Date.now() + 150_000;
  for (;;) {
    const text = await screen();
    if (/Quick safety check/i.test(text)) {
      await shot('trust');
      await focus();
      await enter();
      await sleep(2000);
      continue;
    }
    if (/external CLAUDE\.md file imports/i.test(text)) {
      await shot('imports');
      await focus();
      await enter();
      await sleep(2000);
      continue;
    }
    if (/Make auto mode your default/i.test(text)) {
      await shot('auto-mode');
      await focus();
      await escape();
      await sleep(2000);
      continue;
    }
    if (/❯/.test(text) && !/trust this folder/i.test(text)) {
      await sleep(2500);
      return text;
    }
    if (Date.now() > end) throw new Error(`no prompt\n--- screen\n${text}`);
    await sleep(400);
  }
}

async function turn(prompt, marker) {
  const start = Date.now();
  await type(prompt);
  await sleep(300);
  await enter();
  const pattern = new RegExp(`●\\s*${marker}\\b`);
  const end = start + 180_000;
  let dialogs = 0;
  for (;;) {
    const text = await screen();
    const row = await lastRow();
    if (pattern.test(text) && / (done|idle)/.test(row)) break;
    if (/Do you want to/i.test(text)) {
      dialogs++;
      if (dialogs === 1) await shot(`dialog-${marker}`);
      await focus();
      await enter();
      await sleep(600);
    } else {
      await sleep(250);
    }
    if (Date.now() > end) throw new Error(`timeout: the answer ${marker}\n--- screen\n${text}`);
  }
  await sleep(1500);
  await shot(`turn-${marker}`);
  return { marker, seconds: Math.round((Date.now() - start) / 1000), dialogs };
}

try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  const args = `--model haiku --permission-mode acceptEdits --settings ${SETTINGS}`;
  await page.evaluate(`(() => {
    const [program, args2, cwd, cols, rows] = document.querySelectorAll('.launch input');
    program.value = ''; args2.value = ${JSON.stringify(args)}; cwd.value = ${JSON.stringify(WORK)};
    cols.value = 120; rows.value = 30;
    document.querySelector('.launch button').click();
  })()`);
  await page.waitFor(`document.querySelector('.xterm-rows') !== null`, { timeoutMs: 20_000 });
  await reachPrompt();
  await shot('prompt');

  results.turns.push(await turn(
    'Use the TaskCreate tool to create a plan of three tasks: write notes.txt, add a second line to it, reply DONE1. Then do them in order, marking each task in_progress before and completed after with TaskUpdate. Use Write for the file and Edit for the second line. Finish with exactly DONE1.',
    'DONE1',
  ));

  results.turns.push(await turn(
    'Use the Agent tool to start one subagent (subagent_type Explore) that lists the files in this folder and reports them. Then reply exactly DONE2.',
    'DONE2',
  ));

  results.turns.push(await turn(
    'Run the shell command "echo den" with the Bash tool, then reply exactly DONE3.',
    'DONE3',
  ));

  await sleep(1000);
  await type('/exit');
  await sleep(900);
  await enter();
  const row = await page.waitFor(`/exited/.test(document.querySelector('.term-row .info')?.textContent ?? '') && document.querySelector('.term-row .info').textContent`, { timeoutMs: 20_000 });
  results.exitRow = row;
  results.ok = true;
} catch (error) {
  results.ok = false;
  results.error = String(error.message ?? error);
  await shot('fail').catch(() => {});
} finally {
  await stop();
  const raw = fs.existsSync(RAW) ? fs.readFileSync(RAW, 'utf8').split('\n').filter(Boolean) : [];
  results.hookLines = raw.length;
  results.events = raw.map((line) => JSON.parse(line).event);
  fs.writeFileSync(path.join(SCRATCH, 'record-summary.json'), JSON.stringify(results, null, 1) + '\n');
  console.log(JSON.stringify(results, null, 1));
}
