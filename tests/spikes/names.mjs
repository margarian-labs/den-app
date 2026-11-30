import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startDen } from './den-driver.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = process.env.DEN_OUT;
if (!OUT) throw new Error('set DEN_OUT');
const NAMES = path.join(ROOT, 'target-oc', 'names');
const WORK = path.join(NAMES, 'work');
const HOOKS = path.join(NAMES, 'hooks.jsonl');
const STATUS = path.join(NAMES, 'status.jsonl');
const GIT = (args) => {
  const r = spawnSync('git', ['-C', WORK, ...args], { encoding: 'utf8' });
  return { status: r.status, out: (r.stdout ?? '') + (r.stderr ?? '') };
};
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(HOOKS, { force: true });
fs.rmSync(STATUS, { force: true });
const results = {};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The panel splits the args field on U+0020 with no quoting (ui/dev/panel.ts:320),
// so quotes stay literal and a multi-word argument never survives as one token.
// Joining words with U+00A0 keeps one token in the panel and one argv element for
// claude, and reads as a space on screen.
const NBSP = '\u00a0';
const one = (words) => words.join(NBSP);
const PROMPT = one([
  'Reply', 'with', 'the', 'single', 'word', 'ok', 'and', 'nothing', 'else.', 'The', 'file', 'is',
  String.raw`C:\Users\alex\My`, String.raw`Notes\todo.txt`,
]);
const argsField = (settings, name) => `--model haiku --permission-mode default --settings ${settings} --name ${name} ${PROMPT}`;

const { page, stop } = await startDen({ exe: process.env.DEN_EXE, port: 9345, env: { DEN_DEV: '1' }, page: 'dev/index.html', userDataFolder: path.join(OUT, 'profile-names') });

const screen = () => page.evaluate(`[...document.querySelectorAll('.xterm-rows > div')].map((r) => r.textContent.replace(/\\u00a0/g, ' ').trimEnd()).join('\\n')`);
const shot = (name) => page.screenshot(path.join(OUT, `names-${name}.png`));
const focus = () => page.evaluate(`document.querySelector('.xterm-helper-textarea').focus()`);
const type = async (text) => { await focus(); await page.type(text); };
const enter = () => page.key('Enter', 'Enter', 13, { text: '\r' });
const countDots = (text) => (text.match(/●/g) ?? []).length;

async function until(what, test, timeoutMs = 30_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const text = await screen();
    if (test(text)) return text;
    if (Date.now() > end) throw new Error(`timeout: ${what}\n--- screen\n${text}`);
    await sleep(150);
  }
}

async function reachPrompt(where) {
  const end = Date.now() + 90_000;
  for (;;) {
    const text = await screen();
    if (/Quick safety check/i.test(text)) {
      await shot(`${where}-trust`);
      results[`${where}TrustDialog`] = 'accepted (Yes, I trust this folder)';
      await focus();
      await page.key('ArrowDown', 'ArrowDown', 40);
      await enter();
      await sleep(2000);
      continue;
    }
    if (/external CLAUDE\.md file imports/i.test(text)) {
      await shot(`${where}-imports`);
      results[`${where}ImportsDialog`] = 'answered with the marked default (No, disable external imports)';
      await focus();
      await enter();
      await sleep(2000);
      continue;
    }
    if (/auto mode your default/i.test(text)) {
      await shot(`${where}-auto-mode`);
      results[`${where}AutoMode`] = 'Esc pressed, the default was not changed';
      await focus();
      await page.key('Escape', 'Escape', 27);
      await sleep(2000);
      continue;
    }
    if (/❯/.test(text) && !/Enter to confirm/.test(text)) return text;
    if (Date.now() > end) throw new Error(`no prompt: ${where}\n--- screen\n${text}`);
    await sleep(300);
  }
}

async function launch(args) {
  await page.evaluate(`(() => {
    const [program, input, cwd, cols, rows] = document.querySelectorAll('.launch input');
    program.value = ''; input.value = ${JSON.stringify(args)}; cwd.value = ${JSON.stringify(WORK)};
    cols.value = 120; rows.value = 30;
    document.querySelector('.launch button').click();
  })()`);
  await page.waitFor(`document.querySelector('.xterm-rows') !== null`, { timeoutMs: 20_000 });
}

async function waitReply(word, before, timeoutMs) {
  const text = await until(`reply ${word}`, (t) => {
    if (countDots(t) <= before) return false;
    return t.split('\n').some((l) => l.trimStart().startsWith('●') && new RegExp(`\\b${word}\\b`).test(l));
  }, timeoutMs);
  const lines = text.split('\n').filter((l) => l.trimStart().startsWith('●'));
  return lines.at(-1).trim();
}

async function exitSession(where, worktree) {
  await type('/exit');
  await sleep(900);
  await enter();
  if (worktree) {
    const dialog = await until('worktree exit dialog', (t) => /Exiting worktree session/i.test(t), 30_000);
    results[`${where}ExitDialog`] = dialog.split('\n').filter((l) => /worktree|named|resume/i.test(l)).map((l) => l.trim()).join(' | ');
    await shot(`${where}-exit-dialog`);
    await enter();
  }
  await page.waitFor(`/exited/.test([...document.querySelectorAll('.term-row .info')].at(-1)?.textContent ?? '')`, { timeoutMs: 30_000 });
  await sleep(2000);
  const text = await screen();
  fs.writeFileSync(path.join(OUT, `names-${where}-screen.txt`), text + '\n');
  await shot(`${where}-final`);
  return text;
}

