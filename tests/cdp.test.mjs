import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { attach } from './cdp.mjs';

const EDGE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const PAGE = 'data:text/html,<title>t1</title><p id=x>hello</p>';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function freePort(start) {
  for (let port = start; ; port++) {
    const free = await new Promise((res) => {
      const s = net.createServer();
      s.once('error', () => res(false));
      s.listen(port, '127.0.0.1', () => s.close(() => res(true)));
    });
    if (free) return port;
  }
}

function killTree(pid) {
  spawnSync('taskkill', ['/T', '/F', '/PID', String(pid)], { stdio: 'ignore' });
}

// the msedge.exe that spawn returns may hand over to a child process and exit, so ask netstat who owns the port
function listeningPid(port) {
  const out = spawnSync('netstat', ['-ano'], { encoding: 'utf8' }).stdout;
  for (const line of out.split('\n')) {
    if (line.includes(':' + port) && line.includes('LISTENING')) return Number(line.trim().split(/\s+/).pop());
  }
  return null;
}

test('attach can drive a running Edge over its debug port', async () => {
  const port = await freePort(9377);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cdp-test-'));
  const proc = spawn(EDGE, ['--headless=new', '--remote-debugging-port=' + port, '--user-data-dir=' + dir, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  try {
    const page = await attach(port);
    await page.send('Page.navigate', { url: PAGE });
    await page.waitFor('document.getElementById("x") && document.getElementById("x").textContent === "hello"');

    assert.equal(await page.evaluate('document.getElementById("x").textContent'), 'hello');
    await assert.rejects(() => page.evaluate('(() => { throw new Error("boom") })()'), /boom/);

    await page.evaluate('window.__later = false; setTimeout(() => { window.__later = true; }, 300)');
    assert.equal(await page.waitFor('window.__later'), true);
    await assert.rejects(() => page.waitFor('false'), /stayed false/);

    await page.close();
    await assert.rejects(() => page.evaluate('1'), /socket closed/);
  } finally {
    killTree(proc.pid);
    await sleep(1000);
    const pid = listeningPid(port);
    if (pid) { killTree(pid); await sleep(500); }
    for (let i = 0; i < 5; i++) {
      try { fs.rmSync(dir, { recursive: true, force: true }); break; } catch (e) { await sleep(500); }
    }
  }
});
