import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { makeKey } from './minisign.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, 'server.mjs');
const TARGET = 'windows-x86_64';
const EXE = '/Den-setup.exe';
const SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

let failures = 0;

function report(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` - ${detail}` : ''}`);
  if (!ok) failures += 1;
}

function blake2b512(bytes) {
  return crypto.createHash('blake2b512').update(bytes).digest();
}

function ed25519Key(rawKey) {
  return crypto.createPublicKey({ key: Buffer.concat([SPKI_PREFIX, rawKey]), format: 'der', type: 'spki' });
}

function linesOf(text) {
  return text.split('\n').map((line) => line.replace(/\r$/, ''));
}

function decodePublicKey(publicKeyText) {
  const lines = linesOf(publicKeyText);
  if (lines.length < 2) throw new Error('public key: missing base64 line');
  const bin = Buffer.from(lines[1], 'base64');
  if (bin.length !== 42) throw new Error(`public key: ${bin.length} bytes, want 42`);
  const algorithm = bin.subarray(0, 2).toString('ascii');
  if (algorithm !== 'Ed' && algorithm !== 'ED') throw new Error(`public key: bad algorithm ${algorithm}`);
  return { keyId: bin.subarray(2, 10), key: bin.subarray(10, 42) };
}

function decodeSignature(signatureText) {
  const lines = linesOf(signatureText);
  if (lines.length < 4) throw new Error('signature: want 4 lines');
  const bin1 = Buffer.from(lines[1], 'base64');
  if (bin1.length !== 74) throw new Error(`signature: first block ${bin1.length} bytes, want 74`);
  const bin2 = Buffer.from(lines[3], 'base64');
  if (bin2.length !== 64) throw new Error(`signature: global block ${bin2.length} bytes, want 64`);
  if (!lines[2].startsWith('trusted comment: ')) throw new Error('signature: no trusted comment');
  const algorithm = bin1.subarray(0, 2).toString('ascii');
  if (algorithm !== 'Ed' && algorithm !== 'ED') throw new Error(`signature: bad algorithm ${algorithm}`);
  return {
    keyId: bin1.subarray(2, 10),
    signature: bin1.subarray(10, 74),
    trustedComment: lines[2].slice('trusted comment: '.length),
    globalSignature: bin2,
    isPrehashed: algorithm === 'ED',
  };
}

function verifyMinisign(publicKeyText, signatureText, data) {
  const publicKey = decodePublicKey(publicKeyText);
  const signature = decodeSignature(signatureText);
  if (!publicKey.keyId.equals(signature.keyId)) throw new Error('key id mismatch');
  const message = signature.isPrehashed ? blake2b512(data) : data;
  const key = ed25519Key(publicKey.key);
  if (!crypto.verify(null, message, key, signature.signature)) throw new Error('bad signature');
  const global = Buffer.concat([signature.signature, Buffer.from(signature.trustedComment, 'utf8')]);
  if (!crypto.verify(null, global, key, signature.globalSignature)) throw new Error('bad global signature');
}

function denText(base64Field) {
  return Buffer.from(base64Field, 'base64').toString('utf8');
}

function verifyDen(publicKeyBase64ForDen, signatureBase64, data) {
  verifyMinisign(denText(publicKeyBase64ForDen), denText(signatureBase64), data);
}

function selfCheck() {
  const key = makeKey();
  const data = Buffer.from('den update rig self-check payload', 'utf8');
  const signed = key.sign(data, 'self-check.bin');
  const failuresBefore = failures;

  verifyDen(key.publicKeyBase64ForDen, signed.signatureBase64, data);

  const flippedData = Buffer.from(data);
  flippedData[0] ^= 0x01;
  let dataFlipFailed = false;
  try {
    verifyDen(key.publicKeyBase64ForDen, signed.signatureBase64, flippedData);
  } catch {
    dataFlipFailed = true;
  }

  const signatureBin = Buffer.from(linesOf(signed.signatureText)[1], 'base64');
  signatureBin[20] ^= 0x01;
  const flippedSignatureText = linesOf(signed.signatureText);
  flippedSignatureText[1] = signatureBin.toString('base64');
  let signatureFlipFailed = false;
  try {
    verifyMinisign(key.publicKeyText, flippedSignatureText.join('\n'), data);
  } catch {
    signatureFlipFailed = true;
  }

  const commentLines = linesOf(signed.signatureText);
  commentLines[2] = `trusted comment: ${signed.trustedComment.replace('file', 'f1le')}`;
  let commentFlipFailed = false;
  try {
    verifyMinisign(key.publicKeyText, commentLines.join('\n'), data);
  } catch {
    commentFlipFailed = true;
  }

  const otherKey = makeKey();
  let keyIdMismatchFailed = false;
  try {
    verifyMinisign(otherKey.publicKeyText, signed.signatureText, data);
  } catch {
    keyIdMismatchFailed = true;
  }

  const ok = failures === failuresBefore
    && dataFlipFailed && signatureFlipFailed && commentFlipFailed && keyIdMismatchFailed;
  report('format self-check', ok, 'good verifies; payload, signature, comment flips and key id mismatch fail');
}

function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(version);
  return match ? match.slice(1).map(Number) : null;
}

function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i += 1) {
    if (left[i] !== right[i]) return left[i] < right[i] ? -1 : 1;
  }
  return 0;
}

function denCurrentVersion() {
  const text = fs.readFileSync(path.join(HERE, '..', '..', 'Cargo.toml'), 'utf8');
  const section = text.split('[workspace.package]')[1];
  const match = section && /^\s*version\s*=\s*"([^"]+)"/m.exec(section);
  if (!match) throw new Error('cannot read the workspace version from Cargo.toml');
  return match[1];
}

async function startServer(caseName, dir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SERVER, '0', caseName, dir], { stdio: ['ignore', 'pipe', 'inherit'] });
    let output = '';
    let ready = false;
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('server did not become ready'));
    }, 15000);
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = /ready port=(\d+)/.exec(output);
      if (match && !ready) {
        ready = true;
        clearTimeout(timer);
        resolve({ child, port: Number(match[1]) });
      }
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!ready) reject(new Error(`server exited with code ${code} before ready`));
    });
  });
}

function stopServer(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.kill();
  });
}

async function fetchManifest(base) {
  const res = await fetch(`${base}/latest.json`);
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { res, text, json };
}

async function fetchPayload(base) {
  const res = await fetch(`${base}${EXE}`);
  return { res, buffer: Buffer.from(await res.arrayBuffer()) };
}

function binDiffCount(a, b) {
  if (a.length !== b.length) return Number.POSITIVE_INFINITY;
  let count = 0;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) count += 1;
  return count;
}

function loadJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function runCase(name, check) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'den-update-rig-'));
  const dir = path.join(root, name);
  fs.mkdirSync(dir, { recursive: true });
  const failuresBefore = failures;
  let child = null;
  try {
    const started = await startServer(name, dir);
    child = started.child;
    await check({ dir, base: `http://127.0.0.1:${started.port}` });
  } catch (error) {
    report(name, false, error.message);
  } finally {
    if (child) await stopServer(child);
    if (failures === failuresBefore) fs.rmSync(root, { recursive: true, force: true });
    else console.log(`kept ${root} for inspection`);
  }
}

