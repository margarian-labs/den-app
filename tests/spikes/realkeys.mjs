import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { attach } from '../cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXE = process.env.DEN_EXE;
const OUT = process.env.DEN_OUT;
const PORT = Number(process.env.DEN_PORT ?? 9341);
if (!EXE || !OUT) throw new Error('set DEN_EXE and DEN_OUT');
const SESSION = path.join(OUT, 'session');
const PROFILE = path.join(OUT, 'profile');
const STATE = path.join(OUT, 'den.pid');
const RESULTS = path.join(OUT, 'results.json');
fs.mkdirSync(SESSION, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mode = process.argv[2];
const items = (process.argv[3] ?? '').split(',').filter(Boolean);

const VK = { CTRL: 0x11, SHIFT: 0x10, ALT: 0x12, RALT: 'e165', ENTER: 0x0D, ESC: 0x1B, SPACE: 0x20, LWIN: 'e91', F5: 0x74, F12: 0x7B, PLUS: 0xBB, MINUS: 0xBD, N0: 0x30 };
const L = (c) => c.toUpperCase().charCodeAt(0);

function pidOfDen() {
  const r = spawnSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter "Name='den.exe'" | Where-Object { $_.ExecutablePath -eq '${EXE}' } | Select-Object -First 1).ProcessId`], { encoding: 'utf8' });
  return Number(r.stdout.trim()) || 0;
}

if (mode === 'start') {
  const clean = {};
  for (const [n, v] of Object.entries(process.env)) {
    const u = n.toUpperCase();
    if (u.startsWith('CLAUDE') || u.startsWith('ANTHROPIC') || u === 'DEN_DEV') continue;
    clean[n] = v;
  }
  Object.assign(clean, { CLAUDE_TITLE_GEN: '1', DEN_DEBUG_PORT: String(PORT), WEBVIEW2_USER_DATA_FOLDER: PROFILE, DEN_HOME: path.join(PROFILE, 'den-home') });
  fs.mkdirSync(PROFILE, { recursive: true });
  const proc = spawn(EXE, [], { env: clean, cwd: SESSION, stdio: 'ignore', detached: true });
  proc.unref();
  fs.writeFileSync(STATE, String(proc.pid));
  console.log('started den pid', proc.pid);
  process.exit(0);
}

if (mode === 'stop') {
  const pid = Number(fs.readFileSync(STATE, 'utf8'));
  spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'inherit' });
  console.log('stopped', pid, 'left:', pidOfDen());
  process.exit(0);
}

const denPid = Number(fs.readFileSync(STATE, 'utf8'));
const page = await attach(PORT, { match: 'index.html', timeoutMs: 20000 });
for (const name of ['evaluate', 'screenshot']) {
  const original = page[name];
  page[name] = (...a) => Promise.race([original(...a), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 20000 ms: page.' + name)), 20000))]);
}

const ps = spawn('pwsh', ['-STA', '-NoProfile', '-File', path.join(HERE, 'realkeys-input.ps1')], { stdio: ['pipe', 'pipe', 'inherit'] });
let buf = '';
const waiting = [];
ps.stdout.on('data', (d) => {
  buf += d.toString();
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    waiting.shift()?.(line);
  }
});
const timed = (promise, ms, what) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + ms + ' ms: ' + what)), ms))]);
const cmd = (line) => timed(new Promise((res) => { waiting.push(res); ps.stdin.write(line + '\n'); }), 25000, line);
const ok = async (line) => { const r = await cmd(line); if (!r.startsWith('OK')) throw new Error(`${line} -> ${r}`); return r; };

const chord = (...keys) => ok('chord ' + keys.join(' '));
const scan = (...codes) => ok('scan ' + codes.join(' '));
const typeText = (t) => ok('chars ' + t);
const ctrl = (c) => chord(VK.CTRL, L(c));
const enter = () => chord(VK.ENTER);
const esc = () => chord(VK.ESC);
const screen = () => page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')`);
const shot = async (name) => { const f = path.join(OUT, name + '.png'); await page.screenshot(f); return f; };
const oshot = async (name) => { const f = path.join(OUT, name + '-os.png'); await ok('winshot ' + f); return f; };
const until = async (what, test, ms = 20000) => {
  const end = Date.now() + ms;
  for (;;) {
    const t = await screen();
    if (test(t)) return t;
    if (Date.now() > end) throw new Error('timeout: ' + what + '\n' + t);
    await sleep(200);
  }
};
const hasImage = async () => /\[Image #\d+\]/.test(await screen());
const clearPrompt =async () => { for (let i = 0; i < 6; i++) await ctrl("u"); for (let i = 0; i < 4; i++) await chord(0x08); await sleep(400); };
const promptLines = (t) => t.split('\n').filter((l) => /[❯>]|^\s*[│|]/.test(l)).join(' | ');
const results = fs.existsSync(RESULTS) ? JSON.parse(fs.readFileSync(RESULTS, 'utf8')) : {};
const record = (name, result, seen, shotPath) => {
  results[name] = { result, seen, shot: shotPath };
  fs.writeFileSync(RESULTS, JSON.stringify(results, null, 2));
  console.log(result.toUpperCase().padEnd(13), name, '|', seen);
};
const allWindows = async () => (await ok('wins 0')).slice(3).split(';;').filter(Boolean);
const mine = async () => (await ok('wins ' + denPid)).slice(3).split(';;').filter(Boolean);
const focusDen = async () => {
  const r = await cmd('focus');
  if (!/foreground=True/.test(r)) throw new Error('cannot focus Den: ' + r);
  return r;
};
const clickTerminal = async () => {
  const info = await ok('info');
  const m = info.match(/client=(-?\d+),(-?\d+),(-?\d+),(-?\d+)/);
  const [l, t, r, b] = m.slice(1).map(Number);
  await ok(`click ${Math.round((l + r) / 2)} ${Math.round(t + (b - t) * 0.5)}`);
  return [l, t, r, b];
};
const hkl = async () => (await ok('hkl')).slice(3);

try {
  await ok('target ' + denPid);

  if (mode === 'prep') {
    await focusDen();
    console.log(await ok('info'));
    await page.evaluate(`window.__marker = 'alive'`);
    for (let i = 0; i < 10; i++) {
      const t = await screen();
      if (/trust/i.test(t)) { console.log('trust prompt'); await shot('trust'); await clickTerminal(); await enter(); await sleep(2500); continue; }
      if (/[❯>]/.test(t) && t.trim().length > 40) break;
      await sleep(2500);
    }
    await sleep(2500);
    console.log(await screen());
    console.log('shot', await shot('start'));
  }

  const run = {
    async peek() {
      console.log((await screen()).split(String.fromCharCode(10)).filter((l) => l.trim()).slice(-6).join(String.fromCharCode(10)));
      if (process.argv[4]) { await focusDen(); await clickTerminal(); for (const k of process.argv[4].split('+')) { if (k.startsWith('t:')) await typeText(k.slice(2)); else if (k === 'ctrlc') await ctrl('c'); else if (k === 'enter') await enter(); else await chord(k === 'esc' ? VK.ESC : 0x08); await sleep(1000); } console.log('after:'); console.log((await screen()).split(String.fromCharCode(10)).filter((l) => l.trim()).slice(-6).join(String.fromCharCode(10))); }
    },
    async lay() {
      await focusDen(); await clickTerminal();
      console.log('hkl0', await hkl(), 'fg', await ok('fg'));
      await chord(VK.LWIN, VK.SPACE);
      await sleep(600);
      await oshot('lay1');
      console.log('after win+space fg', await ok('fg'), 'hkl', await hkl());
      await sleep(1500);
      console.log('hkl later', await hkl(), 'fg', await ok('fg'));
      console.log('typing probe');
    },
    async diag() {
      await focusDen(); await clickTerminal();
      await page.evaluate(`window.__ev = []; for (const t of ['keydown','paste','beforeinput','input']) document.addEventListener(t, (e) => window.__ev.push([t, e.key, e.ctrlKey, e.altKey, e.code, e.clipboardData ? e.clipboardData.types.join() : '', e.defaultPrevented]), true)`);
      await ok('cliptext ' + Buffer.from('rk line one\nrk line two').toString('base64'));
      await ctrl('v'); await sleep(2000);
      console.log(JSON.stringify(await page.evaluate('window.__ev')));
      await ok('cliptext ' + Buffer.from('second try').toString('base64'));
      await page.evaluate('window.__ev = []');
      await chord(VK.CTRL, VK.SHIFT, L('v')); await sleep(2000);
      console.log('ctrl+shift+v', JSON.stringify(await page.evaluate('window.__ev')));
      console.log((await screen()).split('\n').filter((l) => /❯|second|rk line/.test(l)).join('|'));
      await clearPrompt();
    },
    async image() {
      await focusDen(); await clickTerminal();
      await ok('clipimage');
      await ctrl('v');
      const t0 = Date.now(); while (Date.now() - t0 < 10000 && !(await hasImage())) await sleep(300);
      console.log('ctrl+v image after ms', Date.now() - t0);
      let t = await screen();
      const p1 = await shot('item1-ctrlv');
      if (/\[Image #\d+\]/.test(t)) { record('1 image paste (Ctrl+V)', 'pass', 'Ctrl+V: [Image #N] appeared. ' + promptLines(t), p1); await clearPrompt(); return; }
      const seen1 = 'Ctrl+V: no [Image #N]; prompt: ' + promptLines(t);
      await clearPrompt();
      await ok('clipimage');
      await chord(VK.ALT, L('v'));
      const t1 = Date.now(); while (Date.now() - t1 < 10000 && !(await hasImage())) await sleep(300);
      console.log('alt+v image after ms', Date.now() - t1);
      t = await screen();
      const p2 = await shot('item1-altv');
      const alt = /\[Image #\d+\]/.test(t);
      record('1 image paste (Alt+V)', alt ? 'pass' : 'fail', seen1 + '; Alt+V: ' + (alt ? '[Image #N] appeared' : 'no image; prompt: ' + promptLines(t)), p2);
      await clearPrompt();
    },

    async text() {
      await focusDen(); await clickTerminal();
      await ok('cliptext ' + Buffer.from('rk line one\nrk line two\nrk line three').toString('base64'));
      await ctrl('v');
      const t0 = Date.now(); while (Date.now() - t0 < 8000 && !(await screen()).includes("rk line")) await sleep(300); console.log("text paste after ms", Date.now() - t0);
      let t = await screen();
      let p = await shot('item2-ctrlv');
      const count = (x) => ['one', 'two', 'three'].filter((w) => x.includes('rk line ' + w)).length;
      const ctrlOk = count(t) === 3 || /\[Pasted text/.test(t);
      let extra = '';
      if (!ctrlOk) {
        await clearPrompt();
        await chord(VK.CTRL, VK.SHIFT, L('v'));
        const t1 = Date.now(); while (Date.now() - t1 < 6000 && !(await screen()).includes('rk line')) await sleep(300);
        t = await screen(); p = await shot('item2-ctrlshiftv');
        extra = `; Ctrl+Shift+V: ${count(t)} of 3 lines, placeholder ${/\[Pasted text/.test(t)}`;
      }
      record('2 text paste', ctrlOk ? 'pass' : 'fail', `Ctrl+V: ${ctrlOk ? 'pasted' : 'nothing pasted (no paste event reached the page)'}${extra}; prompt: ${promptLines(t)}`, p);
      await clearPrompt();
    },

    async keys() {
      await focusDen(); await clickTerminal();
      await page.evaluate(`window.__marker = 'alive'`);
      const base = await screen();

      await ctrl('r'); await sleep(1200);
      let t = await screen();
      let p = await shot('item3a-ctrlr');
      record('3a Ctrl+R', /search|history|reverse/i.test(t) && t !== base ? 'pass' : 'fail', 'screen changed: ' + (t !== base) + '; lines: ' + t.split('\n').filter((l) => /search|history|reverse/i.test(l)).join(' | ').slice(0, 200), p);
      await esc(); await sleep(600); await clearPrompt();

      const before = await screen();
      await chord(VK.F5); await sleep(2500);
      const marker = await page.evaluate('window.__marker');
      t = await screen();
      p = await shot('item3b-f5');
      const diff = t.split('\n').map((l, i) => [l, before.split('\n')[i]]).filter(([a, b]) => a !== b).map(([a, b]) => `[${(b ?? '').trim().slice(0, 60)}] -> [${a.trim().slice(0, 60)}]`).join(' ; ');
      record('3b F5', marker === 'alive' && t === before ? 'pass' : 'fail', `page marker ${marker}; screen unchanged ${t === before}; diff: ${diff}`, p);

      const w0 = await allWindows();
      await chord(VK.CTRL, L('f')); await sleep(1200);
      p = await oshot('item3c-ctrlf');
      await shot('item3c-ctrlf');
      record('3c Ctrl+F', 'review', 'OS screenshot of the window taken; judge find bar from the picture. Screen changed: ' + ((await screen()) !== before), p);
      await esc(); await sleep(400);

      await chord(VK.CTRL, L('p')); await sleep(1800);
      const w1 = await allWindows();
      p = await oshot('item3d-ctrlp');
      const newWins = w1.filter((w) => !w0.includes(w) && !/Windows Input|Search/.test(w));
      record('3d Ctrl+P', newWins.length === 0 ? 'pass' : 'fail', 'new windows: ' + (newWins.join(' ; ') || 'none') + '; Den windows: ' + (await mine()).join(' ; '), p);
      if (newWins.length) { await esc(); await sleep(500); }
      await focusDen();
      await clearPrompt();

      await typeText('gtest');
      await sleep(500);
      const w2 = await allWindows();
      await chord(VK.CTRL, L('g')); await sleep(3500);
      const w3 = await allWindows();
      t = await screen();
      p = await oshot('item3e-ctrlg');
      await shot('item3e-ctrlg');
      const opened = w3.filter((w) => !w2.includes(w));
      record('3e Ctrl+G', 'review', 'new windows: ' + (opened.join(' ; ') || 'none') + '; screen: ' + t.split('\n').filter((l) => l.trim()).slice(-4).join(' | ').slice(0, 250), p);
      for (const w of opened) { const id = w.split('|')[0]; if (/notepad|editor|code|\.txt|vim|nano/i.test(w)) await ok('closewin ' + id); }
      await sleep(1500);
      await focusDen(); await clickTerminal();
      await clearPrompt();

      const zoomState = () => page.evaluate(`({ dpr: window.devicePixelRatio, w: window.innerWidth, scale: visualViewport.scale, rows: document.querySelectorAll('.xterm-rows > div').length, row: document.querySelector('.xterm-rows > div').getBoundingClientRect().height })`);
      const z0 = await zoomState();
      await chord(VK.CTRL, VK.PLUS); await sleep(800);
      const z1 = await zoomState();
      await chord(VK.CTRL, VK.PLUS); await sleep(800);
      const z2 = await zoomState();
      await chord(VK.CTRL, VK.MINUS); await sleep(800);
      await chord(VK.CTRL, VK.MINUS); await sleep(800);
      await chord(VK.CTRL, VK.MINUS); await sleep(800);
      const z3 = await zoomState();
      await chord(VK.CTRL, VK.N0); await sleep(800);
      const z4 = await zoomState();
      p = await shot('item3f-zoom');
      const zoomed = z1.dpr !== z0.dpr || z2.dpr !== z0.dpr || z3.dpr !== z0.dpr;
      record('3f Ctrl+Plus/Minus/0', 'info', `page zoom ${zoomed ? 'DOES' : 'does NOT'} change: ${JSON.stringify({ z0, z1, z2, z3, z4 })}`, p);

      const w4 = await allWindows();
      await chord(VK.CTRL, VK.SHIFT, L('i')); await sleep(2000);
      const w5 = await allWindows();
      await chord(VK.F12); await sleep(2000);
      const w6 = await allWindows();
      p = await oshot('item3g-devtools');
      const dev = [...w5, ...w6].filter((w) => !w4.includes(w) && /dev|inspect/i.test(w));
      const anyNew = w6.filter((w) => !w4.includes(w));
      record('3g Ctrl+Shift+I and F12', dev.length === 0 && anyNew.length === 0 ? 'pass' : 'fail', 'new windows: ' + (anyNew.join(' ; ') || 'none'), p);
      for (const w of anyNew) if (/dev|inspect/i.test(w)) await ok('closewin ' + w.split('|')[0]);
      await sleep(800);
      await focusDen(); await clearPrompt();
    },

    async layouts() {
      await focusDen(); await clickTerminal(); await clearPrompt();
      let start = await hkl();
      console.log('start hkl', start);
      const seen = [start];
      const switchUntil = async (test, label) => {
        for (let i = 0; i < 10; i++) {
          await focusDen();
          await chord(VK.LWIN, VK.SPACE);
          await sleep(900);
          await focusDen();
          const h = await hkl();
          if (!seen.includes(h)) seen.push(h);
          if (test(h)) return h;
        }
        throw new Error('layout not reached: ' + label + ' seen ' + seen.join(','));
      };
      const lang = (h) => parseInt(h.slice(-4), 16);
      if (!start.endsWith('04090409')) start = await switchUntil((h) => h.endsWith('04090409'), 'original en-US');
      console.log('original hkl', start);

      const de = await switchUntil((h) => lang(h) === 0x0407, 'German');
      await clickTerminal();
      await chord(VK.RALT, L('q'));
      await sleep(500);
      await scan(41); await scan(18);
      await sleep(800);
      let t = await screen();
      let p = await shot('item4-german');
      const atOk = t.includes('@'), circ = t.includes('ê');
      record('4a German AltGr+Q and dead ^ e', atOk && circ ? 'pass' : 'fail', `hkl ${de}; @: ${atOk}; ê: ${circ}; prompt: ${promptLines(t)}`, p);
      await clearPrompt();

      const us = await switchUntil((h) => lang(h) === 0x0409 && h !== start, 'US-International');
      await clickTerminal();
      await scan(40); await scan(18);
      await sleep(400);
      await typeText('x');
      await scan(40); await chord(VK.SPACE);
      await sleep(800);
      t = await screen();
      p = await shot('item4-usint');
      const eOk = t.includes('é'), q = /é.*x'|é'/.test(t) || t.includes("x'");
      record('4b US-International \' e and \' space', eOk && q ? 'pass' : 'fail', `hkl ${us}; é: ${eOk}; ': ${q}; prompt: ${promptLines(t)}`, p);
      await clearPrompt();

      await switchUntil((h) => h === start, 'original');
      console.log('layouts seen', seen.join(','));
      results.layoutsSeen = seen;
    },

    async mouse() {
      await focusDen();
      const [l, t0, r, b] = await clickTerminal();
      const cx = Math.round((l + r) / 2), cy = Math.round((t0 + b) / 2);
      const vp = () => page.evaluate(`(() => { const v = document.querySelector('.xterm-viewport'); return { top: v.scrollTop, height: v.scrollHeight, client: v.clientHeight }; })()`);
      const before = await screen(), v0 = await vp();
      for (let i = 0; i < 5; i++) { await ok(`wheel 120 ${cx} ${cy}`); await sleep(150); }
      await sleep(1000);
      const afterUp = await screen(), v1 = await vp();
      const p = await shot('item5-wheel');
      for (let i = 0; i < 8; i++) { await ok(`wheel -120 ${cx} ${cy}`); await sleep(150); }
      await sleep(800);
      record('5a mouse wheel', 'info', `viewport before ${JSON.stringify(v0)} after up ${JSON.stringify(v1)}; screen changed ${before !== afterUp}`, p);
    },

    async resize() {
      await focusDen();
      const dims = () => timed(page.evaluate(`({ rows: document.querySelectorAll('.xterm-rows > div').length, w: innerWidth, h: innerHeight })`), 15000, 'page.evaluate dims');
      const intact = (t) => /[❯>]/.test(t);
      const rect0 = (await ok('info')).match(/rect=(-?\d+),(-?\d+),(-?\d+),(-?\d+)/).slice(1).map(Number);
      const W = rect0[2] - rect0[0], H = rect0[3] - rect0[1];
      const d0 = await dims();
      const s0 = await screen();
      await ok(`size ${W - 200} ${H - 200}`); await sleep(2500);
      const d1 = await dims(), s1 = await screen(); await shot('item5-small');
      await ok(`size ${W} ${H}`); await sleep(2500);
      const d2 = await dims(), s2 = await screen();
      const pr = await shot('item5-resized-back');
      record('5b resize -200 px and back', intact(s1) && intact(s2) && d1.rows < d0.rows && d2.rows === d0.rows ? 'pass' : 'review', `dims ${JSON.stringify(d0)} -> ${JSON.stringify(d1)} -> ${JSON.stringify(d2)}; prompt visible small ${intact(s1)} back ${intact(s2)}; small prompt: ${promptLines(s1)}`, pr);
      await ok('max'); await sleep(2500);
      const d3 = await dims(), s3 = await screen(); await shot('item5-max'); await oshot('item5-max');
      await ok('restore'); await sleep(2500);
      const d4 = await dims(), s4 = await screen();
      const pm = await shot('item5-restored');
      record('5c maximize and restore', intact(s3) && intact(s4) && d3.rows > d0.rows && d4.rows === d0.rows ? 'pass' : 'review', `dims ${JSON.stringify(d0)} -> max ${JSON.stringify(d3)} -> restored ${JSON.stringify(d4)}; prompt visible max ${intact(s3)} restored ${intact(s4)}`, pm);
    },

    async enters() {
      await focusDen(); await clickTerminal();
      const word = 'rkword';
      const wasSent = (t) => { const last = t.split('\n').filter((l) => /^❯/.test(l)).pop() ?? ''; return !last.includes('rkword'); };
      await typeText(word); await sleep(500);
      await chord(VK.CTRL, VK.ENTER); await sleep(2500);
      let t = await screen();
      let p = await shot('item6-ctrlenter');
      const sent1 = wasSent(t);
      record('6a Ctrl+Enter', 'info', `${sent1 ? 'SENT to Claude' : 'not sent'}; prompt: ${promptLines(t)}; tail: ${t.split('\n').filter((l) => l.trim()).slice(-5).join(' | ').slice(0, 250)}`, p);
      if (sent1) { await esc(); await sleep(500); }
      await clearPrompt();
      await typeText(word); await sleep(500);
      await chord(VK.SHIFT, VK.ENTER); await sleep(2500);
      t = await screen();
      p = await shot('item6-shiftenter');
      const sent2 = wasSent(t);
      record('6b Shift+Enter', 'info', `${sent2 ? 'SENT to Claude' : 'not sent'}; tail: ${t.split('\n').filter((l) => l.trim()).slice(-5).join(' | ').slice(0, 250)}`, p);
      if (sent2) { await esc(); await sleep(500); }
      await clearPrompt();
    },

    async finish() {
      await focusDen(); await clickTerminal();
      await clearPrompt();
      await typeText('/exit'); await sleep(800);
      await enter();
      const end = Date.now() + 30000;
      let t = '';
      while (Date.now() < end) { await sleep(1000); try { t = await screen(); } catch { t = '(page gone)'; break; } if (!/[❯>]\s*\/exit|Remote Control/.test(t) && !/❯/.test(t)) break; }
      const p = await shot('item7-exit').catch(() => '');
      record('7 /exit', 'info', 'screen after /exit: ' + t.split('\n').filter((l) => l.trim()).slice(-5).join(' | ').slice(0, 300), p);
    },
  };

  for (const name of items) {
    if (!run[name]) throw new Error('no item ' + name);
    try { await run[name](); } catch (e) {
      const p = await shot('fail-' + name).catch(() => '');
      record('ERROR ' + name, 'fail', String(e.message).slice(0, 600), p);
    }
  }
} finally {
  await ok('quit').catch(() => {});
  ps.kill();
  await page.close().catch(() => {});
  process.exit(0);
}
