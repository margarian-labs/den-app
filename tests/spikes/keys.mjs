import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from './den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = process.env.DEN_EXE ?? path.join(ROOT, 'target', 'debug', 'den.exe');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'target-oc', 'keys', 'out');
const KEYS = path.join(ROOT, 'target-oc', 'keys');
const WORK = path.join(KEYS, 'work');
const SETTINGS = path.join(KEYS, 'settings.json');
const BACKUP = path.join(KEYS, 'settings-backup.json');
const STATUS = path.join(KEYS, 'status.jsonl');
const HOOKS = path.join(KEYS, 'hooks.jsonl');
const USER_SETTINGS = path.join(process.env.USERPROFILE, '.claude', 'settings.json');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(WORK, { recursive: true });

const CTRL = 2;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const readLines = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : []);
fs.copyFileSync(USER_SETTINGS, BACKUP);
const results = { originalHash: sha(BACKUP), guards: [], cases: [] };
process.on('exit', () => {
  if (sha(USER_SETTINGS) !== results.originalHash) fs.copyFileSync(BACKUP, USER_SETTINGS);
});

function diffKeys(before, after) {
  const parts = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = JSON.stringify(before[key]);
    const b = JSON.stringify(after[key]);
    if (a === b) continue;
    parts.push(/model|effort/i.test(key) ? `${key}: ${a} -> ${b}` : `${key}: changed`);
  }
  return parts.join('; ') || 'none';
}

function guard(where) {
  const now = sha(USER_SETTINGS);
  const entry = { where, hash: now, changed: now !== results.originalHash, restored: null, diff: null };
  if (entry.changed) {
    const changed = fs.readFileSync(USER_SETTINGS, 'utf8');
    fs.writeFileSync(path.join(OUT, `settings-changed-${results.guards.length + 1}.json`), changed);
    entry.diff = diffKeys(JSON.parse(fs.readFileSync(BACKUP, 'utf8')), JSON.parse(changed));
    fs.copyFileSync(BACKUP, USER_SETTINGS);
    entry.restored = sha(USER_SETTINGS) === results.originalHash;
  }
  results.guards.push(entry);
  console.log('GUARD', where, entry.changed ? `CHANGED (restored ${entry.restored}) ${entry.diff}` : 'unchanged');
}

const sessionArgs = `--model haiku --permission-mode default --settings ${SETTINGS}`;
const { page, stop } = await startDen({ exe: EXE, port: 9346, env: { DEN_DEV: '1' }, page: 'dev/index.html', userDataFolder: path.join(OUT, 'profile-keys') });

const screen = () => page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')`);
const shot = (name) => page.screenshot(path.join(OUT, `${name}.png`));
const dump = async (name) => {
  const text = await screen();
  fs.writeFileSync(path.join(OUT, `${name}.txt`), text);
  await shot(name);
  return text;
};

async function until(what, test, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const text = await screen();
    if (test(text)) return text;
    if (Date.now() > end) throw new Error(`timeout: ${what}\n--- screen\n${text}`);
    await sleep(150);
  }
}

const focus = () => page.evaluate(`document.querySelector('.xterm-helper-textarea').focus()`);
const type = async (text) => { await focus(); await page.type(text); };
const enter = () => page.key('Enter', 'Enter', 13, { text: '\r' });
const escape = () => page.key('Escape', 'Escape', 27);
const ctrl = (letter) => page.key(letter, 'Key' + letter.toUpperCase(), letter.toUpperCase().charCodeAt(0), { modifiers: CTRL });
const backspace = async (n) => { for (let i = 0; i < n; i++) await page.key('Backspace', 'Backspace', 8); };
const arrow = async (key, keyCode, n = 1) => { for (let i = 0; i < n; i++) await page.key(key, key, keyCode); };
const paste = (text) =>
  page.evaluate(`(() => { const data = new DataTransfer(); data.setData('text/plain', ${JSON.stringify(text)}); document.querySelector('.xterm-helper-textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); })()`);

const selectRow = (index) => page.evaluate(`document.querySelectorAll('.term-row')[${index}].click()`);
const rowInfo = (index) => page.evaluate(`document.querySelectorAll('.term-row .info')[${index}]?.textContent ?? ''`);
const rowCount = () => page.evaluate(`document.querySelectorAll('.term-row').length`);
const promptLine = async () => (await screen()).split('\n').filter((l) => l.startsWith('❯')).at(-1) ?? '';
const isPromptEmpty = (line) => {
  const rest = line.replace('❯', '').trim();
  return rest === '' || /^Try ".+"$/.test(rest);
};
const clearPrompt = async () => { await focus(); await ctrl('u'); await sleep(400); await focus(); };

