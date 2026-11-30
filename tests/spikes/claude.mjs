import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from './den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = process.env.DEN_EXE ?? path.join(ROOT, 'target', 'debug', 'den.exe');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'tests', 'spikes', 'out');
const WORK = process.env.DEN_WORK;
const tui = process.argv[2] ?? 'fullscreen';
if (!WORK) throw new Error('set DEN_WORK to a scratch folder for the session');
fs.mkdirSync(OUT, { recursive: true });
fs.mkdirSync(WORK, { recursive: true });

const CTRL = 2;
const SHIFT = 8;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = {};
const settings = path.join(OUT, `settings-${tui}.json`);
fs.writeFileSync(settings, JSON.stringify({ tui, remoteControlAtStartup: false }) + '\n');

const { page, stop } = await startDen({ exe: EXE, port: Number(process.env.DEN_PORT ?? 9333), env: { DEN_DEV: '1', CLAUDE_TITLE_GEN: '1', ...(process.env.DEN_HOOK_LOG ? { DEN_HOOK_LOG: process.env.DEN_HOOK_LOG } : {}) }, page: 'dev/index.html', userDataFolder: path.join(OUT, 'profile') });

const screen = () => page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')`);
const shot = (name) => page.screenshot(path.join(OUT, `${tui}-${name}.png`));
const captured = async (direction) =>
  Buffer.concat((await page.evaluate(`window.denCapture.filter((c) => c[0] === ${JSON.stringify(direction)}).map((c) => c[2])`)).map((b) => Buffer.from(b)));
const mark = () => page.evaluate('window.denCapture.length');
const since = async (from, direction) =>
  Buffer.concat((await page.evaluate(`window.denCapture.slice(${from}).filter((c) => c[0] === ${JSON.stringify(direction)}).map((c) => c[2])`)).map((b) => Buffer.from(b)));

async function until(what, test, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const text = await screen();
    if (test(text)) return text;
    if (Date.now() > end) throw new Error(`timeout: ${what}\n--- screen\n${text}`);
    await sleep(150);
  }
}

const suite = process.argv[3] ?? 'slice1';
const SUITES = {
  slice2: ['typing with stash', 'typing with kill and yank', 'allow by key', 'resume'],
  needs: ['question', 'plan approval', 'status reports'],
  multiline: ['several lines: kill and yank', 'several lines: kill until empty', 'several lines: stash'],
};
const BOTH = new Set(['start', 'exit']);
const inSuite = (name) => Object.values(SUITES).some((names) => names.includes(name));

async function check(name, run) {
  const wanted = suite === 'slice1' ? !inSuite(name) || name === 'status reports' : SUITES[suite].includes(name);
  if (!BOTH.has(name) && !wanted) return;
  try {
    results[name] = { ok: true, detail: (await run()) ?? '' };
  } catch (error) {
    results[name] = { ok: false, detail: String(error.message ?? error) };
    await shot('fail-' + name.replace(/\W+/g, '-'));
  }
  console.log(results[name].ok ? 'PASS' : 'FAIL', name, String(results[name].detail).split('\n')[0].slice(0, 300));
}

const focus = () => page.evaluate(`document.querySelector('.xterm-helper-textarea').focus()`);
const type = async (text) => { await focus(); await page.type(text); };
const enter = () => page.key('Enter', 'Enter', 13, { text: '\r' });
const shiftEnter = () => page.key('Enter', 'Enter', 13, { modifiers: SHIFT });
const escape = () => page.key('Escape', 'Escape', 27);
const ctrl = (letter) => page.key(letter, 'Key' + letter.toUpperCase(), letter.toUpperCase().charCodeAt(0), { modifiers: CTRL });
const shiftTab = () => page.key('Tab', 'Tab', 9, { modifiers: SHIFT });
const backspace = async (n) => { for (let i = 0; i < n; i++) await page.key('Backspace', 'Backspace', 8); };
const paste = (text) =>
  page.evaluate(`(() => { const data = new DataTransfer(); data.setData('text/plain', ${JSON.stringify(text)}); document.querySelector('.xterm-helper-textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true })); })()`);
async function clearPrompt() {
  await ctrl('u');
  for (let i = 0; i < 12; i++) await ctrl('u');
  await sleep(300);
}

