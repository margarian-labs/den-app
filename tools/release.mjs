import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BIN = path.join(ROOT, 'tools', 'bin');
const TARGET = path.resolve(ROOT, process.env.CARGO_TARGET_DIR ?? 'target');
const NSIS = path.join(TARGET, '.tauri', 'NSIS');
const HELPER = path.join(TARGET, 'release', 'den-helper.exe');
const ENV = { ...process.env, PATH: path.join(os.homedir(), '.cargo', 'bin') + path.delimiter + process.env.PATH };

const TOOLS = [
  ['cargo-tauri.exe', '3eee23d4513d032f422ad2d80a1ca502fad757d173318a9d23770784cac549c2'],
  ['nsis-3.13.zip', 'ba63dffc4410ee89193e1cb5a41989991bd77c61068da17e3156d136b7b0b3d8'],
  ['nsis_tauri_utils.dll', '5ba143b5db4a87d32d6e7802e033330aae56cbceabe0d1e3ba41948385ad4709'],
];

const NSIS_REQUIRED = [
  'makensis.exe',
  'Bin/makensis.exe',
  'Stubs/lzma-x86-unicode',
  'Stubs/lzma_solid-x86-unicode',
  'Plugins/x86-unicode/additional/nsis_tauri_utils.dll',
  'Include/MUI2.nsh',
  'Include/FileFunc.nsh',
  'Include/x64.nsh',
  'Include/nsDialogs.nsh',
  'Include/WinMessages.nsh',
  'Include/Win/COM.nsh',
  'Include/Win/Propkey.nsh',
  'Include/Win/RestartManager.nsh',
];

function fail(message) {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { cwd: ROOT, env: ENV, encoding: 'utf8', maxBuffer: 256 << 20, ...opts });
  const out = (r.stdout ?? '') + (r.stderr ?? '') + (r.error?.message ?? '');
  if (!opts.quiet) process.stdout.write(out);
  if (r.error) fail(`${cmd}: ${r.error.message}`);
  return { code: r.status ?? 1, out };
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function which(name) {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
    for (const file of [name, `${name}.exe`, `${name}.cmd`, `${name}.bat`]) {
      const full = path.join(dir, file);
      if (fs.existsSync(full)) return full;
    }
  }
  return null;
}

function checkTools() {
  for (const [name, expected] of TOOLS) {
    const file = path.join(BIN, name);
    if (!fs.existsSync(file)) fail(`${name} is missing at ${file}`);
    const actual = sha256(file);
    if (actual !== expected) fail(`${name} sha256 is ${actual}, expected ${expected}`);
    console.log(`ok   ${name} sha256 matches`);
  }
}

function buildPage() {
  const r = run(process.execPath, ['build.mjs'], { cwd: path.join(ROOT, 'ui') });
  if (r.code !== 0) fail('the page build failed');
  console.log('ok   page built');
}

function buildHelper() {
  const r = run('cargo', ['build', '--release', '--offline', '--locked', '-p', 'den-helper']);
  if (r.code !== 0) fail('the den-helper build failed');
  if (!fs.existsSync(HELPER)) fail(`den-helper.exe was not built at ${HELPER}`);
  console.log(`ok   den-helper built at ${HELPER}`);
}

function prepareNsis() {
  if (NSIS_REQUIRED.every((f) => fs.existsSync(path.join(NSIS, f)))) {
    console.log(`ok   NSIS tools already complete at ${NSIS}`);
    return;
  }
  const tauriDir = path.join(TARGET, '.tauri');
  fs.rmSync(NSIS, { recursive: true, force: true });
  fs.mkdirSync(tauriDir, { recursive: true });
  const zip = path.join(BIN, 'nsis-3.13.zip');
  const command = `Expand-Archive -Force -LiteralPath '${zip}' -DestinationPath '${tauriDir}'`;
  const shell = which('pwsh') ?? 'powershell.exe';
  const r = run(shell, ['-NoProfile', '-NonInteractive', '-Command', command]);
  if (r.code !== 0) fail('Expand-Archive failed');
  fs.renameSync(path.join(tauriDir, 'nsis-3.13'), NSIS);
  const pluginDir = path.join(NSIS, 'Plugins', 'x86-unicode', 'additional');
  fs.mkdirSync(pluginDir, { recursive: true });
  fs.copyFileSync(path.join(BIN, 'nsis_tauri_utils.dll'), path.join(pluginDir, 'nsis_tauri_utils.dll'));
  const missing = NSIS_REQUIRED.filter((f) => !fs.existsSync(path.join(NSIS, f)));
  if (missing.length) fail(`NSIS is missing ${missing.join(', ')}`);
  console.log(`ok   NSIS tools prepared at ${NSIS}`);
}

