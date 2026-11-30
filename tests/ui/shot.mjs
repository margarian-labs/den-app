import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { attach } from '../cdp.mjs';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const DEFAULT_OUT = process.env.DEN_OUT || path.join(os.tmpdir(), 'den-checks');
const here = path.dirname(fileURLToPath(import.meta.url));
export const APP_PAGE = path.resolve(here, '../../ui/dist/dev/app.html');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function toUrl(target) {
  if (/^(file|http|https):/i.test(target)) return target;
  const at = target.indexOf('?');
  const file = at < 0 ? target : target.slice(0, at);
  return pathToFileURL(path.resolve(file)).href + (at < 0 ? '' : target.slice(at));
}

export function parseSize(text) {
  const m = /^(\d+)x(\d+)$/.exec(text);
  if (!m) throw new Error('bad --size ' + text + ', expected 1600x1000');
  return { width: Number(m[1]), height: Number(m[2]) };
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function closeBrowser(port) {
  try {
    const info = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    await new Promise((resolve) => {
      const ws = new WebSocket(info.webSocketDebuggerUrl);
      const done = () => {
        try {
          ws.close();
        } catch {}
        resolve();
      };
      ws.onopen = () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' }));
      ws.onmessage = done;
      ws.onerror = done;
      setTimeout(done, 3000);
    });
    await sleep(300);
  } catch {}
}

export async function launchEdge(outDir, { width, height }) {
  fs.mkdirSync(outDir, { recursive: true });
  const profile = fs.mkdtempSync(path.join(outDir, 'edge-'));
  const port = await freePort();
  const proc = spawn(
    EDGE,
    ['--headless=new', '--disable-gpu', '--user-data-dir=' + profile, '--remote-debugging-port=' + port, `--window-size=${width},${height}`, '--no-first-run', 'about:blank'],
    { stdio: 'ignore', windowsHide: true },
  );
  const stop = async () => {
    // Edge re-launches itself, so the started PID can be gone while the real browser lives on:
    // closing it through its own DevTools endpoint ends every process of this profile.
    await closeBrowser(port);
    if (proc.pid) spawnSync('taskkill', ['/T', '/F', '/PID', String(proc.pid)], { stdio: 'ignore' });
    const end = Date.now() + 5000;
    for (;;) {
      try {
        fs.rmSync(profile, { recursive: true, force: true });
      } catch {}
      if (!fs.existsSync(profile) || Date.now() >= end) return;
      await sleep(250);
    }
  };
  return { port, profile, stop };
}

export function collectErrors(page, errors) {
  page.on('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails;
    errors.push('exception: ' + ((d.exception && d.exception.description) || d.text));
  });
  page.on('Runtime.consoleAPICalled', (p) => {
    if (p.type !== 'error') return;
    errors.push('console.error: ' + p.args.map((a) => (a.value !== undefined ? String(a.value) : a.description || a.type)).join(' '));
  });
}

export async function navigate(page, url, width, height) {
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const loaded = new Promise((resolve) => page.on('Page.loadEventFired', resolve));
  await page.send('Page.navigate', { url });
  await Promise.race([loaded, sleep(15000)]);
  await page.waitFor("document.readyState === 'complete'", { timeoutMs: 15000 });
}

export const safeExpression = (expression) => `(() => { try { return !!(${expression}); } catch (e) { return false; } })()`;

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', default: DEFAULT_OUT },
      size: { type: 'string', default: '1600x1000' },
      url: { type: 'string' },
      ready: { type: 'string', default: 'window.denReady === true' },
      name: { type: 'string' },
    },
  });
  const scenario = positionals[0] ?? (values.url ? 'custom' : undefined);
  if (!scenario) {
    console.error('usage: node tests/ui/shot.mjs <scenario> [--out <dir>] [--size 1600x1000] [--url <file URL or path with query>] [--ready "<js>"] [--name <file name>]');
    process.exit(2);
  }
  const size = parseSize(values.size);
  const url = values.url ? toUrl(values.url) : toUrl(APP_PAGE) + '?fake=' + encodeURIComponent(scenario);
  const file = path.join(values.out, (values.name ?? scenario) + '.png');
  const errors = [];
  let edge = null;
  let page = null;
  try {
    edge = await launchEdge(values.out, size);
    page = await attach(edge.port);
    collectErrors(page, errors);
    await navigate(page, url, size.width, size.height);
    try {
      await page.waitFor(safeExpression(values.ready), { timeoutMs: 15000 });
    } catch {
      errors.push('ready wait timed out: ' + values.ready);
    }
    await sleep(300);
    await page.screenshot(file);
  } catch (error) {
    errors.push('tool: ' + (error && error.message ? error.message : String(error)));
  } finally {
    if (page) await Promise.race([page.close().catch(() => {}), sleep(1000)]);
    if (edge) await edge.stop();
  }
  console.log(JSON.stringify({ scenario, file, errors }));
  process.exit(errors.length > 0 ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
