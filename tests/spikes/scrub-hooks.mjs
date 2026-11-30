// Cleans a raw hook log for the test fixtures: paths, ids and the user's name are replaced with
// invented values, fields whose name hints at a secret are dropped, everything else stays.
// Usage: node tests/spikes/scrub-hooks.mjs <in.jsonl> <out.jsonl>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const IN = process.argv[2];
const OUT = process.argv[3];
if (!IN || !OUT) throw new Error('usage: node tests/spikes/scrub-hooks.mjs <in.jsonl> <out.jsonl>');

const SCRATCH = process.env.DEN_SCRATCH;
if (!SCRATCH) throw new Error('set DEN_SCRATCH to a scratch folder');
const WORK = process.env.DEN_WORK ?? path.join(SCRATCH, 'work');

const TARGET = String.raw`C:\Users\alex\Projects\api-server`;
const TARGET_HOME = String.raw`C:\Users\alex`;
const HOME = os.homedir();
const slug = (text) => text.replace(/[^A-Za-z0-9]/g, '-');
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const replaceCi = (text, from, to) => text.replace(new RegExp(escape(from), 'gi'), () => to);

const DROPPED = /email|token|key/i;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
const TOOL_USE = /toolu_[A-Za-z0-9]+/g;
const AGENT_FIELDS = new Set(['agent_id', 'agentId']);
const ME = new RegExp(os.userInfo().username.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');

function cleanPaths(text) {
  let out = replaceCi(text, WORK, TARGET);
  out = replaceCi(out, WORK.replace(/\\/g, '/'), TARGET);
  out = replaceCi(out, slug(WORK), slug(TARGET));
  out = replaceCi(out, HOME, TARGET_HOME);
  out = replaceCi(out, HOME.replace(/\\/g, '/'), TARGET_HOME);
  out = out.replace(/(C:\\Users\\alex\\AppData\\Local\\Temp\\claude)\\[^\\"]+\\[^\\"]+\\/gi, '$1\\');
  out = out.replace(/(C:\/Users\/alex\/AppData\/Local\/Temp\/claude)\/[^\/"]+\/[^\/"]+\//gi, '$1/');
  return out;
}

function collect(value, state) {
  if (typeof value === 'string') {
    const clean = cleanPaths(value);
    for (const match of clean.matchAll(UUID)) {
      const key = match[0].toLowerCase();
      if (!state.uuids.has(key)) state.uuids.set(key, `00000000-0000-4000-8000-${String(state.uuids.size + 1).padStart(12, '0')}`);
    }
    for (const match of clean.matchAll(TOOL_USE)) {
      if (!state.tools.has(match[0])) state.tools.set(match[0], `toolu_fake_${state.tools.size + 1}`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) collect(item, state);
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === 'string' && AGENT_FIELDS.has(key)) {
        if (!state.agents.has(item)) state.agents.set(item, `agent_fake_${state.agents.size + 1}`);
      }
      if (key === 'background_tasks' && Array.isArray(item)) {
        for (const task of item) {
          if (task && typeof task.id === 'string' && !state.agents.has(task.id)) {
            state.agents.set(task.id, `agent_fake_${state.agents.size + 1}`);
          }
        }
      }
      collect(item, state);
    }
  }
}

function scrubText(text, state) {
  let out = cleanPaths(text);
  for (const [from, to] of state.uuids) out = replaceCi(out, from, to);
  for (const [from, to] of state.tools) out = replaceCi(out, from, to);
  for (const [from, to] of state.agents) out = replaceCi(out, from, to);
  out = out.replace(ME, 'alex');
  out = out.replace(/margarian/gi, 'alex');
  return out;
}

function scrub(value, state) {
  if (typeof value === 'string') return scrubText(value, state);
  if (Array.isArray(value)) return value.map((item) => scrub(item, state));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      if (DROPPED.test(key)) continue;
      out[key] = scrub(item, state);
    }
    return out;
  }
  return value;
}

const input = fs.readFileSync(IN, 'utf8').split(/\r?\n/).filter(Boolean);
const records = input.map((line) => JSON.parse(line));
const state = { uuids: new Map(), tools: new Map(), agents: new Map() };
for (const record of records) collect(record.body, state);
const cleaned = records.map((record) => JSON.stringify(scrub(record, state)));
fs.writeFileSync(OUT, cleaned.join('\n') + '\n');
console.log(JSON.stringify({ linesIn: input.length, linesOut: cleaned.length, uuids: state.uuids.size, toolUseIds: state.tools.size, agentIds: state.agents.size }));
