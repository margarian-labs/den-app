import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKIP = new Set(['Cargo.lock']);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const SAFE_EMAIL = /@([a-z0-9-]+\.)*(example|invalid|test|example\.(com|net|org)|anthropic\.com|users\.noreply\.github\.com)$/i;
const PATTERNS = [
  /[A-Za-z]:\\{1,2}Users\\{1,2}(?!alex\b|you\b|Public\b|Default\b)[A-Za-z0-9._-]+/gi,
  /[A-Za-z]:\/{1,2}Users\/{1,2}(?!alex\b|you\b|Public\b|Default\b)[A-Za-z0-9._-]+/gi,
  /claude\.ai\/code\/session_/g,
  /Claude-Session:/g, // scrub-ok
  /sk-ant-/g, // scrub-ok
  /ghp_[A-Za-z0-9]{20,}/g,
  /github_pat_/g, // scrub-ok
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
  /xox[bp]-/g,
];

function words() {
  const list = (process.env.DEN_SCRUB_WORDS ?? '').split(',').map((w) => w.trim()).filter(Boolean);
  const file = process.env.APPDATA ? path.join(process.env.APPDATA, 'Den', 'scrub-words.txt') : null;
  if (file && fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const word = line.trim();
      if (word && !word.startsWith('#')) list.push(word);
    }
  }
  if (!list.length) return null;
  const escape = (w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(list.map(escape).join('|'), 'gi');
}

const listed = spawnSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 << 20 });
if (listed.status !== 0) {
  console.error((listed.stderr ?? '').trim() || 'git ls-files failed');
  process.exit(1);
}
const files = listed.stdout.split('\n').filter(Boolean);
const wordRe = words();
const hits = [];

for (const file of files) {
  if (file.startsWith('vendor/') || SKIP.has(file)) continue;
  const buf = fs.readFileSync(path.join(ROOT, file));
  if (buf.includes(0)) continue;
  buf.toString('utf8').split(/\r?\n/).forEach((line, i) => {
    if (line.trimEnd().endsWith('scrub-ok')) return;
    const at = `${file}:${i + 1}: `;
    for (const pattern of PATTERNS) for (const m of line.matchAll(pattern)) hits.push(at + m[0]);
    for (const m of line.matchAll(EMAIL)) if (!SAFE_EMAIL.test(m[0])) hits.push(at + m[0]);
    if (wordRe) for (const m of line.matchAll(wordRe)) hits.push(at + m[0]);
  });
}

if (hits.length) {
  console.log(hits.join('\n'));
  process.exit(1);
}
console.log('scrub ok');
