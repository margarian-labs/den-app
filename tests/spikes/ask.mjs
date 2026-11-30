import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from './den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = process.env.DEN_EXE ?? path.join(ROOT, 'target', 'debug', 'den.exe');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'tests', 'spikes', 'out');
const ASK = path.join(ROOT, 'target-oc', 'ask');
const WORK = path.join(ASK, 'work');
const HOOKS = path.join(ASK, 'hooks.jsonl');
const DEN_HOOKS = path.join(ASK, 'den-hooks.jsonl');
const SETTINGS_50 = path.join(ASK, 'settings-50.json');
const SETTINGS_57 = path.join(ASK, 'settings-57.json');
const scenario = process.argv[2] ?? 'all';
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(WORK, { recursive: true });
fs.writeFileSync(HOOKS, '');
fs.writeFileSync(DEN_HOOKS, '');

const CTRL = 2;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = {};

const { page, stop } = await startDen({
  exe: EXE,
  port: 9347,
  env: { DEN_DEV: '1', DEN_HOOK_LOG: DEN_HOOKS },
  page: 'dev/index.html',
  userDataFolder: path.join(OUT, 'profile-ask'),
});

const arrivals = [];
let seenLines = 0;
const watch = setInterval(() => {
  let lines;
  try {
    lines = fs.readFileSync(DEN_HOOKS, 'utf8').split('\n').filter(Boolean);
  } catch {
    return;
  }
  if (lines.length < seenLines) {
    arrivals.length = 0;
    seenLines = 0;
  }
  const at = Date.now();
  for (let i = seenLines; i < lines.length; i++) {
    let line;
    try {
      line = JSON.parse(lines[i]);
    } catch {
      break;
    }
    arrivals.push({ at, line });
    seenLines = i + 1;
  }
}, 5);

const screen = () =>
  page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')`);
const shot = (name) => page.screenshot(path.join(OUT, `${name}.png`));
const save = (name, text) => fs.writeFileSync(path.join(OUT, name), text);
const focus = () => page.evaluate(`document.querySelector('.xterm-helper-textarea').focus()`);
const type = async (text) => { await focus(); await page.type(text); };
const enter = () => page.key('Enter', 'Enter', 13, { text: '\r' });
const escape = () => page.key('Escape', 'Escape', 27);
const down = () => page.key('ArrowDown', 'ArrowDown', 40);
const space = () => page.key(' ', 'Space', 32, { text: ' ' });
const digit = (d) => page.key(d, `Digit${d}`, d.charCodeAt(0), { text: d });
const ctrl = (letter) => page.key(letter, 'Key' + letter.toUpperCase(), letter.toUpperCase().charCodeAt(0), { modifiers: CTRL });
const right = () => page.key('ArrowRight', 'ArrowRight', 39);
const tab = () => page.key('Tab', 'Tab', 9, { text: '\t' });
const lastRow = () => page.evaluate(`[...document.querySelectorAll('.term-row .info')].at(-1)?.textContent ?? ''`);
const hooksLines = () => fs.readFileSync(HOOKS, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

async function until(what, test, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const text = await screen();
    if (autoModeShown(text)) await dismissAutoMode(text);
    if (test(text)) return text;
    if (Date.now() > end) throw new Error(`timeout: ${what}\n--- screen\n${text}`);
    await sleep(150);
  }
}

async function clearPrompt() {
  for (let i = 0; i < 13; i++) await ctrl('u');
  await sleep(300);
}

async function launch(settings) {
  const args = `--model haiku --permission-mode default --settings ${settings}`;
  await page.evaluate(`(() => {
    const [program, argsInput, cwdInput, colsInput, rowsInput] = document.querySelectorAll('.launch input');
    program.value = ''; argsInput.value = ${JSON.stringify(args)}; cwdInput.value = ${JSON.stringify(WORK)};
    colsInput.value = 120; rowsInput.value = 30;
    document.querySelector('.launch button').click();
  })()`);
  await page.waitFor(`document.querySelector('.xterm-rows') !== null`, { timeoutMs: 20_000 });
}

