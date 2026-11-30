import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { attach } from '../tests/cdp.mjs';
import { launchEdge } from '../tests/ui/shot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'app', 'icons', 'src');
const OUT = path.join(ROOT, 'app', 'icons');

const ICON_SIZES = [16, 20, 24, 30, 32, 36, 40, 48, 60, 64, 72, 96, 256];
const ICO_KEYS = new Map(ICON_SIZES.map((s) => [s, s <= 20 ? 'small' + s : 'big' + s]));

const DRAWS = [
  { file: 'den-16.svg', at: [[16, 'small16'], [20, 'small20']] },
  { file: 'den.svg', at: ICON_SIZES.filter((s) => s > 20).map((s) => [s, 'big' + s]) },
  { file: 'den-tray-needs-16.svg', at: [[16, 'needs16']] },
  { file: 'den-tray-needs.svg', at: [[32, 'needs32']] },
  { file: 'den-overlay-16.svg', at: [[16, 'overlay16'], [32, 'overlay32']] },
];

const RAW = [
  ['tray-16.rgba', 'small16'],
  ['tray-32.rgba', 'big32'],
  ['tray-needs-16.rgba', 'needs16'],
  ['tray-needs-32.rgba', 'needs32'],
  ['overlay-16.rgba', 'overlay16'],
  ['overlay-32.rgba', 'overlay32'],
  ['window-16.rgba', 'small16'],
  ['window-32.rgba', 'big32'],
];

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

export function encodePng(rgba, width, height) {
  if (rgba.length !== width * height * 4) throw new Error('encodePng: rgba length ' + rgba.length + ' does not match ' + width + 'x' + height);
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

export function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);
  const dir = Buffer.alloc(16 * entries.length);
  let offset = 6 + dir.length;
  entries.forEach((entry, i) => {
    const at = i * 16;
    dir[at] = entry.size >= 256 ? 0 : entry.size;
    dir[at + 1] = entry.size >= 256 ? 0 : entry.size;
    dir.writeUInt16LE(1, at + 4);
    dir.writeUInt16LE(32, at + 6);
    dir.writeUInt32LE(entry.png.length, at + 8);
    dir.writeUInt32LE(offset, at + 12);
    offset += entry.png.length;
  });
  return Buffer.concat([header, dir, ...entries.map((e) => e.png)]);
}

function b64Expression(file, size) {
  return `(() => {
    const img = window.__icons[${JSON.stringify(file)}];
    const canvas = document.createElement('canvas');
    canvas.width = ${size};
    canvas.height = ${size};
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, ${size}, ${size});
    const data = new Uint8Array(ctx.getImageData(0, 0, ${size}, ${size}).data.buffer);
    let s = '';
    for (let i = 0; i < data.length; i += 0x8000) s += String.fromCharCode.apply(null, data.subarray(i, i + 0x8000));
    return btoa(s);
  })()`;
}

async function loadSvg(page, file) {
  const svg = fs.readFileSync(path.join(SRC, file));
  const url = 'data:image/svg+xml;base64,' + svg.toString('base64');
  await page.evaluate(`new Promise((resolve, reject) => {
    window.__icons = window.__icons || {};
    const img = new Image();
    img.onload = () => { window.__icons[${JSON.stringify(file)}] = img; resolve(true); };
    img.onerror = () => reject(new Error('image failed to load: ' + ${JSON.stringify(file)}));
    img.src = ${JSON.stringify(url)};
  })`);
}

async function grab(page, file, size) {
  const b64 = await page.evaluate(b64Expression(file, size));
  const data = Buffer.from(b64, 'base64');
  if (data.length !== size * size * 4) throw new Error('grab: ' + file + ' at ' + size + ' got ' + data.length + ' bytes, want ' + size * size * 4);
  return data;
}

async function capture() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'den-icons-'));
  let edge = null;
  let page = null;
  try {
    edge = await launchEdge(tmp, { width: 800, height: 600 });
    page = await attach(edge.port);
    const frames = new Map();
    for (const draw of DRAWS) {
      await loadSvg(page, draw.file);
      for (const [size, key] of draw.at) frames.set(key, { size, data: await grab(page, draw.file, size) });
    }
    return frames;
  } finally {
    if (page) await page.close().catch(() => {});
    if (edge) await edge.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function writeOutputs(frames) {
  const frame = (key) => {
    const f = frames.get(key);
    if (!f) throw new Error('writeOutputs: no frame ' + key);
    return f;
  };
  const entries = ICON_SIZES.map((size) => {
    const f = frame(ICO_KEYS.get(size));
    return { size, png: encodePng(f.data, size, size) };
  });
  const files = new Map([['icon.ico', encodeIco(entries)]]);
  for (const [name, key] of RAW) {
    const f = frame(key);
    files.set(name, f.data);
  }
  const big256 = frame('big256');
  files.set('den-256.png', encodePng(big256.data, 256, 256));
  for (const [name, data] of files) {
    fs.writeFileSync(path.join(OUT, name), data);
    console.log(name + ' ' + data.length + ' bytes');
  }
}

function readIcoSizes(buf) {
  if (buf.length < 6) return null;
  const count = buf.readUInt16LE(4);
  if (buf.length < 6 + count * 16) return null;
  const sizes = [];
  for (let i = 0; i < count; i++) {
    const w = buf[6 + i * 16];
    const h = buf[6 + i * 16 + 1];
    if (w !== h) return null;
    sizes.push(w === 0 ? 256 : w);
  }
  return sizes;
}

function checkOutputs() {
  const problems = [];
  const expectedRgba = [
    ['tray-16.rgba', 16],
    ['tray-32.rgba', 32],
    ['tray-needs-16.rgba', 16],
    ['tray-needs-32.rgba', 32],
    ['overlay-16.rgba', 16],
    ['overlay-32.rgba', 32],
    ['window-16.rgba', 16],
    ['window-32.rgba', 32],
  ];

  const ico = path.join(OUT, 'icon.ico');
  if (!fs.existsSync(ico)) {
    problems.push('icon.ico is missing');
    console.log('icon.ico missing');
  } else {
    const buf = fs.readFileSync(ico);
    const sizes = readIcoSizes(buf);
    if (!sizes) {
      problems.push('icon.ico is not a readable ICO');
      console.log('icon.ico ' + buf.length + ' bytes, unreadable entries');
    } else {
      console.log('icon.ico ' + buf.length + ' bytes, entries: ' + sizes.join(', '));
      if (sizes.length !== ICON_SIZES.length || sizes.some((s, i) => s !== ICON_SIZES[i])) {
        problems.push('icon.ico entries are [' + sizes.join(', ') + '], want [' + ICON_SIZES.join(', ') + ']');
      }
    }
  }

  for (const [name, size] of expectedRgba) {
    const file = path.join(OUT, name);
    if (!fs.existsSync(file)) {
      problems.push(name + ' is missing');
      console.log(name + ' missing');
      continue;
    }
    const buf = fs.readFileSync(file);
    console.log(name + ' ' + buf.length + ' bytes');
    if (buf.length !== size * size * 4) problems.push(name + ' is ' + buf.length + ' bytes, want ' + size * size * 4);
  }

  const png = path.join(OUT, 'den-256.png');
  if (!fs.existsSync(png)) {
    problems.push('den-256.png is missing');
    console.log('den-256.png missing');
  } else {
    console.log('den-256.png ' + fs.statSync(png).size + ' bytes');
  }

  for (const p of problems) console.error('FAIL: ' + p);
  return problems.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    process.exit(checkOutputs());
  } else {
    const frames = await capture();
    writeOutputs(frames);
  }
}