async function reachPrompt(label, timeoutMs = 150_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const text = await screen();
    if (/Make auto mode your default/.test(text)) {
      await shot(`${label}-auto-mode`);
      await page.key('ArrowDown', 'ArrowDown', 40);
      await sleep(300);
      await enter();
      await sleep(1500);
      guard(`${label} auto-mode dialog answered (No)`);
      continue;
    }
    if (/trust this folder/i.test(text)) {
      await shot(`${label}-trust`);
      await enter();
      await sleep(1500);
      continue;
    }
    if (/^❯/m.test(text)) {
      await sleep(2500);
      return;
    }
    if (Date.now() > end) throw new Error(`${label}: no prompt\n--- screen\n${text}`);
    await sleep(500);
  }
}

let statusSeen = readLines(STATUS).length;
let hooksSeen = readLines(HOOKS).length;
function takeStatus() {
  const lines = readLines(STATUS).slice(statusSeen).map((line) => JSON.parse(line));
  statusSeen += lines.length;
  return lines;
}
function takeHooks(...events) {
  const lines = readLines(HOOKS).slice(hooksSeen).map((line) => JSON.parse(line));
  hooksSeen += lines.length;
  return events.length > 0 ? lines.filter((h) => events.includes(h.event)) : lines;
}
const stopCount = () => readLines(HOOKS).filter((l) => l.includes('"event":"Stop"')).length;
async function waitForStop(before, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  while (stopCount() === before) {
    if (Date.now() > end) throw new Error('no Stop hook');
    await sleep(300);
  }
}

async function launch(label) {
  const before = await rowCount();
  await page.evaluate(`(() => { const [program, args, cwd, cols, rows] = document.querySelectorAll('.launch input'); program.value = ''; args.value = ${JSON.stringify(sessionArgs)}; cwd.value = ${JSON.stringify(WORK)}; cols.value = 120; rows.value = 30; document.querySelector('.launch button').click(); })()`);
  await page.waitFor(`document.querySelectorAll('.term-row').length === ${before + 1}`, { timeoutMs: 20_000 });
  await selectRow(before);
  await page.waitFor(`document.querySelector('.xterm-rows') !== null`, { timeoutMs: 20_000 });
  await reachPrompt(label);
  await dump(`${label}-prompt`);
  return before;
}

const cases = [
  { id: 'a', keys: 'abc', events: ['text'], send: () => type('abc') },
  { id: 'b', keys: 'abc, Backspace x3', events: ['text', 'backspace'], send: async () => { await type('abc'); await backspace(3); } },
  { id: 'c', keys: 'abc, Ctrl+U', events: ['text', 'ctrl+u'], send: async () => { await type('abc'); await ctrl('u'); } },
  { id: 'd', keys: 'abc, Ctrl+C', events: ['text', 'ctrl+c'], send: async () => { await type('abc'); await ctrl('c'); } },
  { id: 'e', keys: 'Up arrow', events: ['up'], send: () => arrow('ArrowUp', 38) },
  { id: 'f', keys: 'abc, Esc', events: ['text', 'esc'], send: async () => { await type('abc'); await escape(); } },
  { id: 'g', keys: 'bracketed paste "hello"', events: ['paste'], send: () => paste('hello') },
  { id: 'h', keys: 'abc, Enter', events: ['text', 'enter'], send: async () => { await type('abc'); await sleep(300); await enter(); } },
  { id: 'i', keys: 'Left arrow x3', events: ['left'], send: () => arrow('ArrowLeft', 37, 3) },
  { id: 'j', keys: '/ (menu), Esc', events: ['text', 'esc'], send: async () => { await type('/'); await sleep(700); await escape(); } },
];
const guessFor = (events) => {
  let set = false;
  for (const e of events) {
    if (e === 'text' || e === 'paste') set = true;
    if (e === 'enter' || e === 'ctrl+u' || e === 'ctrl+c') set = false;
  }
  return set;
};

