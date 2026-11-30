import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN_DAYS = 14;
const CACHE = path.join(ROOT, 'tools', 'lib-dates.json');
const EXCEPTIONS = path.join(ROOT, 'tools', 'lib-exceptions.json');
const offline = process.argv.includes('--offline');
const pin = process.argv.includes('--pin');
const UA = { headers: { 'User-Agent': 'library-age-check' } };

const read = (f, d) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d);
const cache = read(CACHE, {});
const exceptions = read(EXCEPTIONS, []);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = Date.now();
const ageOf = (date) => Math.floor((now - Date.parse(date)) / 86400000);
const key = (e) => `${e.kind}:${e.name}@${e.version}`;

function cargoEntries() {
  const f = path.join(ROOT, 'Cargo.lock');
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, 'utf8').split('[[package]]').slice(1).flatMap((b) => {
    const [name, version, source] = ['name', 'version', 'source'].map((k) => new RegExp(`${k} = "(.+?)"`).exec(b)?.[1]);
    return source?.startsWith('registry+') ? [{ kind: 'cargo', name, version }] : [];
  });
}

function npmEntries() {
  const f = path.join(ROOT, 'ui', 'package-lock.json');
  if (!fs.existsSync(f)) return [];
  return Object.entries(JSON.parse(fs.readFileSync(f, 'utf8')).packages).flatMap(([p, v]) => {
    if (!p || v.link || !v.version) return [];
    return [{ kind: 'npm', name: p.split('node_modules/').pop(), version: v.version }];
  });
}

async function get(url) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, UA).catch(() => null);
    if (r?.ok) return r.json();
    if (r && r.status !== 429 && r.status < 500) return null;
    await sleep(3000 * (i + 1));
  }
  return null;
}

async function versionsOf(e) {
  if (e.kind === 'cargo') {
    const d = await get(`https://crates.io/api/v1/crates/${e.name}/versions`);
    await sleep(1000);
    return d?.versions.filter((v) => !v.yanked).map((v) => [v.num, v.created_at.slice(0, 10)]);
  }
  const d = await get(`https://registry.npmjs.org/${e.name.replace('/', '%2F')}`);
  return d && Object.entries(d.time).filter(([v]) => d.versions[v]).map(([v, t]) => [v, t.slice(0, 10)]);
}

async function dateOf(e) {
  if (cache[key(e)]) return cache[key(e)];
  if (offline) return null;
  if (e.kind === 'cargo') {
    const d = await get(`https://crates.io/api/v1/crates/${e.name}/${e.version}`);
    await sleep(1000);
    if (d?.version) cache[key(e)] = d.version.created_at.slice(0, 10);
  } else {
    const all = await versionsOf(e);
    const hit = all?.find(([v]) => v === e.version);
    if (hit) cache[key(e)] = hit[1];
  }
  return cache[key(e)] ?? null;
}

const parts = (v) => v.split('+')[0].split('.').map(Number);
function compatible(a, b) {
  const [x, y] = [parts(a), parts(b)];
  return x[0] === y[0] && (x[0] > 0 || x[1] === y[1]);
}
const newer = (a, b) => { const [x, y] = [parts(a), parts(b)]; return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; };

const entries = [...cargoEntries(), ...npmEntries()];
const young = [], unknown = [];
for (const e of entries) {
  const d = await dateOf(e);
  if (!d) unknown.push(e);
  else if (ageOf(d) < MIN_DAYS && !exceptions.some((x) => x.name === e.name && x.version === e.version)) young.push({ ...e, d });
}
if (!offline) fs.writeFileSync(CACHE, JSON.stringify(Object.fromEntries(Object.entries(cache).sort()), null, 1) + '\n');

for (const u of unknown) console.log(`unknown date: ${u.kind} ${u.name} ${u.version}`);
const CONFIG = path.join(ROOT, '.cargo', 'config.toml');
const vendorOff = pin && fs.existsSync(CONFIG);
if (vendorOff) fs.renameSync(CONFIG, CONFIG + '.off');
process.on('exit', () => { if (vendorOff) fs.renameSync(CONFIG + '.off', CONFIG); });
const env = { ...process.env, PATH: path.join(os.homedir(), '.cargo', 'bin') + path.delimiter + process.env.PATH };
let failed = 0;
for (const y of young) {
  console.log(`too young: ${y.kind} ${y.name} ${y.version} (${y.d}, ${ageOf(y.d)} days)`);
  if (y.kind !== 'cargo' || offline) continue;
  const old = (await versionsOf(y))?.filter(([v, t]) => !v.split('+')[0].includes('-') && compatible(v, y.version) && ageOf(t) >= MIN_DAYS && newer(y.version, v) > 0).sort((a, b) => newer(b[0], a[0]))[0];
  if (!old) { console.log('  no older compatible version'); failed++; continue; }
  const args = ['update', '-p', `${y.name}@${y.version}`, '--precise', old[0]];
  console.log(`  cargo ${args.join(' ')}`);
  if (pin) {
    const r = spawnSync('cargo', args, { cwd: ROOT, encoding: 'utf8', env });
    if (r.status !== 0) { failed++; console.log('  ' + r.stderr.trim().split('\n').slice(0, 3).join(' | ')); }
  }
}
console.log(`${entries.length} libraries checked, ${young.length} too young, ${unknown.length} unknown`);
process.exit(young.length || unknown.length || failed ? 1 : 0);