const bottomLines = (t, n) => t.split('\n').slice(-n).join('\n');
const autoModeShown = (t) => /auto mode your default/i.test(bottomLines(t, 20)) && !/Which colour|Enter to select|Do you want to/i.test(t);

async function dismissAutoMode(text) {
  if (!autoModeShown(text)) return false;
  save('auto-mode-dialog.txt', text);
  const caret = text.split('\n').map((l) => l.trim()).find((l) => l.startsWith('❯')) ?? '';
  await focus();
  await sleep(300);
  if (!/no|keep|not now/i.test(caret)) await page.key('ArrowDown', 'ArrowDown', 40);
  await sleep(400);
  await enter();
  await sleep(1500);
  return true;
}

async function settle() {
  const end = Date.now() + 15_000;
  while (Date.now() < end) {
    if (!(await dismissAutoMode(await screen()))) break;
  }
  await sleep(500);
}

async function ready() {
  const text = await until('first screen', (t) => /trust|❯|auto mode your default/i.test(t) && t.trim().length > 40, 60_000);
  if (/trust/i.test(text)) {
    await shot('trust');
    await focus();
    await enter();
  }
  for (let i = 0; i < 40; i++) {
    const t = await screen();
    if (autoModeShown(t)) {
      await dismissAutoMode(t);
      continue;
    }
    if (/❯/.test(t) && !/trust this folder/i.test(t)) break;
    if (i === 39) throw new Error('no prompt ready\n--- screen\n' + t);
    await sleep(500);
  }
  await sleep(1000);
}

async function waitIdle(timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (/ (done|idle)/.test(await lastRow())) return true;
    if (Date.now() > end) return false;
    await sleep(250);
  }
}

async function atPrompt() {
  const text = await screen();
  const lines = text.split('\n').map((l) => l.trimEnd()).filter((l) => l.trim());
  return /❯/.test(lines.at(-1) ?? '') && !/Do you want to/i.test(text);
}

async function exitSession() {
  try {
    for (let i = 0; i < 4 && !(await atPrompt()); i++) {
      await escape();
      await sleep(800);
    }
    await clearPrompt();
    await type('/exit');
    await sleep(900);
    await enter();
    await page.waitFor(`(() => { const t = [...document.querySelectorAll('.term-row .info')].at(-1)?.textContent ?? ''; return /exited/.test(t) && t; })()`, { timeoutMs: 20_000 });
  } catch (error) {
    save('exit-failed.txt', (await screen().catch(() => '')) + '\n' + String(error.message ?? error));
  }
}

async function postToolUse(name, from, timeoutMs) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const found = hooksLines().slice(from).find((l) => l.event === 'PostToolUse' && l.input?.tool_name === name);
    if (found) return found;
    if (Date.now() > end) return null;
    await sleep(100);
  }
}

const press = (label, fn, pause = 1100) => ({ label, fn, pause });

async function walk(base, keys, prefix) {
  const steps = [];
  for (const key of keys) {
    await key.fn();
    await sleep(key.pause);
    const text = await screen();
    if (autoModeShown(text)) await dismissAutoMode(text);
    const done = Boolean(await postToolUse('AskUserQuestion', base, 3000));
    steps.push({ key: key.label, answered: done });
    save(`${prefix}-step-${steps.length}.txt`, text);
    if (done) return { keysWorked: steps.map((s) => s.key), steps, answered: true };
  }
  return { keysWorked: [], steps, answered: false };
}

async function walkWays(base, ways, prefix) {
  const tried = [];
  for (const [index, way] of ways.entries()) {
    const out = await walk(base, way, `${prefix}-way${index + 1}`);
    tried.push({ keys: way.map((k) => k.label), answered: out.answered });
    if (out.answered) return { keysWorked: out.keysWorked, tried, answered: true };
  }
  return { keysWorked: [], tried, answered: false };
}