try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  await page.evaluate('window.denCapture = []');
  const aIndex = await launch('A');
  const bIndex = await launch('B');

  await selectRow(aIndex);
  await sleep(800);
  const spike11 = {};
  await type('/model sonnet');
  await sleep(400);
  await enter();
  await sleep(3000);
  spike11.modelScreen = (await dump('A-model-sonnet')).split('\n').filter((l) => /Set model|Kept model/.test(l));
  spike11.modelStatus = takeStatus().map((s) => ({ model: s.model, effort: s.effort }));
  spike11.modelHeader = (await screen()).split('\n').find((l) => /Haiku|Sonnet|Opus|Fable/.test(l)) ?? '';
  await clearPrompt();
  guard('after /model sonnet');

  await type('/effort low');
  await sleep(400);
  await enter();
  await sleep(3000);
  spike11.effortScreen = (await dump('A-effort-low')).split('\n').filter((l) => /Set effort/.test(l));
  spike11.effortStatus = takeStatus().map((s) => ({ model: s.model, effort: s.effort }));
  spike11.effortFooter = (await screen()).split('\n').find((l) => /effort/.test(l) && /low|high|medium|xhigh|max/i.test(l)) ?? '';
  await clearPrompt();
  guard('after /effort low');

  const stopsBefore = stopCount();
  await type('Reply with the single word one');
  await sleep(400);
  await enter();
  await until('the reply', (t) => /●\s*one\b/i.test(t), 120_000);
  await waitForStop(stopsBefore);
  await sleep(2500);
  await dump('A-turn');
  spike11.turnStatus = takeStatus().map((s) => ({ model: s.model, effort: s.effort }));
  const turnHooks = takeHooks('UserPromptSubmit', 'Stop');
  spike11.submitInput = turnHooks.find((h) => h.event === 'UserPromptSubmit')?.input ?? null;
  spike11.stopInput = turnHooks.filter((h) => h.event === 'Stop').at(-1)?.input ?? null;
  results.spike11 = spike11;
  await clearPrompt();

  await selectRow(bIndex);
  await sleep(800);
  await type('/model');
  await sleep(400);
  await enter();
  await sleep(2500);
  const picker = await dump('B-model-picker');
  const pickerLines = picker.split('\n');
  const from = pickerLines.findIndex((l) => /Select model/.test(l));
  const spike17 = { picker: from >= 0 ? pickerLines.slice(from - 1, from + 13) : pickerLines.slice(-16) };
  await escape();
  await sleep(1500);
  spike17.afterEsc = (await dump('B-model-picker-esc')).split('\n').filter((l) => /Kept model|Sonnet|Haiku/.test(l)).slice(-3);
  await clearPrompt();
  guard('after B /model picker (Esc, no choice)');
  const help = fs.readFileSync(path.join(KEYS, 'help.txt'), 'utf8').split('\n');
  const configHelp = fs.readFileSync(path.join(KEYS, 'config-help.txt'), 'utf8');
  spike17.helpModel = help.slice(133, 138);
  spike17.helpEffort = help.slice(84, 87);
  spike17.configHelpIsRootHelp = configHelp.trimStart().startsWith('Usage: claude [options] [command] [prompt]');
  spike17.configCommandExists = /^\s+config\b/m.test(help.join('\n').split('Commands:')[1] ?? '');
  results.spike17 = spike17;

  let aRow = aIndex;
  for (const c of cases) {
    if (/exited/.test(await rowInfo(aRow))) aRow = await launch(`A-again-${c.id}`);
    await selectRow(aRow);
    await sleep(600);
    await clearPrompt();
    const mark = await page.evaluate('window.denCapture.length');
    await c.send();
    await sleep(500);
    const line = await promptLine();
    const row = {
      case: c.id,
      keys: c.keys,
      guess: guessFor(c.events),
      promptLine: line,
      promptLineEmpty: isPromptEmpty(line),
    };
    if (c.id === 'g') {
      const bytes = Buffer.concat((await page.evaluate(`window.denCapture.slice(${mark}).filter((c) => c[0] === 'in').map((c) => c[2])`)).map((b) => Buffer.from(b)));
      row.sent = JSON.stringify(bytes.toString('latin1'));
    }
    if (/exited/.test(await rowInfo(aRow))) row.exited = true;
    results.cases.push(row);
    console.log('CASE', c.id, JSON.stringify({ guess: row.guess, promptLine: row.promptLine, promptLineEmpty: row.promptLineEmpty }));
    if (c.id === 'h') {
      const before = stopCount();
      await waitForStop(before);
      await sleep(2000);
      results.caseHStopModel = takeHooks('Stop').at(-1)?.input?.model ?? null;
      await dump('A-case-h');
    }
  }
  results.matches = results.cases.filter((c) => c.guess === !c.promptLineEmpty).length;
  console.log('MATCHES', results.matches, 'of', results.cases.length);

  await selectRow(aRow);
  await sleep(800);
  await clearPrompt();
  await type('/exit');
  await sleep(900);
  await enter();
  await page.waitFor(`/exited/.test(document.querySelectorAll('.term-row .info')[${aRow}].textContent)`, { timeoutMs: 30_000 });
  results.exitA = await rowInfo(aRow);

  await selectRow(bIndex);
  await sleep(800);
  await clearPrompt();
  await type('/exit');
  await sleep(900);
  await enter();
  await page.waitFor(`/exited/.test(document.querySelectorAll('.term-row .info')[${bIndex}].textContent)`, { timeoutMs: 30_000 });
  results.exitB = await rowInfo(bIndex);
  await dump('exited');
} finally {
  await stop();
  guard('at the end');
  fs.writeFileSync(path.join(OUT, 'keys.json'), JSON.stringify(results, null, 1) + '\n');
  console.log('SETTINGS FINAL OK', sha(USER_SETTINGS) === results.originalHash);
}
