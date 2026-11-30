import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from './den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const EXE = process.env.DEN_EXE ?? path.join(ROOT, 'target', 'debug', 'den.exe');
const OUT = process.env.DEN_OUT ?? path.join(ROOT, 'tests', 'spikes', 'out');
const WORK = process.env.DEN_WORK;
const id = process.argv[2];
if (!id || !WORK) throw new Error('usage: DEN_WORK=<the background session folder> node tests/spikes/bg.mjs <id>');
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const { page, stop } = await startDen({ exe: EXE, port: 9344, env: { DEN_DEV: '1' }, page: 'dev/index.html', userDataFolder: path.join(OUT, 'profile-bg') });

const screen = () => page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')`);
const shot = (name) => page.screenshot(path.join(OUT, name));

async function until(what, test, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const text = await screen();
    if (test(text)) return text;
    if (Date.now() > end) throw new Error(`timeout: ${what}\n--- screen\n${text}`);
    await sleep(150);
  }
}

try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);
  const args = `attach ${id}`;
  await page.evaluate(`(() => {
    const [program, args, cwd, cols, rows] = document.querySelectorAll('.launch input');
    program.value = ''; args.value = ${JSON.stringify(args)}; cwd.value = ${JSON.stringify(WORK)};
    cols.value = 120; rows.value = 30;
    document.querySelector('.launch button').click();
  })()`);
  await page.waitFor(`document.querySelector('.xterm-rows') !== null`, { timeoutMs: 20_000 });

  await until('the earlier reply ok', (t) => /(^|\n)\s*●?\s*ok\s*($|\n)/.test(t) || /●\s*ok/.test(t), 60_000);
  await sleep(1500);
  await shot('bg-attached.png');

  await page.evaluate(`document.querySelector('.xterm-helper-textarea').focus()`);
  await page.type('Reply with the single word: second');
  await sleep(300);
  await page.key('Enter', 'Enter', 13, { text: '\r' });
  await until('the reply second', (t) => /●\s*second/.test(t), 90_000);
  await sleep(1500);
  await shot('bg-second.png');
  fs.writeFileSync(path.join(OUT, 'bg-screen.txt'), await screen());

  await page.key('ArrowLeft', 'ArrowLeft', 37);
  await sleep(2000);
  await shot('bg-detached.png');
} finally {
  await stop();
}