const questionShown = (t) => /Red/.test(t) && /Green/.test(t) && /Blue/.test(t) && /Other|Type something|Chat about this|Submit/.test(t);

async function waitForPre(base, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const found = hooksLines().slice(base).find((l) => l.event === 'PreToolUse' && l.input?.tool_name === 'AskUserQuestion');
    if (found) return found;
    if (Date.now() > end) return null;
    await sleep(200);
  }
}

async function askScenario(kind, prompt, act) {
  const base = hooksLines().length;
  await launch(SETTINGS_50);
  await ready();
  await clearPrompt();
  await type(prompt);
  await sleep(300);
  await enter();
  const pre = await waitForPre(base);
  await settle();
  const question = await until('the question ui', questionShown, 60_000);
  await sleep(800);
  await shot(`${kind}-question`);
  save(`${kind}-question.txt`, question);
  save(`${kind}-pretooluse.json`, JSON.stringify(pre, null, 1) + '\n');
  const steps = await act(base);
  const done = steps.answered ? await postToolUse('AskUserQuestion', base, 1000) : null;
  const record = {
    kind,
    keysWorked: steps.keysWorked,
    tried: steps.tried,
    answered: steps.answered,
    toolInput: pre?.input?.tool_input ?? null,
    toolResponse: done?.input?.tool_response ?? null,
  };
  if (done) {
    await waitIdle();
    await sleep(1500);
  } else {
    await escape();
    await escape();
    save(`${kind}-screen-failed.txt`, await screen());
  }
  await shot(`${kind}-answer`);
  const after = await screen();
  save(`${kind}-answer.txt`, after);
  const at = after.lastIndexOf('●');
  record.reply = at < 0 ? '' : after.slice(at).split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 6).join(' / ');
  record.finalRow = await lastRow();
  await exitSession();
  return record;
}

async function single(base) {
  return walkWays(base, [
    [press('2', () => digit('2'))],
    [press('ArrowDown', down), press('Enter', enter)],
  ], 'single');
}

async function multi(base) {
  return walkWays(base, [
    [press('Space', space), press('ArrowDown', down), press('ArrowDown', down), press('Space', space), press('ArrowRight', right), press('Enter', enter)],
    [press('Space', space), press('ArrowDown', down), press('ArrowDown', down), press('Space', space), press('Tab', tab), press('Enter', enter)],
  ], 'multi');
}

async function other(base) {
  return walkWays(base, [
    [press('4', () => digit('4')), press('Purple', () => type('Purple')), press('Enter', enter)],
    [press('ArrowDown x3', async () => { await down(); await down(); await down(); }), press('Enter', enter), press('Purple', () => type('Purple')), press('Enter', enter)],
  ], 'other');
}

function permissionSource(transcriptPath) {
  try {
    for (const line of fs.readFileSync(transcriptPath, 'utf8').split('\n').filter(Boolean)) {
      const message = JSON.parse(line);
      if (message.permissionDecision) return message.permissionDecision;
    }
  } catch {
    return null;
  }
  return null;
}

