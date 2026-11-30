import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from './den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = process.env.DEN_EXE ?? path.join(ROOT, 'target', 'debug', 'den.exe');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'tests', 'spikes', 'out');
const WORK = process.env.DEN_WORK;
if (!WORK) throw new Error('set DEN_WORK to a scratch folder for the sessions');
fs.mkdirSync(OUT, { recursive: true });
const settings = path.join(OUT, 'settings-hidden.json');
fs.writeFileSync(settings, JSON.stringify({ tui: 'fullscreen', remoteControlAtStartup: false }) + '\n');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { page, stop } = await startDen({ exe: EXE, env: { DEN_DEV: '1' }, page: 'dev/index.html', userDataFolder: path.join(OUT, 'profile') });
const rows = () => page.evaluate(`[...document.querySelectorAll('.term-row .info')].map((e) => e.textContent)`);
const launch = () =>
  page.evaluate(`(() => {
    const [program, args, cwd] = document.querySelectorAll('.launch input');
    program.value = ''; args.value = ${JSON.stringify(`--model haiku --permission-mode default --settings ${settings}`)}; cwd.value = ${JSON.stringify(WORK)};
    document.querySelector('.launch button').click();
  })()`);
const screen = () => page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')`);

try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  await launch();
  await page.waitFor(`document.querySelectorAll('.term-row').length === 1`);
  await sleep(150);
  await launch();
  await page.waitFor(`document.querySelectorAll('.term-row').length === 2`);
  const start = Date.now();
  let first = '';
  while (Date.now() - start < 40_000) {
    first = (await rows())[0];
    if (/ idle/.test(first)) break;
    await sleep(250);
  }
  const idleAfter = (Date.now() - start) / 1000;
  await page.evaluate(`document.querySelectorAll('.term-row')[0].click()`);
  await sleep(2500);
  const shown = await screen();
  await page.screenshot(path.join(OUT, 'hidden-first.png'));
  const result = {
    firstRow: first,
    idleAfterSeconds: / idle/.test(first) ? idleAfter : null,
    promptShownAfterAttach: /❯/.test(shown),
    rows: await rows(),
  };
  fs.writeFileSync(path.join(OUT, 'hidden.json'), JSON.stringify(result, null, 1) + '\n');
  console.log(JSON.stringify(result));
  for (const id of [1, 2]) await page.evaluate(`window.__TAURI__.core.invoke('terminal_kill', { id: ${id} })`).catch(() => {});
} finally {
  await sleep(1000);
  await stop();
}