async function goodCase({ dir, base }) {
  const original = fs.readFileSync(path.join(dir, 'payload.bin'));
  const key = loadJson(path.join(dir, 'key.json'));
  const { res, json } = await fetchManifest(base);
  const payload = await fetchPayload(base);
  const platform = json?.platforms?.[TARGET];
  let verified = false;
  try {
    verifyDen(key.publicKeyBase64ForDen, platform.signature, payload.buffer);
    verified = true;
  } catch {
    verified = false;
  }
  const newer = json ? compareVersions(json.version, denCurrentVersion()) === 1 : false;
  const ok = res.status === 200
    && json?.version === '99.0.0'
    && platform?.url === `${base}${EXE}`
    && payload.buffer.equals(original)
    && verified
    && newer;
  report('good', ok, `version=${json?.version} bytes=${payload.buffer.length} verified=${verified}`);
}

async function flippedCase({ dir, base }) {
  const original = fs.readFileSync(path.join(dir, 'payload.bin'));
  const key = loadJson(path.join(dir, 'key.json'));
  const { json } = await fetchManifest(base);
  const payload = await fetchPayload(base);
  const signature = json?.platforms?.[TARGET]?.signature;
  let servedFails = false;
  try {
    verifyDen(key.publicKeyBase64ForDen, signature, payload.buffer);
  } catch {
    servedFails = true;
  }
  let originalVerifies = true;
  try {
    verifyDen(key.publicKeyBase64ForDen, signature, original);
  } catch {
    originalVerifies = false;
  }
  const diff = binDiffCount(original, payload.buffer);
  report('flipped', servedFails && originalVerifies && diff === 1, `byte differences=${diff}`);
}

