import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASELINE = path.join(ROOT, 'tests', 'canary', 'baseline.json');
const OUT = process.env.DEN_OUT;
const WORK = process.env.DEN_WORK;
const EXE = process.env.DEN_EXE ?? path.join(ROOT, 'target', 'debug', 'den.exe');
const PORT = process.env.DEN_PORT ?? '9343';
const target = process.argv[2];
const baselineRun = process.argv.includes('--baseline');

function fail(message) {
  console.error(message);
  process.exit(2);
}

if (!target) fail('usage: node tests/canary/canary.mjs <version|installed> [--baseline]');
if (!OUT || !WORK) fail('set DEN_OUT and DEN_WORK');
if (target !== 'installed' && !/^[\w.-]+$/.test(target)) fail(`not a version: ${target}`);

const isFile = (p) => {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
};

function findClaude() {
  if (process.env.DEN_CLAUDE && isFile(process.env.DEN_CLAUDE)) return process.env.DEN_CLAUDE;
  if (process.env.USERPROFILE) {
    const native = path.join(process.env.USERPROFILE, '.local', 'bin', 'claude.exe');
    if (isFile(native)) return native;
  }
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    if (!dir) continue;
    const exe = path.join(dir, 'claude.exe');
    if (isFile(exe)) return exe;
    if (isFile(path.join(dir, 'claude.cmd'))) {
      const npm = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
      if (isFile(npm)) return npm;
    }
  }
  return null;
}

function claudeExe() {
  if (target === 'installed') {
    const found = findClaude();
    if (!found) fail('no Claude Code found through DEN_CLAUDE, %USERPROFILE%\\.local\\bin or PATH');
    return found;
  }
  const prefix = path.join(OUT, `claude-${target}`);
  const exe = path.join(prefix, 'node_modules', '@anthropic-ai', 'claude-code', 'bin', 'claude.exe');
  const command = `npm install --prefix "${prefix}" --no-save --no-audit --no-fund @anthropic-ai/claude-code@${target}`;
  console.log(`$ ${command}`);
  const installed = spawnSync(command, { shell: true, stdio: 'inherit' });
  if (installed.status !== 0) fail(`npm install failed with exit code ${installed.status}`);
  if (!isFile(exe)) {
    const bin = path.join(prefix, 'node_modules', '@anthropic-ai', 'claude-code', 'bin');
    let found = null;
    try {
      found = fs.readdirSync(bin).map((name) => path.join(bin, name));
    } catch {}
    console.error(`no claude.exe at ${exe}`);
    console.error(found ? `the package's bin folder holds:\n${found.join('\n')}` : `there is no ${bin} folder`);
    process.exit(2);
  }
  return exe;
}

const exe = claudeExe();
const versionRun = spawnSync(exe, ['--version'], { encoding: 'utf8' });
const version = (versionRun.stdout || versionRun.stderr || '').trim();
if (versionRun.status !== 0 || !version) fail(`could not record ${exe} --version: ${versionRun.error ?? versionRun.status}`);
const label = version.split(/\s+/)[0].replace(/[<>:"/\\|?*]/g, '-');
console.log(`Claude Code: ${version}`);
console.log(`exe: ${exe}`);

const script = path.join(ROOT, 'tests', 'spikes', 'claude.mjs');
const RUNS = [['fullscreen', 'slice1'], ['default', 'slice1'], ['fullscreen', 'slice2'], ['fullscreen', 'needs']];
const result = {};
for (const [tui, suite] of RUNS) {
  const out = path.join(OUT, label, `${tui}-${suite}`);
  console.log(`\n>>> ${tui} ${suite} -> ${out}`);
  const run = spawnSync(process.execPath, [script, tui, suite], {
    env: { ...process.env, DEN_CLAUDE: exe, DEN_OUT: out, DEN_WORK: WORK, DEN_EXE: EXE, DEN_PORT: PORT },
    stdio: 'inherit',
  });
  const file = path.join(out, `claude-${tui}.json`);
  if (!isFile(file)) fail(`${tui} ${suite} wrote no ${file} (exit ${run.status})`);
  for (const [name, entry] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) {
    if (typeof entry?.ok === 'boolean') result[`${tui} ${suite} / ${name}`] = entry.ok;
  }
}

fs.mkdirSync(path.join(OUT, label), { recursive: true });
if (baselineRun) {
  fs.writeFileSync(BASELINE, JSON.stringify({ version, date: new Date().toISOString(), checks: result }, null, 1) + '\n');
  console.log(`\nbaseline written to ${BASELINE}`);
  process.exit(0);
}
if (!isFile(BASELINE)) fail(`no baseline at ${BASELINE}; run with --baseline first`);
const base = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
const regressions = Object.keys(base.checks).filter((name) => base.checks[name] === true && result[name] === false);
const added = Object.keys(result).filter((name) => !(name in base.checks));
const missing = Object.keys(base.checks).filter((name) => !(name in result));
console.log(`\nbaseline ${base.version} (${base.date}) from ${BASELINE}`);
console.log(`passed in the baseline and failing now (${regressions.length}):`);
for (const name of regressions) console.log('- ' + name);
console.log(`new checks (${added.length}):`);
for (const name of added) console.log('- ' + name);
console.log(`missing checks (${missing.length}):`);
for (const name of missing) console.log('- ' + name);
fs.writeFileSync(path.join(OUT, label, 'canary.json'), JSON.stringify({ version, result, differences: { regressions, new: added, missing } }, null, 1) + '\n');
process.exit(regressions.length ? 1 : 0);
