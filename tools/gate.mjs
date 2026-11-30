import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DENY = path.join(ROOT, 'tools', 'bin', 'cargo-deny.exe');
const DENY_SHA256 = 'f7292fab58c706638c999e64c4ba82e5128ae628130ba55e3266a768ee431fbf';
const LIBS = path.join(ROOT, 'LIBRARIES.md');
const ADVISORY_MAX_DAYS = 7;
const [BEGIN, END] = ['<!-- generated:begin -->', '<!-- generated:end -->'];

const mode = process.argv[2] ?? 'quick';
const problems = [];
const bad = (m) => problems.push(m);

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 << 20, ...opts });
  return { code: r.status ?? 1, out: r.stdout ?? '', all: (r.stdout ?? '') + (r.stderr ?? '') + (r.error?.message ?? '') };
}
const NPM = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
const npm = (args) => run(process.execPath, [NPM, ...args], { cwd: path.join(ROOT, 'ui') });
const cargo = (args) => run('cargo', args, { env: { ...process.env, PATH: path.join(os.homedir(), '.cargo', 'bin') + path.delimiter + process.env.PATH } });
const step = (name, r) => {
  console.log(`${r.code === 0 ? 'ok  ' : 'FAIL'} ${name}`);
  if (r.code !== 0) bad(`${name}\n${r.all.trim().split('\n').slice(-25).join('\n')}`);
};
const changed = (pattern) => staged.some((f) => pattern.test(f));
const gitLines = (args) => run('git', args).out.split('\n').map((l) => l.trim()).filter(Boolean);

const staged = gitLines(['diff', '--cached', '--name-only', '--diff-filter=ACMR']);

function branchCheck() {
  const b = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).out.trim();
  step('not on main', { code: b === 'main' ? 1 : 0, all: 'this is the main branch; make a branch first' });
}