async function otherkeyCase({ dir, base }) {
  const keyA = loadJson(path.join(dir, 'key.json'));
  const keyB = loadJson(path.join(dir, 'key2.json'));
  const { json } = await fetchManifest(base);
  const payload = await fetchPayload(base);
  const signature = json?.platforms?.[TARGET]?.signature;
  let trustedKeyFails = false;
  try {
    verifyDen(keyA.publicKeyBase64ForDen, signature, payload.buffer);
  } catch {
    trustedKeyFails = true;
  }
  let secondKeyVerifies = true;
  try {
    verifyDen(keyB.publicKeyBase64ForDen, signature, payload.buffer);
  } catch {
    secondKeyVerifies = false;
  }
  report('otherkey', trustedKeyFails && secondKeyVerifies, `signed by key2, key id=${keyB.keyIdHex}`);
}

async function nosigCase({ dir, base }) {
  const key = loadJson(path.join(dir, 'key.json'));
  const { json } = await fetchManifest(base);
  const payload = await fetchPayload(base);
  const signature = json?.platforms?.[TARGET]?.signature;
  let failed = false;
  if (signature === '') {
    try {
      verifyDen(key.publicKeyBase64ForDen, signature, payload.buffer);
    } catch {
      failed = true;
    }
  }
  report('nosig', failed, 'empty signature field rejected');
}

async function cutCase({ dir, base }) {
  const original = fs.readFileSync(path.join(dir, 'payload.bin'));
  const res = await fetch(`${base}${EXE}`);
  let received = 0;
  let error = null;
  try {
    for await (const chunk of res.body) received += chunk.length;
  } catch (caught) {
    error = caught;
  }
  report('cut', error !== null && received > 0 && received < original.length, `bytes=${received}/${original.length} error=${error?.cause?.code ?? error?.name}`);
}

async function notnewerCase({ dir, base }) {
  const key = loadJson(path.join(dir, 'key.json'));
  const { json } = await fetchManifest(base);
  const payload = await fetchPayload(base);
  const signature = json?.platforms?.[TARGET]?.signature;
  let verified = false;
  try {
    verifyDen(key.publicKeyBase64ForDen, signature, payload.buffer);
    verified = true;
  } catch {
    verified = false;
  }
  const current = denCurrentVersion();
  const older = json ? compareVersions(json.version, current) === -1 : false;
  report('notnewer', json?.version === '0.0.1' && older && verified, `announced=${json?.version} current=${current}`);
}

async function badjsonCase({ base }) {
  const { res, text, json } = await fetchManifest(base);
  let parseFailed = false;
  try {
    JSON.parse(text);
  } catch {
    parseFailed = true;
  }
  report('badjson', res.status === 200 && parseFailed && json === null, `status=${res.status}`);
}

async function error500Case({ base }) {
  const res = await fetch(`${base}/latest.json`);
  await res.arrayBuffer();
  report('error500', res.status === 500, `status=${res.status}`);
}

async function slowCase({ base }) {
  const started = Date.now();
  let timedOut = false;
  let errorName = '';
  try {
    await fetch(`${base}/latest.json`, { signal: AbortSignal.timeout(2000) });
  } catch (error) {
    timedOut = error.name === 'TimeoutError' || error.name === 'AbortError';
    errorName = error.name;
  }
  const elapsed = Date.now() - started;
  report('slow', timedOut && elapsed >= 1500 && elapsed < 30000, `timeout fired after ${elapsed} ms (${errorName})`);
}

selfCheck();
await runCase('good', goodCase);
await runCase('flipped', flippedCase);
await runCase('otherkey', otherkeyCase);
await runCase('nosig', nosigCase);
await runCase('cut', cutCase);
await runCase('notnewer', notnewerCase);
await runCase('badjson', badjsonCase);
await runCase('error500', error500Case);
await runCase('slow', slowCase);
console.log(failures === 0 ? 'all cases passed' : `${failures} case(s) failed`);
process.exit(failures === 0 ? 0 : 1);