try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  await page.evaluate('window.denCapture = []');
  const args = `--model haiku --permission-mode default --settings ${settings}`;
  await page.evaluate(`(() => {
    const [program, args, cwd, cols, rows] = document.querySelectorAll('.launch input');
    program.value = ''; args.value = ${JSON.stringify(args)}; cwd.value = ${JSON.stringify(WORK)};
    cols.value = 120; rows.value = 30;
    document.querySelector('.launch button').click();
  })()`);
  await page.waitFor(`document.querySelector('.xterm-rows') !== null`, { timeoutMs: 20_000 });

  await check('start', async () => {
    const text = await until('first screen', (t) => /trust|❯|>/.test(t) && t.trim().length > 40, 60_000);
    if (/trust/i.test(text)) {
      await shot('trust');
      await focus();
      await enter();
    }
    await until('prompt', (t) => /❯/.test(t) && !/trust this folder/i.test(t), 60_000);
    await sleep(3000);
    await shot('start');
  });

  await check('queries', async () => {
    const out = (await captured('out')).toString('latin1');
    const input = (await captured('in')).toString('latin1');
    const asked = [...out.matchAll(/\x1b\[[?>=]?[\d;]*(?:[cnq]|\$p)|\x1b\][\d;]*\?(?:\x07|\x1b\\)|\x1b\[\?u|\x1bP\+q[0-9A-Fa-f;]*\x1b\\/g)].map((m) => JSON.stringify(m[0]));
    const answered = [...input.matchAll(/\x1b(?:\[[?>=]?[\d;]*(?:[cnRuy]|\$y)|\][^\x07\x1b]*(?:\x07|\x1b\\)|P[^\x1b]*\x1b\\)/g)].map((m) => JSON.stringify(m[0]));
    return `asked through to the window ${asked.join(' ') || 'none'}; the window sent ${answered.join(' ') || 'none'}; modes set ${[...new Set([...out.matchAll(/\x1b\[\?[\d;]+[hl]/g)].map((m) => m[0].slice(1)))].join(' ')}`;
  });

  await check('renderer', async () => {
    const alternate = (await captured('out')).toString('latin1').includes('\x1b[?1049h');
    if (alternate !== (tui === 'fullscreen')) throw new Error('alternate screen: ' + alternate);
    return 'alternate screen ' + alternate;
  });

  await check('typing', async () => {
    await type('hello den');
    await until('typed text', (t) => t.includes('hello den'));
    const from = await mark();
    await backspace(3);
    await until('backspace', (t) => /hello\s/.test(t) && !t.includes('hello den'));
    const bytes = (await since(from, 'in')).toString('hex');
    await clearPrompt();
    return 'Backspace sends ' + bytes;
  });

  await check('shift+enter', async () => {
    await type('first line');
    const from = await mark();
    await shiftEnter();
    const bytes = (await since(from, 'in')).toString('hex');
    await type('second line');
    const text = await until('two lines', (t) => /first line\n.*second line/.test(t));
    await clearPrompt();
    return `sends ${bytes}; ` + text.split('\n').filter((l) => /line/.test(l)).join(' | ');
  });

  await check('paste', async () => {
    const from = await mark();
    await paste('pasted one\npasted two\npasted three');
    await until('pasted text', (t) => /pasted three|\[Pasted text/.test(t));
    const bytes = (await since(from, 'in')).toString('latin1');
    await shot('paste');
    await clearPrompt();
    if (!bytes.startsWith('\x1b[200~') || !bytes.endsWith('\x1b[201~')) throw new Error('not bracketed: ' + JSON.stringify(bytes));
    return JSON.stringify(bytes);
  });

  await check('big paste', async () => {
    const big = Array.from({ length: 2000 }, (_, i) => `line ${i} of a big paste`).join('\n');
    const from = await mark();
    await paste(big);
    await until('placeholder', (t) => /\[Pasted text #\d+ \+\d+ lines\]/.test(t), 30_000);
    const text = await screen();
    const length = (await since(from, 'in')).length;
    await clearPrompt();
    return `${length} bytes sent; ${text.match(/\[Pasted text[^\]]*\]/)[0]}`;
  });

  await check('turn', async () => {
    await type('Reply with a markdown list: the words ALPHA, BRAVO and CHARLIE, each in bold, and then a one-line python code block that prints DENMARKER. Nothing else.');
    await sleep(300);
    const start = Date.now();
    await enter();
    await until('answer', (t) => /CHARLIE[\s\S]*DENMARKER/.test(t.slice(t.lastIndexOf('●') >= 0 ? t.lastIndexOf('●') : 0)), 90_000);
    await sleep(4000);
    await shot('turn');
    return `${((Date.now() - start) / 1000).toFixed(1)} s`;
  });

  await check('colours', async () => {
    const styles = await page.evaluate(`(() => { const set = new Set(); for (const s of document.querySelectorAll('.xterm-rows span')) { if (s.textContent.trim()) set.add(getComputedStyle(s).color); } return [...set]; })()`);
    const bold = await page.evaluate(`document.querySelectorAll('.xterm-rows .xterm-bold').length`);
    if (styles.length < 3) throw new Error('only ' + styles.join(', '));
    return `${styles.length} text colours, ${bold} bold spans`;
  });

  await check('mouse wheel', async () => {
    const box = await page.evaluate(`(() => { const r = document.querySelector('.xterm-screen').getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 3]; })()`);
    const before = await screen();
    const from = await mark();
    for (let i = 0; i < 3; i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box[0], y: box[1], deltaX: 0, deltaY: -120 });
    await sleep(1200);
    const bytes = (await since(from, 'in')).toString('latin1');
    const moved = (await screen()) !== before;
    for (let i = 0; i < 6; i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box[0], y: box[1], deltaX: 0, deltaY: 120 });
    await sleep(600);
    if (tui === 'fullscreen' && !/\x1b\[<64;/.test(bytes)) throw new Error('no wheel reports: ' + JSON.stringify(bytes.slice(0, 80)));
    return `sent ${JSON.stringify(bytes.slice(0, 60))}; the screen moved: ${moved}`;
  });

  await check('resize', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 1000, height: 640, deviceScaleFactor: 1, mobile: false });
    await sleep(2500);
    const narrow = await screen();
    await shot('narrow');
    await page.send('Emulation.clearDeviceMetricsOverride');
    await sleep(2500);
    const wide = await screen();
    await shot('wide');
    const width = (t) => Math.max(...t.split('\n').map((l) => l.length));
    if (!/❯/.test(narrow) || !/❯/.test(wide)) throw new Error('the prompt is gone after a resize');
    return `widest line ${width(narrow)} then ${width(wide)}; rows ${narrow.split('\n').length} then ${wide.split('\n').length}; prompts on screen ${(wide.match(/❯/g) ?? []).length}`;
  });

  await check('transcript search', async () => {
    const before = await screen();
    await focus();
    await ctrl('o');
    const opened = await until('transcript', (t) => t !== before && /Showing detailed transcript/.test(t));
    await shot('transcript');
    if (tui !== 'fullscreen') {
      await escape();
      await until('back at the prompt', (t) => /❯/.test(t) && !/Showing detailed transcript/.test(t));
      return 'classic: the transcript opens with Ctrl+O and has no search; Esc returns';
    }
    await page.type('/');
    await sleep(700);
    const slash = await screen();
    await page.type('DENMARKER');
    await sleep(1200);
    await enter();
    await sleep(800);
    const found = await screen();
    await shot('search');
    const tail = (t) => t.split('\n').filter((l) => l.trim()).slice(-2).join(' / ').slice(0, 200);
    let presses = 0;
    while (presses < 4) {
      await escape();
      presses++;
      await sleep(900);
      const t = await screen();
      if (/❯/.test(t) && !/transcript/i.test(t.split('\n').slice(-4).join('\n'))) break;
    }
    const back = await screen();
    await shot('after-search');
    if (!/❯/.test(back)) throw new Error('Esc did not return');
    return `footer "${tail(opened)}"; after "/" "${tail(slash)}"; found "${tail(found)}"; Esc presses ${presses}`;
  });

  await check('interrupt with Esc', async () => {
    await type('Count from 1 to 1500, one number per line, nothing else.');
    await sleep(300);
    await enter();
    await until('streaming', (t) => /^\W*[1-9][0-9]+\s*$/m.test(t), 60_000);
    await escape();
    const text = await until('interrupted', (t) => /interrupted/i.test(t), 15_000);
    await shot('interrupted');
    return text.split('\n').find((l) => /interrupted/i.test(l)).trim();
  });

  await check('needs you', async () => {
    await clearPrompt();
    await type('Use the Write tool to create den-probe.txt containing the word hi. Do not ask me anything first.');
    await sleep(300);
    const sent = Date.now();
    await enter();
    let dialogAt = 0;
    let stateAt = 0;
    while (Date.now() - sent < 90_000 && !(dialogAt && stateAt)) {
      if (!dialogAt && /Do you want to/.test(await screen())) dialogAt = Date.now();
      if (!stateAt && /needsYou/.test((await page.evaluate(`document.querySelector('.term-row .info')?.textContent ?? ''`)))) stateAt = Date.now();
      await sleep(50);
    }
    const text = await until('permission prompt', (t) => /Do you want to/.test(t), 5_000);
    const row = await page.evaluate(`document.querySelector('.term-row .info')?.textContent ?? ''`);
    results.needsYouTiming = { dialogAfterSendMs: dialogAt - sent, stateAfterSendMs: stateAt ? stateAt - sent : null, row };
    await sleep(1500);
    await shot('permission');
    await escape();
    await until('denied', (t) => /❯/.test(t) && !/Do you want/i.test(t), 20_000);
    await sleep(1500);
    const t = results.needsYouTiming;
    return `${text.split('\n').find((l) => /Do you want/i.test(l))?.trim()}; dialog at ${t.dialogAfterSendMs} ms, needsYou at ${t.stateAfterSendMs} ms; row "${t.row}"`;
  });

  async function needsYou(what, prompt, shown, answer) {
    await clearPrompt();
    await type(prompt);
    await sleep(300);
    const sent = Date.now();
    await enter();
    let dialogAt = 0;
    let stateAt = 0;
    let row = '';
    while (Date.now() - sent < 120_000 && !(dialogAt && stateAt)) {
      if (!dialogAt && shown.test(await screen())) dialogAt = Date.now();
      row = await page.evaluate(`[...document.querySelectorAll('.term-row .info')].at(-1)?.textContent ?? ''`);
      if (!stateAt && /needsYou/.test(row)) stateAt = Date.now();
      await sleep(50);
    }
    await shot(what.replace(/\W+/g, '-'));
    if (!dialogAt) throw new Error(`no ${what} on screen; row "${row}"`);
    await answer();
    const end = Date.now() + 60_000;
    while (/needsYou/.test(await page.evaluate(`[...document.querySelectorAll('.term-row .info')].at(-1)?.textContent ?? ''`))) {
      if (Date.now() > end) throw new Error(`still needs you after the answer`);
      await sleep(200);
    }
    await sleep(2000);
    const timing = stateAt ? `needsYou ${stateAt - dialogAt} ms after the screen showed it` : 'no needsYou state';
    if (!stateAt) throw new Error(`${timing}; row "${row}"`);
    return `${timing}; row "${row}"`;
  }

  await check('question', () =>
    needsYou(
      'question',
      'Use the AskUserQuestion tool now to ask me one question: which colour, Red or Blue. Do nothing else.',
      /Red[\s\S]*Blue|Blue[\s\S]*Red/,
      () => escape(),
    ),
  );

  await check('plan approval', async () => {
    await clearPrompt();
    await shiftTab();
    await shiftTab();
    await until('plan mode', (t) => /plan mode on/i.test(t), 10_000);
    return needsYou(
      'plan approval',
      'Make a one-step plan to create den-plan.txt, then call ExitPlanMode right away. Do not ask anything.',
      /Would you like to proceed|ready to code/i,
      async () => {
        await escape();
        await sleep(800);
        await shiftTab();
      },
    );
  });

  await check('status reports', async () => {
    const all = await page.evaluate(`window.denCapture.filter((c) => c[0] === 'out').map((c) => [c[1], c[2]])`);
    const reports = [];
    let text = '';
    let times = [];
    for (const [time, bytes] of all) {
      const chunk = Buffer.from(bytes).toString('utf8');
      times.push([text.length, time]);
      text += chunk;
    }
    for (const m of text.matchAll(/\x1b\]7501;([^\x07\x1b]*)(?:\x07|\x1b\\)/g)) {
      const at = times.findLast(([offset]) => offset <= m.index)?.[1] ?? 0;
      reports.push({ ms: Math.round(at), data: m[1] });
    }
    fs.writeFileSync(path.join(OUT, `status-${tui}.json`), JSON.stringify(reports, null, 1) + '\n');
    if (reports.length === 0) throw new Error('no status reports');
    const kinds = [...new Set(reports.map((r) => r.data.slice(0, 60)))];
    return `${reports.length} reports; first kinds: ${kinds.slice(0, 8).join(' | ')}`;
  });

  const lastRow = () => page.evaluate(`[...document.querySelectorAll('.term-row .info')].at(-1)?.textContent ?? ''`);
  const promptLine = (t) => t.split('\n').filter((l) => l.startsWith('❯')).at(-1) ?? '';
  const box = (t) => { const rows = t.split('\n'); const i = rows.findLastIndex((l) => l.startsWith('❯')); return i < 0 ? '' : rows.slice(i, i + 3).join(' | '); };
  async function clearAll() {
    for (let i = 0; i < 13; i++) await ctrl('u');
    await backspace(80);
    for (let i = 0; i < 13; i++) await ctrl('u');
    await sleep(300);
  }
  async function turn(prompt, marker) {
    await type(prompt);
    await sleep(300);
    await enter();
    await until('the answer', (t) => t.split(marker).length > 2, 90_000);
    const end = Date.now() + 30_000;
    while (!/ (done|idle)/.test(await lastRow())) {
      if (Date.now() > end) throw new Error('not idle: ' + (await lastRow()));
      await sleep(200);
    }
    await sleep(800);
  }

  await check('typing with stash', async () => {
    await clearPrompt();
    await type('half typed one');
    await until('typed', (t) => promptLine(t).includes('half typed one'));
    await ctrl('s');
    await sleep(800);
    const stashed = await screen();
    await turn('Reply with exactly STASHOK', 'STASHOK');
    const after = await screen();
    await shot('stash');
    const back = promptLine(after).includes('half typed one');
    await clearPrompt();
    if (!back) throw new Error(`prompt after the turn: "${promptLine(after)}"; after Ctrl+S: "${promptLine(stashed)}"`);
    return `Ctrl+S emptied the prompt ("${promptLine(stashed)}"), the turn ran, the half-typed text came back by itself`;
  });

  await check('typing with kill and yank', async () => {
    await clearPrompt();
    await type('half typed two');
    await until('typed', (t) => promptLine(t).includes('half typed two'));
    await ctrl('u');
    await sleep(500);
    const killed = promptLine(await screen());
    await turn('Reply with exactly YANKOK', 'YANKOK');
    await ctrl('y');
    await sleep(800);
    const after = promptLine(await screen());
    await clearPrompt();
    if (!after.includes('half typed two')) throw new Error(`after Ctrl+U "${killed}", after the turn and Ctrl+Y "${after}"`);
    return `Ctrl+U emptied the prompt ("${killed}"), Ctrl+Y after the turn brought back "${after}"`;
  });

  await check('several lines: kill and yank', async () => {
    await clearAll();
    await type('alpha one');
    await shiftEnter();
    await type('alpha two');
    await until('typed', (t) => t.includes('alpha one') && t.includes('alpha two'));
    await ctrl('u');
    await sleep(500);
    const afterKill = box(await screen());
    await turn('Reply with exactly MLONE', 'MLONE');
    await ctrl('y');
    await sleep(800);
    const afterYank = box(await screen());
    await shot('ml-yank');
    await clearAll();
    if (!afterYank.includes('alpha one') || !afterYank.includes('alpha two')) throw new Error(`after Ctrl+U: "${afterKill}"; after the turn and Ctrl+Y: "${afterYank}"`);
    return `after Ctrl+U: "${afterKill}"; after the turn and Ctrl+Y: "${afterYank}"`;
  });

  await check('several lines: kill until empty', async () => {
    await clearAll();
    await type('bravo one');
    await shiftEnter();
    await type('bravo two');
    await until('typed', (t) => t.includes('bravo one') && t.includes('bravo two'));
    let kills = 0;
    let backspaces = 0;
    for (let i = 0; i < 6; i++) {
      await ctrl('u');
      kills += 1;
      await sleep(400);
      const seen = box(await screen());
      if (!seen.includes('bravo one') && !seen.includes('bravo two')) break;
      await backspace(1);
      backspaces += 1;
      await sleep(300);
    }
    await turn('Reply with exactly MLTWO', 'MLTWO');
    await ctrl('y');
    await sleep(800);
    const yank1 = box(await screen());
    await ctrl('y');
    await sleep(800);
    const yank2 = box(await screen());
    await shot('ml-empty');
    await clearAll();
    if (!(yank1.includes('bravo one') && yank1.includes('bravo two')) && !(yank2.includes('bravo one') && yank2.includes('bravo two')))
      throw new Error(`keys: ${kills} Ctrl+U, ${backspaces} Backspace; after one Ctrl+Y: "${yank1}"; after two: "${yank2}"`);
    return `keys: ${kills} Ctrl+U, ${backspaces} Backspace; after one Ctrl+Y: "${yank1}"; after two: "${yank2}"`;
  });

  await check('several lines: stash', async () => {
    await clearAll();
    await type('charlie one');
    await shiftEnter();
    await type('charlie two');
    await until('typed', (t) => t.includes('charlie one') && t.includes('charlie two'));
    await ctrl('s');
    await sleep(800);
    const afterStash = box(await screen());
    await turn('Reply with exactly MLTHREE', 'MLTHREE');
    await sleep(3000);
    const afterTurn = box(await screen());
    await shot('ml-stash');
    await clearAll();
    if (!afterTurn.includes('charlie one') || !afterTurn.includes('charlie two')) throw new Error(`after Ctrl+S: "${afterStash}"; 3 s after the turn: "${afterTurn}"`);
    return `after Ctrl+S: "${afterStash}"; 3 s after the turn: "${afterTurn}"`;
  });

  await check('allow by key', async () => {
    const ways = [['Enter', () => enter()], ['1', () => page.type('1')]];
    const done = [];
    for (const [index, [name, press]] of ways.entries()) {
      const file = path.join(WORK, `den-allow-${index + 1}.txt`);
      fs.rmSync(file, { force: true });
      await clearPrompt();
      await type(`Use the Write tool to create den-allow-${index + 1}.txt containing the word hi. Do not ask me anything first.`);
      await sleep(300);
      await enter();
      await until('permission prompt', (t) => /Do you want to/.test(t), 90_000);
      await sleep(700);
      await press();
      const end = Date.now() + 30_000;
      while (!fs.existsSync(file) && Date.now() < end) await sleep(200);
      if (!fs.existsSync(file)) throw new Error(`${name} did not allow the tool`);
      fs.rmSync(file, { force: true });
      done.push(name);
      await until('idle again', (t) => /❯/.test(t) && !/Do you want to/.test(t), 60_000);
      await sleep(2000);
    }
    return `the tool ran after ${done.join(' and after ')}`;
  });

  await check('exit', async () => {
    await clearPrompt();
    await type('/exit');
    await sleep(900);
    await enter();
    const row = await page.waitFor(`/exited/.test(document.querySelector('.term-row .info')?.textContent ?? '') && document.querySelector('.term-row .info').textContent`, { timeoutMs: 20_000 });
    return row;
  });

  await check('resume', async () => {
    const id = await page.evaluate(`(async () => (await window.__TAURI__.core.invoke('terminal_list'))[0].claudeSessionId)()`);
    const resumeArgs = `--resume ${id} --model haiku --permission-mode default --settings ${settings}`;
    await page.evaluate(`(() => {
      const [program, args] = document.querySelectorAll('.launch input');
      program.value = ''; args.value = ${JSON.stringify(resumeArgs)};
      document.querySelector('.launch button').click();
    })()`);
    const text = await until('the earlier conversation', (t) => /YANKOK|den-allow-2/.test(t) && /❯/.test(t), 60_000);
    await shot('resumed');
    const row = await lastRow();
    if (!row.includes(id.slice(0, 8))) throw new Error('the row does not carry the resumed id: ' + row);
    await clearPrompt();
    await type('/exit');
    await sleep(900);
    await enter();
    return `resumed ${id.slice(0, 8)}: the earlier turns are on screen (${text.split('\n').filter((l) => /STASHOK|YANKOK|den-allow/.test(l)).length} lines)`;
  });
} finally {
  fs.writeFileSync(path.join(OUT, `claude-${tui}.out.bin`), await captured('out').catch(() => Buffer.alloc(0)));
  fs.writeFileSync(path.join(OUT, `claude-${tui}.in.bin`), await captured('in').catch(() => Buffer.alloc(0)));
  await stop();
  fs.writeFileSync(path.join(OUT, `claude-${tui}.json`), JSON.stringify(results, null, 1) + '\n');
}