const hookSnapshot = (uptoLines) => {
  const all = fs.existsSync(HOOKS) ? fs.readFileSync(HOOKS, 'utf8').trim().split('\n') : [];
  return all.slice(0, uptoLines).map((l) => {
    const j = JSON.parse(l);
    return { event: j.event, session_id: (j.input?.session_id ?? '').slice(0, 8), session_title: j.input?.session_title ?? null, cwd: (j.input?.cwd ?? '').replace(WORK, '<work>').split('\\').slice(-3).join('\\') };
  });
};
const hookLines = () => (fs.existsSync(HOOKS) ? fs.readFileSync(HOOKS, 'utf8').trim().split('\n').length : 0);

try {
  await page.waitFor(`document.querySelector('.launch button') !== null`);

  results.argsFieldRunA = argsField(path.join(NAMES, 'settings.json'), one(['Spike', 'twelve']));
  await launch(results.argsFieldRunA);
  await reachPrompt('runA');
  await until('prompt shown as sent', (t) => /single word ok/.test(t) && /todo\.txt/.test(t), 30_000);
  const dotsA = countDots(await screen());
  results.runA = { promptShown: true, nameAtStartOnScreen: /Spike twelve/.test(await screen()), reply: await waitReply('ok', dotsA, 90_000) };
  results.runA.sessionId = await page.evaluate(`(async () => (await window.__TAURI__.core.invoke('terminal_list'))[0].claudeSessionId)()`);
  await shot('runA-prompt');
  results.runA.hooksBeforeRename = hookSnapshot(hookLines());

  await sleep(1500);
  await type('/rename Spike renamed');
  await sleep(900);
  await enter();
  await sleep(5000);
  results.runA.nameAfterRenameOnScreen = /Spike renamed/.test(await screen());
  await shot('runA-renamed');

  const dotsA2 = countDots(await screen());
  await type('Reply with the single word two');
  await sleep(300);
  await enter();
  results.runA.secondReply = await waitReply('two', dotsA2, 90_000);
  results.runA.hooksAfterRename = hookSnapshot(hookLines());
  await sleep(1000);
  await exitSession('runA', false);
  results.runA.hooksAfterExit = hookSnapshot(hookLines());

  const hooksB = hookLines();
  await launch(argsField(path.join(NAMES, 'settings.json'), one(['Spike', 'twelve'])).replace(' --name', ' --worktree spike-wt --name'));
  await reachPrompt('runB');
  const dotsB = countDots(await screen());
  results.runB = { startedInWorktree: /worktrees\\spike-wt/.test(await screen()) };
  results.runB.reply = await waitReply('ok', dotsB, 90_000);
  await shot('runB-prompt');
  results.runB.worktreesDuring = GIT(['worktree', 'list', '--porcelain']).out;
  results.runB.hooks = hookSnapshot(hookLines()).slice(hooksB);
  const extra = results.runB.worktreesDuring.split('\n\n').map((block) => {
    const lines = block.split('\n').filter(Boolean);
    const e = {};
    for (const l of lines) {
      if (l.startsWith('branch ')) e.branch = l.slice(7).replace('refs/heads/', '');
      else if (l.startsWith('worktree ')) e.worktree = l.slice(9);
    }
    return e;
  }).find((e) => e.worktree && path.resolve(e.worktree) !== path.resolve(WORK));
  results.runB.worktree = extra ?? null;
  await exitSession('runB', true);
  results.runB.worktreesAfterExit = GIT(['worktree', 'list', '--porcelain']).out;
  if (extra) {
    let removed = GIT(['worktree', 'remove', '--force', extra.worktree]);
    if (removed.status !== 0 && /locked/i.test(removed.out)) {
      results.runB.unlock = GIT(['worktree', 'unlock', extra.worktree]);
      removed = GIT(['worktree', 'remove', '--force', extra.worktree]);
    }
    results.runB.removed = removed;
    if (extra.branch) results.runB.branchDeleted = GIT(['branch', '-D', extra.branch]);
  }
  results.runB.afterCleanup = GIT(['worktree', 'list', '--porcelain']).out;

  await launch(argsField(path.join(NAMES, 'settings-title.json'), one(['Spike', 'hook'])));
  await reachPrompt('runC');
  const dotsC = countDots(await screen());
  results.runC = { reply: await waitReply('ok', dotsC, 90_000) };
  results.runC.sessionId = await page.evaluate(`(async () => (await window.__TAURI__.core.invoke('terminal_list')).at(-1).claudeSessionId)()`);
  results.runC.hooksAfterStart = hookSnapshot(hookLines()).slice(-2);
  const dotsC2 = countDots(await screen());
  await type('Reply with the single word four');
  await sleep(300);
  await enter();
  results.runC.secondReply = await waitReply('four', dotsC2, 90_000);
  await sleep(3000);
  results.runC.hooksAfterSecond = hookSnapshot(hookLines()).slice(-3);
  results.runC.nameOnScreen = /Hook named three/.test(await screen());
  await shot('runC');
  await exitSession('runC', false);

  results.statusAfterAll = fs.existsSync(STATUS)
    ? fs.readFileSync(STATUS, 'utf8').trim().split('\n').map((l) => {
      const j = JSON.parse(l);
      return { session_id: j.session_id.slice(0, 8), session_name: j.session_name ?? null, prompt_id: j.prompt_id ? j.prompt_id.slice(0, 8) : null, cwd: (j.cwd ?? '').split('\\').slice(-2).join('\\') };
    })
    : [];
  results.error = null;
} catch (error) {
  results.error = String(error.message ?? error);
  await shot('fail').catch(() => {});
} finally {
  fs.writeFileSync(path.join(OUT, 'names.json'), JSON.stringify(results, null, 1) + '\n');
  console.log(JSON.stringify(results, null, 1));
  await stop();
}
