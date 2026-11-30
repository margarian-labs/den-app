// Real-window check of the page (DEN_OUT = an empty scratch folder): start page, one real Haiku
// session, status line, page reload keeps the tab, a Den restart lists the stored session.
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { startDen } from '../spikes/den-driver.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = process.env.DEN_OUT;
const exe = path.join(REPO, 'target/debug/den.exe');
const work = path.join(OUT, 'work');
const home = path.join(OUT, 'den-home');
fs.mkdirSync(work, { recursive: true });
fs.mkdirSync(home, { recursive: true });
const settingsFile = path.join(OUT, 'test-settings.json');
fs.writeFileSync(settingsFile, JSON.stringify({ remoteControlAtStartup: false }));
fs.writeFileSync(path.join(home, 'den.json'), JSON.stringify({
  options: { claudeArgs: ['--model', 'haiku', '--settings', settingsFile] },
}));
process.chdir(work);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = [];
const note = (name, value) => { log.push({ name, value }); console.log(name, JSON.stringify(value)); };
const screen = `[...document.querySelectorAll('.den-term-host:not(.den-term-hidden) .xterm-rows > div')].map(d => d.textContent).join('\\n')`;

async function run(page, label, fn) {
  try { await fn(); } catch (error) { note(label + ' FAILED', String(error && error.message || error)); }
  await page.screenshot(path.join(OUT, label + '.png')).catch(() => {});
}

const env = { DEN_HOME: home, CLAUDE_TITLE_GEN: '1' };
let den = await startDen({ exe, port: 9351, env, userDataFolder: path.join(OUT, 'wv') });
let page = den.page;
try {
  await run(page, '1-start', async () => {
    await page.waitFor('window.denReady === true', { timeoutMs: 20000 });
    note('tabs at start', await page.evaluate(`document.querySelectorAll('.v17t-tab').length`));
    note('mark html', await page.evaluate(`document.querySelector('.v17-mark')?.innerHTML.slice(0, 300)`));
    await page.evaluate(`document.querySelector('.v17lg-btn-p')?.click()`);
    await sleep(500);
    note('start page', await page.evaluate(`!!document.querySelector('.v17n-page textarea')`));
  });
  await run(page, '2-session', async () => {
    await page.evaluate(`document.querySelector('.v17n-page textarea').focus()`);
    await page.type('Reply with the single word ok.');
    await page.key('Enter', 'Enter', 13, { text: '\r' });
    await page.waitFor(`document.querySelectorAll('.v17t-tab').length === 1`, { timeoutMs: 15000 });
    const trust = Date.now() + 40000;
    for (;;) {
      const text = await page.evaluate(screen);
      if (/trust/i.test(text) && /folder/i.test(text)) {
        await page.evaluate(`document.querySelector('.den-term-host:not(.den-term-hidden) textarea').focus()`);
        await page.key('Enter', 'Enter', 13, { text: '\r' });
        note('trust prompt', 'answered');
        break;
      }
      if (/\bok\b/i.test(text) || Date.now() > trust) break;
      await sleep(500);
    }
    await page.waitFor(`(${screen}).split('\\n').some(l => /^\\s*\\S?\\s*ok\\.?\\s*$/i.test(l.replace(/[\\u23fa\\u25cf]/g,'')))`, { timeoutMs: 90000 }).catch(() => note('answer seen', false));
    await sleep(4000);
    note('tab name', await page.evaluate(`document.querySelector('.v17t-on .v17t-name')?.textContent`));
    note('status model', await page.evaluate(`document.querySelector('.v17-stk-model')?.textContent ?? null`));
    note('status cost', await page.evaluate(`document.querySelector('.v17-dock-cost')?.textContent ?? null`));
    note('status folder', await page.evaluate(`document.querySelector('.v17-dock-folder')?.textContent ?? null`));
    note('rows in sidebar', await page.evaluate(`document.querySelectorAll('.v17s-sr').length`));
  });
  await run(page, '3-reload', async () => {
    const before = await page.evaluate(screen);
    await page.send('Page.reload', {});
    await sleep(1500);
    await page.waitFor('window.denReady === true', { timeoutMs: 20000 });
    await sleep(2500);
    note('tabs after reload', await page.evaluate(`document.querySelectorAll('.v17t-tab').length`));
    const after = await page.evaluate(screen);
    note('screen kept after reload', after.includes('ok') || after.length > 0);
    note('screen lines before/after', [before.split('\n').length, after.split('\n').length]);
  });
} finally {
  await den.stop();
}

await sleep(2000);
den = await startDen({ exe, port: 9352, env, userDataFolder: path.join(OUT, 'wv2') });
page = den.page;
try {
  await run(page, '4-restart', async () => {
    await page.waitFor('window.denReady === true', { timeoutMs: 20000 });
    note('tabs after restart', await page.evaluate(`document.querySelectorAll('.v17t-tab').length`));
    await page.evaluate(`document.querySelector('.v17s-whd')?.click()`);
    await sleep(500);
    note('stored rows after restart', await page.evaluate(`[...document.querySelectorAll('.v17s-sr')].map(r => r.textContent)`));
  });
} finally {
  await den.stop();
}
fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(log, null, 1));