function signingKey() {
  const file = process.env.DEN_SIGNING_KEY_FILE;
  if (!file) return null;
  const passwordFile = process.env.DEN_SIGNING_KEY_PASSWORD_FILE;
  if (!passwordFile) fail('DEN_SIGNING_KEY_PASSWORD_FILE is not set');
  if (!fs.existsSync(file)) fail(`the signing key file is missing at ${file}`);
  if (!fs.existsSync(passwordFile)) fail(`the signing key password file is missing at ${passwordFile}`);
  return {
    file,
    key: fs.readFileSync(file, 'utf8'),
    password: fs.readFileSync(passwordFile, 'utf8').replace(/\r?\n$/, ''),
  };
}

function workspaceVersion() {
  const toml = fs.readFileSync(path.join(ROOT, 'Cargo.toml'), 'utf8');
  const section = toml.split(/^\[/m).find((part) => part.startsWith('workspace.package]'));
  const match = section?.match(/^\s*version\s*=\s*"([^"]+)"/m);
  if (!match) fail('the workspace version is not in Cargo.toml');
  return match[1];
}

function bundle() {
  const conpty = path.join(ROOT, 'vendor', 'conpty', 'x64');
  const extra = path.join(TARGET, 'den-bundle.json');
  const signing = signingKey();
  const config = { bundle: { resources: {
    [path.join(conpty, 'conpty.dll')]: 'conpty/conpty.dll',
    [path.join(conpty, 'OpenConsole.exe')]: 'conpty/OpenConsole.exe',
    [HELPER]: 'den-helper.exe',
  } } };
  let env = ENV;
  if (signing) {
    config.bundle.createUpdaterArtifacts = true;
    env = { ...ENV, TAURI_SIGNING_PRIVATE_KEY: signing.key, TAURI_SIGNING_PRIVATE_KEY_PASSWORD: signing.password };
    console.log(`ok   signing with the key in ${signing.file}`);
  } else {
    console.log('ok   no signing key: no update files');
  }
  fs.writeFileSync(extra, JSON.stringify(config));
  const r = run(path.join(BIN, 'cargo-tauri.exe'), ['build', '--bundles', 'nsis', '--config', extra], { cwd: path.join(ROOT, 'app'), env });
  if (r.code !== 0) fail('cargo-tauri build failed');
  if (/download/i.test(r.out)) fail('the bundler output mentions a download');
  console.log('ok   cargo-tauri build finished without a download');
}

function report() {
  const dir = path.join(TARGET, 'release', 'bundle', 'nsis');
  const setups = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('-setup.exe')) : [];
  if (!setups.length) fail(`no *-setup.exe in ${dir}`);
  for (const name of setups) {
    const file = path.join(dir, name);
    console.log(`setup  ${file}`);
    console.log(`sha256 ${sha256(file)}`);
    const sig = `${file}.sig`;
    if (!fs.existsSync(sig)) continue;
    const version = workspaceVersion();
    const signature = fs.readFileSync(sig, 'utf8').trim();
    const url = `https://github.com/margarian-labs/den-app/releases/download/v${version}/${name}`;
    const latest = path.join(dir, 'latest.json');
    const manifest = {
      version,
      notes: 'See the release notes on GitHub.',
      pub_date: new Date().toISOString(),
      platforms: {
        'windows-x86_64-nsis': { signature, url },
        'windows-x86_64': { signature, url },
      },
    };
    fs.writeFileSync(latest, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`latest ${latest}`);
  }
}

checkTools();
buildPage();
buildHelper();
prepareNsis();
bundle();
report();
