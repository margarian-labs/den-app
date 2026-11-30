import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { attach } from '../cdp.mjs';

export async function startDen({ exe, port = 9333, env = {}, page, userDataFolder }) {
  const folder = userDataFolder || fs.mkdtempSync(path.join(os.tmpdir(), 'den-user-data-'));
  if (userDataFolder) fs.mkdirSync(folder, { recursive: true });

  const clean = {};
  for (const [name, value] of Object.entries(process.env)) {
    const upper = name.toUpperCase();
    if (upper.startsWith('CLAUDE') || upper.startsWith('ANTHROPIC')) continue;
    clean[name] = value;
  }
  Object.assign(clean, env, {
    DEN_DEBUG_PORT: String(port),
    WEBVIEW2_USER_DATA_FOLDER: folder,
    DEN_HOME: env.DEN_HOME ?? path.join(folder, 'den-home'),
  });

  const proc = spawn(exe, [], { env: clean, stdio: 'ignore', detached: false });
  const kill = () => spawnSync('taskkill', ['/T', '/F', '/PID', String(proc.pid)], { stdio: 'ignore' });
  const attached = await attach(port, { match: page }).catch((error) => {
    kill();
    throw error;
  });

  const stop = async () => {
    await attached.close();
    kill();
    await new Promise((r) => setTimeout(r, 1000));
    try { fs.rmSync(folder, { recursive: true, force: true }); } catch {}
  };

  return { process: proc, page: attached, stop };
}