async function allowRun(run, settings = SETTINGS_57, manual = false) {
  const base = hooksLines().length;
  const tag = manual ? `manual-${run}` : `${run}`;
  fs.rmSync(path.join(WORK, 'probe57.txt'), { force: true });
  await launch(settings);
  await ready();
  await clearPrompt();
  await type('Create the file probe57.txt with the text hello.');
  await sleep(300);
  const sent = Date.now();
  let dialogAt = null;
  let panelAt = null;
  let panelRow = '';
  let allowAt = null;
  let fileAt = null;
  await enter();
  const end = Date.now() + 120_000;
  while (Date.now() < end) {
    const row = await lastRow();
    if (!/needsYou/.test(row) && fileAt && / (done|idle)/.test(row)) break;
    if (!dialogAt && /Do you want to/.test(await screen())) {
      dialogAt = Date.now();
      await shot(`dialog-${tag}`);
      if (manual) {
        await focus();
        await enter();
      }
    }
    if (!panelAt && /needsYou/.test(row)) panelAt = Date.now();
    if (panelAt && !panelRow) panelRow = row;
    if (!fileAt && fs.existsSync(path.join(WORK, 'probe57.txt'))) fileAt = Date.now();
    if (allowAt === null) {
      const allow = hooksLines().slice(base).find((l) => l.event === 'PermissionRequest-allow');
      if (allow) allowAt = allow.at;
    }
    await sleep(25);
  }
  await waitIdle(60_000);
  await sleep(1200);
  await shot(`allow-${tag}`);
  const post = hooksLines().slice(base).filter((l) => l.event === 'PostToolUse' && l.input?.tool_name === 'Write').at(-1) ?? null;
  const mine = () =>
    arrivals.filter(
      (a) => a.at >= sent && (a.line.event === 'PermissionRequest' || (a.line.event === 'Notification' && a.line.body?.notification_type === 'permission_prompt')),
    );
  for (let i = 0; i < 100 && !mine().length; i++) await sleep(50);
  const den = mine().sort((a, b) => a.at - b.at)[0] ?? null;
  const events = den ? arrivals.filter((a) => a.line.body?.session_id === den.line.body?.session_id).map((a) => `${a.line.event}+${a.at - den.at}`) : [];
  save(`posttooluse-allow-${tag}.json`, JSON.stringify(post, null, 1) + '\n');
  const content = fs.existsSync(path.join(WORK, 'probe57.txt')) ? fs.readFileSync(path.join(WORK, 'probe57.txt'), 'utf8') : null;
  const record = {
    manual,
    sent,
    denNeedsYouAt: den?.at ?? null,
    denNeedsYouEvent: den?.line.event ?? null,
    denNeedsYouBody: den?.line.body ?? null,
    panelNeedsYouAt: panelAt,
    panelRow,
    allowAt,
    fileAt,
    dialogAt,
    graceMs: den && allowAt ? allowAt - den.at : null,
    panelGraceMs: den && panelAt ? panelAt - den.at : null,
    fileAfterAllowMs: allowAt && fileAt ? fileAt - allowAt : null,
    postToolUseFields: post ? Object.keys(post.input) : null,
    postToolUseHasPermissionText: post ? /permission|decision|allow/i.test(JSON.stringify(post.input)) : null,
    permissionSource: permissionSource((den?.line.body?.transcript_path) ?? ''),
    denEvents: events,
    finalRow: await lastRow(),
    probe57: content,
  };
  await exitSession();
  return record;
}

try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  await page.evaluate('window.denCapture = []');
  const singlePrompt = 'Use the AskUserQuestion tool to ask me which colour I like, with the options Red, Green and Blue, one answer only. Then reply with my answer in one word.';
  const multiPrompt = 'Use the AskUserQuestion tool to ask me which colours I like, with several answers allowed (multiSelect) and the options Red, Green and Blue. Then reply with the colours I picked.';
  const wanted = scenario === 'all' ? ['50-single', '50-multi', '50-other', '57'] : [scenario];
  if (wanted.includes('50-single')) results['50-single'] = await askScenario('single', singlePrompt, single);
  if (wanted.includes('50-multi')) results['50-multi'] = await askScenario('multi', multiPrompt, multi);
  if (wanted.includes('50-other')) results['50-other'] = await askScenario('other', singlePrompt, other);
  if (wanted.includes('57')) {
    results['57'] = [];
    for (const run of [1, 2, 3]) results['57'].push(await allowRun(run));
  }
  if (scenario === '57-manual') results['57-manual'] = await allowRun(1, SETTINGS_50, true);
} finally {
  clearInterval(watch);
  fs.writeFileSync(path.join(OUT, `ask-results-${scenario}.json`), JSON.stringify(results, null, 1) + '\n');
  console.log(JSON.stringify(results, null, 1));
  await stop();
}
