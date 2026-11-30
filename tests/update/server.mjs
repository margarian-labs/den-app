import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { makeKey } from './minisign.mjs';

const CASES = ['good', 'flipped', 'otherkey', 'nosig', 'cut', 'notnewer', 'badjson', 'error500', 'slow'];

function usage() {
  console.error('usage: node tests/update/server.mjs <port> <case> <dir>');
  console.error(`cases: ${CASES.join(', ')}`);
}

function loadOrCreateKey(file) {
  if (fs.existsSync(file)) return makeKey(JSON.parse(fs.readFileSync(file, 'utf8')));
  const key = makeKey();
  fs.writeFileSync(file, JSON.stringify(key.keyData, null, 2));
  return key;
}

function loadPayload(file) {
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, Buffer.from('Den update rig placeholder payload\n'.repeat(128), 'utf8'));
  }
  return fs.readFileSync(file);
}

function manifest(caseName, baseUrl, version, signature) {
  return JSON.stringify(
    {
      version,
      notes: `den update rig case ${caseName}`,
      pub_date: new Date().toISOString(),
      platforms: {
        'windows-x86_64': { url: `${baseUrl}/Den-setup.exe`, signature },
      },
    },
    null,
    2,
  );
}

function send(res, status, contentType, body) {
  res.writeHead(status, { 'content-type': contentType, 'content-length': Buffer.byteLength(body) });
  res.end(body);
}

function respond(state, req, res) {
  const pathname = (req.url ?? '/').split('?')[0];
  if (req.method !== 'GET') return send(res, 405, 'text/plain', 'method not allowed\n');
  if (pathname === '/latest.json') {
    if (state.caseName === 'error500') return send(res, 500, 'text/plain', 'update endpoint failed\n');
    if (state.caseName === 'badjson') return send(res, 200, 'application/json', 'this is not json {\n');
    return send(res, 200, 'application/json', state.latestJson);
  }
  if (pathname === '/Den-setup.exe') {
    if (state.caseName === 'cut') {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(state.payload.length),
      });
      res.write(state.payload.subarray(0, Math.floor(state.payload.length / 2)), () => res.destroy());
      return;
    }
    const body = state.caseName === 'flipped' ? state.flippedPayload : state.payload;
    return send(res, 200, 'application/octet-stream', body);
  }
  send(res, 404, 'text/plain', 'not found\n');
}

function main() {
  const [portArg, caseName, dirArg] = process.argv.slice(2);
  if (!portArg || !caseName || !dirArg) {
    usage();
    process.exit(2);
  }
  if (!CASES.includes(caseName)) {
    usage();
    process.exit(2);
  }
  const port = Number(portArg);
  if (!Number.isInteger(port) || port < 0) {
    usage();
    process.exit(2);
  }

  fs.mkdirSync(dirArg, { recursive: true });
  const payload = loadPayload(path.join(dirArg, 'payload.bin'));
  const key = loadOrCreateKey(path.join(dirArg, 'key.json'));

  const flippedPayload = Buffer.from(payload);
  flippedPayload[Math.floor(flippedPayload.length / 2)] ^= 0xff;

  let version = '99.0.0';
  let signature = key.sign(payload).signatureBase64;
  if (caseName === 'otherkey') {
    signature = loadOrCreateKey(path.join(dirArg, 'key2.json')).sign(payload).signatureBase64;
  } else if (caseName === 'nosig') {
    signature = '';
  } else if (caseName === 'notnewer') {
    version = '0.0.1';
  }

  const state = { caseName, payload, flippedPayload, latestJson: null };
  const server = http.createServer((req, res) => {
    if (state.caseName === 'slow') {
      setTimeout(() => respond(state, req, res), 60000);
      return;
    }
    respond(state, req, res);
  });

  server.listen(port, '127.0.0.1', () => {
    const actualPort = server.address().port;
    state.latestJson = manifest(caseName, `http://127.0.0.1:${actualPort}`, version, signature);
    console.log(`den update rig: case=${caseName} payload=${payload.length} bytes dir=${dirArg}`);
    console.log(`ready port=${actualPort}`);
    console.log(`DEN_UPDATE_PUBKEY=${key.publicKeyBase64ForDen}`);
  });
}

main();
