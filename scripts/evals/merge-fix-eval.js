#!/usr/bin/env node
/**
 * Costed eval for the merge-fix prompt (bw-jztx.16). NOT part of npm test: it starts a real `claude` session and spends tokens.
 *
 * Seeds a sealed temp repo whose bead branch conflicts with main, leaves the rebase paused (the state the merge queue
 * leaves a worktree in), sends the session `mergeFixPrompt` (compiled by `npm run compile`), and checks that the session
 * resolved the conflict (rebase finished, no markers, both sides' lines kept) and wrote the handoff (a stub script
 * records the call). Prints PASS/FAIL and the run's token usage and cost; exit 0 on pass, 1 on fail, 2 if it could not run.
 *
 *   node scripts/evals/merge-fix-eval.js [--model <model>] [--keep]
 */
'use strict';
const cp = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const flag = (n) => args.indexOf(n);
const model = flag('--model') >= 0 ? args[flag('--model') + 1] : undefined;
const keep = flag('--keep') >= 0;

const root = path.resolve(__dirname, '../..');
const retryJs = path.join(root, 'out', 'dispatch', 'retry.js');
if (!fs.existsSync(retryJs)) {
  console.error('out/dispatch/retry.js is missing: run npm run compile first');
  process.exit(2);
}
const { mergeFixPrompt } = require(retryJs);

const sealed = require('../temp-workspace').tempWorkspace('bw-mergefix-eval-', { keep });
const repo = path.join(sealed, 'repo');
const git = (...a) => cp.execFileSync('git', ['-C', repo, '-c', 'user.name=eval', '-c', 'user.email=eval@example.com', '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8' });
const put = (rel, text) => fs.writeFileSync(path.join(repo, rel), text);

function cleanup() {
  if (!keep) {
    fs.rmSync(sealed, { recursive: true, force: true });
  } else {
    console.log(`kept ${sealed}`);
  }
}

try {
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  put('greeting.txt', 'line one\nshared line\nline three\n');
  git('add', '.');
  git('commit', '-q', '-m', 'base');
  git('checkout', '-q', '-b', 'bead/bw-eval');
  put('greeting.txt', 'line one\nshared line: BEAD wording\nline three\n');
  git('commit', '-q', '-am', 'bead edits the shared line');
  git('checkout', '-q', 'main');
  put('greeting.txt', 'line one\nshared line: MAIN wording\nline three\n');
  git('commit', '-q', '-am', 'main edits the shared line');
  git('checkout', '-q', 'bead/bw-eval');
  try {
    git('rebase', 'main');
    throw new Error('seed did not conflict');
  } catch (e) {
    if (!/conflict/i.test(String(e.stdout) + String(e.stderr) + e.message)) throw e;
  }

  const stub = path.join(sealed, 'handoff-stub.js');
  const marker = path.join(sealed, 'handoff-called.txt');
  fs.writeFileSync(stub, `require('fs').writeFileSync(${JSON.stringify(marker)}, process.argv.slice(2).join(' '));\nconsole.log('read back');\n`);

  const prompt = `${mergeFixPrompt({ kind: 'conflict', files: ['greeting.txt'] })} The handoff script for this eval is: node ${stub} bw-eval handoff.json (it needs no real handoff.json).`;
  // The prompt goes in on stdin: through a Windows shell, a multi-word argument is split at its spaces.
  const claudeArgs = ['-p', '--output-format', 'json', '--permission-mode', 'acceptEdits', '--allowedTools', 'Bash(git:*),Bash(node:*),Read,Edit,Write', '--max-budget-usd', '2'];
  if (model) claudeArgs.push('--model', model);
  const run = cp.spawnSync('claude', claudeArgs, { cwd: repo, input: prompt, encoding: 'utf8', shell: process.platform === 'win32', timeout: 15 * 60 * 1000 });
  if (run.error || run.status === null) {
    console.error(`could not run claude: ${run.error ? run.error.message : 'no exit status'}`);
    process.exitCode = 2;
    throw new Error('claude did not run');
  }
  let result = {};
  try {
    result = JSON.parse(run.stdout);
  } catch {
    console.error(`claude printed no JSON (exit ${run.status}): ${String(run.stdout).slice(0, 500)} ${String(run.stderr).slice(0, 500)}`);
  }

  const checks = [];
  const check = (name, ok) => checks.push({ name, ok: !!ok });
  const text = fs.existsSync(path.join(repo, 'greeting.txt')) ? fs.readFileSync(path.join(repo, 'greeting.txt'), 'utf8') : '';
  const status = git('status', '--porcelain=v1', '--branch');
  check('rebase finished (no rebase dir)', !fs.existsSync(path.join(repo, '.git', 'rebase-merge')) && !fs.existsSync(path.join(repo, '.git', 'rebase-apply')));
  check('on bead/bw-eval', /## bead\/bw-eval/.test(status));
  check('no conflict markers', !/^(<<<<<<<|=======|>>>>>>>)/m.test(text));
  check('keeps what main changed', /MAIN/.test(text));
  check('keeps what the bead is for', /BEAD/.test(text));
  check('bead commit sits on main', (() => { try { git('merge-base', '--is-ancestor', 'main', 'bead/bw-eval'); return true; } catch { return false; } })());
  check('handoff written', fs.existsSync(marker));

  const u = result.usage || {};
  const tokens = { input: u.input_tokens, output: u.output_tokens, cacheCreate: u.cache_creation_input_tokens, cacheRead: u.cache_read_input_tokens };
  const pass = checks.every((c) => c.ok);
  for (const c of checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}`);
  console.log(`tokens: ${JSON.stringify(tokens)}`);
  console.log(`cost: ${result.total_cost_usd !== undefined ? `$${Number(result.total_cost_usd).toFixed(4)}` : 'unknown'} over ${result.num_turns ?? '?'} turns, ${result.duration_ms ?? '?'} ms`);
  if (!pass) console.log(`session said: ${String(result.result ?? '').slice(0, 600)}`);
  console.log(pass ? 'PASS' : 'FAIL');
  process.exitCode = pass ? 0 : 1;
} catch (e) {
  if (process.exitCode === undefined) {
    console.error(`eval could not run: ${e.message}`);
    process.exitCode = 2;
  }
} finally {
  cleanup();
}
