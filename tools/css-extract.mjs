// Copies the style block of the static mockup into ui/src/styles/mockup.css, unchanged.
// Usage: node tools/css-extract.mjs <path to den-docs docs/03-design/mockups/v1-layout.html>
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const source = process.argv[2];
if (!source) throw new Error('usage: node tools/css-extract.mjs <v1-layout.html>');

const html = fs.readFileSync(source, 'utf8');
const start = html.indexOf('<style>');
const end = html.indexOf('</style>', start);
if (start < 0 || end < 0) throw new Error('no <style> block in ' + source);
const css = html.slice(start + '<style>'.length, end).replace(/^\n/, '');

let commit = 'unknown';
try {
  commit = execFileSync('git', ['-C', path.dirname(source), 'log', '-1', '--format=%h', '--', path.basename(source)], { encoding: 'utf8' }).trim() || commit;
} catch {}

const header = `/* Generated from den-docs ${path.basename(source)} at ${commit}. Do not edit: run node tools/css-extract.mjs <path>. */\n`;
const out = path.join(ROOT, 'ui', 'src', 'styles', 'mockup.css');
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, header + css);
console.log(`${out}: ${css.split('\n').length} lines from ${commit}`);