function dashCheck() {
  const dash = new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`);
  const hits = [];
  for (const f of staged.filter((x) => !x.startsWith('vendor/'))) {
    const abs = path.join(ROOT, f);
    if (!fs.existsSync(abs)) continue;
    const b = fs.readFileSync(abs);
    if (b.includes(0)) continue;
    b.toString('utf8').split('\n').forEach((l, i) => { if (dash.test(l)) hits.push(`${f}:${i + 1}`); });
  }
  step('no em or en dash', { code: hits.length ? 1 : 0, all: hits.join('\n') });
}

function metadata() {
  const r = cargo(['metadata', '--locked', '--offline', '--format-version', '1']);
  if (r.code !== 0) throw new Error('cargo metadata failed\n' + r.all.trim().split('\n').slice(-5).join('\n'));
  return JSON.parse(r.out);
}

function libraryRows() {
  const m = metadata();
  const members = new Set(m.workspace_members);
  const direct = new Set(m.resolve.nodes.filter((n) => members.has(n.id)).flatMap((n) => n.dependencies));
  const rows = m.packages.filter((p) => !members.has(p.id)).map((p) => ({ kind: 'cargo', name: p.name, version: p.version, license: p.license ?? '?', direct: direct.has(p.id) }));
  const lock = path.join(ROOT, 'ui', 'package-lock.json');
  if (fs.existsSync(lock)) {
    const j = JSON.parse(fs.readFileSync(lock, 'utf8'));
    const top = new Set([...Object.keys(j.packages[''].dependencies ?? {}), ...Object.keys(j.packages[''].devDependencies ?? {})]);
    for (const [p, v] of Object.entries(j.packages)) {
      if (!p) continue;
      const name = p.split('node_modules/').pop();
      rows.push({ kind: 'npm', name, version: v.version ?? '?', license: v.license ?? '?', direct: top.has(name) });
    }
  }
  return rows.sort((a, b) => (a.kind + a.name + a.version).localeCompare(b.kind + b.name + b.version));
}

function librariesCheck({ write = false } = {}) {
  const rows = libraryRows();
  const text = fs.existsSync(LIBS) ? fs.readFileSync(LIBS, 'utf8') : '';
  const [pre, rest] = text.split(BEGIN);
  const post = rest?.split(END)[1];
  if (post === undefined) { bad(`LIBRARIES.md needs the markers ${BEGIN} and ${END}`); return; }
  const table = ['', '| Kind | Library | Version | Licence |', '|---|---|---|---|', ...rows.map((r) => `| ${r.kind} | ${r.name} | ${r.version} | ${r.license} |`), ''].join('\n');
  const made = pre + BEGIN + table + END + post;
  if (write) { fs.writeFileSync(LIBS, made); console.log(`LIBRARIES.md: ${rows.length} rows`); return; }
  const fail = [];
  if (made.replace(/\r\n/g, '\n') !== text.replace(/\r\n/g, '\n')) fail.push('LIBRARIES.md list is stale: node tools/gate.mjs libs');
  for (const r of rows.filter((x) => x.direct && !new RegExp(`\\| ${r_escape(x.name)} \\|`).test(pre))) fail.push(`no reason row in LIBRARIES.md for direct library ${r.name}`);
  step('LIBRARIES.md', { code: fail.length ? 1 : 0, all: fail.join('\n') });
}
function r_escape(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

function denyCheck() {
  if (!fs.existsSync(DENY)) { bad('tools/bin/cargo-deny.exe is missing: download cargo-deny 0.20.2 for x86_64-pc-windows-msvc'); return; }
  const sha = createHash('sha256').update(fs.readFileSync(DENY)).digest('hex');
  step('cargo-deny binary hash', { code: sha === DENY_SHA256 ? 0 : 1, all: sha });
  step('cargo deny check', run(DENY, ['--offline', '--locked', 'check'], { env: { ...process.env, PATH: path.join(os.homedir(), '.cargo', 'bin') + path.delimiter + process.env.PATH } }));
}

function advisoryAge() {
  const base = path.join(process.env.CARGO_HOME ?? path.join(os.homedir(), '.cargo'), 'advisory-dbs');
  const dates = fs.existsSync(base) ? fs.readdirSync(base).map((d) => fs.statSync(path.join(base, d)).mtimeMs) : [];
  const days = dates.length ? (Date.now() - Math.max(...dates)) / 86400000 : Infinity;
  step('advisory copy is fresh', { code: days <= ADVISORY_MAX_DAYS ? 0 : 1, all: `the advisory copy is ${days.toFixed(1)} days old: tools\\bin\\cargo-deny.exe fetch` });
}

const MEMORY_LIMIT_MB = 250;

function memoryCheck() {
  const exe = path.join(process.env.CARGO_TARGET_DIR ?? path.join(ROOT, 'target'), 'release', 'den.exe');
  const outDir = path.join(ROOT, 'tests', 'measure', 'out');
  fs.mkdirSync(outDir, { recursive: true });
  const memJson = path.join(outDir, 'mem-6.json');
  const ps = (script, args) => run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(ROOT, 'tests', 'measure', script), ...args]);

  const build = cargo(['build', '--release', '--offline', '--locked', '-p', 'den']);
  step('cargo build den (release)', build);
  if (build.code !== 0) return;

  const mem = ps('mem.ps1', ['-N', '6', '-Exe', exe, '-Out', memJson]);
  console.log(mem.all.trim());
  if (mem.code !== 0) {
    bad(`mem.ps1 failed\n${mem.all.trim().split('\n').slice(-25).join('\n')}`);
    return;
  }
  let m;
  try {
    m = JSON.parse(fs.readFileSync(memJson, 'utf8').replace(/^\uFEFF/, ''));
  } catch (e) {
    bad(`mem json not readable: ${e.message}`);
    return;
  }
  const perProcess = m.processes.map((p) => `${p.name} (pid ${p.pid}): ${p.privateWorkingSetMB} MB private working set`).join('\n');
  console.log(`total private working set: ${m.totalPrivateWorkingSetMB} MB`);
  console.log(perProcess);
  step(`memory below ${MEMORY_LIMIT_MB} MB`, {
    code: m.totalPrivateWorkingSetMB < MEMORY_LIMIT_MB ? 0 : 1,
    all: `total private working set: ${m.totalPrivateWorkingSetMB} MB\n${perProcess}`,
  });

  const net = ps('net.ps1', ['-Exe', exe]);
  console.log(net.all.trim());
  const remote = /den\.exe own non-loopback TCP connection: (True|False)/.exec(net.all)?.[1];
  step('den.exe connects to loopback only', {
    code: net.code === 0 && remote === 'False' ? 0 : 1,
    all: net.all.trim().split('\n').slice(-25).join('\n'),
  });
}

const libsTouched = () => changed(/(^|\/)(Cargo\.(toml|lock)|package(-lock)?\.json)$|^vendor\//);

if (mode === 'libs') {
  librariesCheck({ write: true });
} else if (mode === 'memory') {
  memoryCheck();
} else if (mode === 'quick' || mode === 'full') {
  branchCheck();
  dashCheck();
  step('scrub', run(process.execPath, ['tools/scrub.mjs']));
  step('cargo fmt', cargo(['fmt', '--all', '--check']));
  if (mode === 'full' || libsTouched()) librariesCheck();
  denyCheck();
  step('lib-age', run(process.execPath, ['tools/lib-age.mjs', ...(mode === 'full' ? [] : ['--offline'])]));
  if (mode === 'full') {
    advisoryAge();
    step('ui install offline', npm(['ci', '--offline']));
    step('ui build', npm(['run', 'build']));
    step('cargo clippy', cargo(['clippy', '--workspace', '--all-targets', '--locked', '--offline', '--', '-D', 'warnings']));
    step('cargo test', cargo(['test', '--workspace', '--exclude', 'harness', '--locked', '--offline']));
    step('fake-claude', cargo(['build', '-p', 'fake-claude', '--locked', '--offline']));
    step('harness (tests 1 and 4)', cargo(['test', '-p', 'harness', '--locked', '--offline', '--', '--test-threads=1']));
  }
} else {
  throw new Error('usage: node tools/gate.mjs quick|full|libs|memory');
}
if (problems.length) { console.log('\n' + problems.join('\n\n')); process.exit(1); }
console.log(mode === 'libs' ? 'done' : 'gate ok');
