#!/usr/bin/env node
'use strict';

/*
 * bw-hete: the clean-install epic (bw-thax) from the user's point of view. A throwaway repo with the bead id prefix `acme`
 * (not `bw-`), no author hooks, no `.claude/` of ours, and a stand-in for a machine with an unusual global Claude config.
 * It runs the extension's own compiled code (out/, `npm run compile:tests`) and the real `bd`, and writes one transcript
 * to the bead's media folder (.beads/bw-media/bw-hete/, untracked: `node scripts/demo/media-dir.js bw-hete`).
 *
 *   node scripts/demo/run-bw-hete-demo.js [--out <dir>]
 *
 * Nothing here touches a real repo, `~/.claude` or the live bead store: the repo, the fake config dir and the fake
 * managed-settings dir are all made under the OS temp folder and removed at the end.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');

const ROOT = path.resolve(__dirname, '..', '..');
const OUT = path.join(ROOT, 'out');

const argOut = process.argv.indexOf('--out');
const outDir = argOut > 0 ? path.resolve(process.argv[argOut + 1]) : execFileSync('node', [path.join(__dirname, 'media-dir.js'), 'bw-hete'], { encoding: 'utf8', cwd: ROOT }).trim();
fs.mkdirSync(outDir, { recursive: true });

const lines = [];
let scrub = [];
const say = (s = '') => { for (const b of scrub) s = s.split(b).join('<tmp>'); lines.push(s); console.log(s); };
const step = (title) => { say(''); say(`## ${title}`); say(''); };
const show = (cmd, r) => {
  say(`$ ${cmd}`);
  const text = `${r.stdout || ''}${r.stderr || ''}`.replace(/\r\n/g, '\n').trimEnd();
  say(text === '' ? '(no output)' : text);
};
function sh(cwd, exe, args, env) {
  const viaShell = process.platform === 'win32' && exe === 'bd';
  const argv = viaShell ? args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)) : args;
  const r = spawnSync(exe, argv, { cwd, encoding: 'utf8', env: { ...process.env, ...env }, shell: viaShell });
  show([exe, ...args].join(' '), r);
  return r;
}

async function main() {
  const { detectConfigConflicts } = require(path.join(OUT, 'dispatch', 'configConflicts.js'));
  const { nodeCommandFs } = require(path.join(OUT, 'dispatch', 'commandShadow.js'));
  const { probePrerequisites, prerequisiteMessage } = require(path.join(OUT, 'prerequisites.js'));
  const { initializeBeadStore } = require(path.join(OUT, 'backend', 'stealth.js'));
  const { gitBeadWorkspaces } = require(path.join(OUT, 'dispatch', 'beadWorkspaces.js'));

  const base = tempWorkspace('bw-hete-');
  scrub = [base, base.split(path.sep).join('/')];
  const repo = path.join(base, 'acme-shop');
  const configDir = path.join(base, 'claude-config');
  const managedDir = path.join(base, 'managed');
  fs.mkdirSync(repo, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(managedDir, { recursive: true });
  const gitEnv = { GIT_AUTHOR_NAME: 'Dale', GIT_AUTHOR_EMAIL: 'dale@example.com', GIT_COMMITTER_NAME: 'Dale', GIT_COMMITTER_EMAIL: 'dale@example.com' };

  say('# Demo: first run in a clean repo (bw-hete)');
  say('');
  say('A customer, Dale, opens a repo that has never seen Beadweaver. Its bead ids will start with `acme`, there is no');
  say('`.claude/` folder, no `bd-id` hook, no `bw-` id policy. Everything below ran for real in a throwaway folder.');

  step('1. Prerequisites: git, bd, Claude Code on PATH');
  const missing = await probePrerequisites();
  say(missing.length === 0 ? 'All three found: git, bd, claude.' : prerequisiteMessage(missing));

  step('2. Preflight: Dale\'s global Claude config, clean machine');
  const clean = detectConfigConflicts({ configDir, configDirOverridden: false, managedDir }, nodeCommandFs());
  say(clean.length === 0 ? 'No findings: a launch would go ahead.' : JSON.stringify(clean, null, 2));

  step('3. Preflight: the same machine after IT adds managed settings, a personal CLAUDE.md and a config-dir override');
  fs.writeFileSync(path.join(managedDir, 'managed-settings.json'), JSON.stringify({ hooks: { PreToolUse: [] }, permissions: { deny: ['Bash(git push:*)'] } }));
  fs.writeFileSync(path.join(configDir, 'CLAUDE.md'), '# Dale\'s own rules\nAlways answer in French.\n');
  const found = detectConfigConflicts({ configDir, configDirOverridden: true, managedDir }, nodeCommandFs());
  for (const f of found) {
    say(`- [${f.severity}] ${f.code}: ${f.message}${f.file ? `\n    file: ${f.file}` : ''}`);
  }
  if (found.length === 0) throw new Error('expected findings from the conflicting config');

  step('4. Set up Beadweaver in the repo with the prefix `acme`');
  sh(repo, 'git', ['init', '-q', '-b', 'main'], gitEnv);
  fs.writeFileSync(path.join(repo, 'README.md'), '# acme-shop\n');
  sh(repo, 'git', ['add', '-A'], gitEnv);
  sh(repo, 'git', ['commit', '-q', '-m', 'first commit'], gitEnv);
  initializeBeadStore(repo, { prefix: 'acme', env: { ...process.env, ...gitEnv } });
  say('Beadweaver set up the bead store (initializeBeadStore, prefix acme).');
  sh(repo, 'git', ['status', '--short'], gitEnv);
  say('^ git status is clean after setup: the store is excluded, nothing of Beadweaver is tracked.');

  step('5. Create beads: ids follow the repo\'s own prefix, no --id, no hook');
  const ids = [];
  for (const title of ['Add a cart total to the checkout page', 'Fix the broken product search link']) {
    const r = spawnSync('bd', ['create', `"${title}"`, '--acceptance', '"The change works and a test covers it."', '--json'], { cwd: repo, encoding: 'utf8', env: { ...process.env, ...gitEnv }, shell: true });
    let made;
    try { made = JSON.parse(r.stdout); } catch { throw new Error(`bd create did not print JSON: ${r.stdout}${r.stderr}`); }
    say(`$ bd create "${title}" --acceptance "..."`);
    say(`created ${made.id}  (${made.issue_type}, P${made.priority}, ${made.status})`);
    ids.push(made.id);
  }
  say(`Created: ${ids.join(', ')}`);
  if (!ids.every((id) => /^acme-/.test(id))) throw new Error(`ids do not start with acme-: ${ids}`);
  sh(repo, 'bd', ['list'], gitEnv);

  step('6. Sling: the dispatcher cuts a branch and a worktree for the first bead');
  const ws = await gitBeadWorkspaces(repo).ensure(ids[0]);
  say(`Branch:   ${ws.branch}`);
  say(`Worktree: ${path.relative(repo, ws.path).split(path.sep).join('/')}`);
  sh(repo, 'git', ['worktree', 'list'], gitEnv);

  step('7. The worktree is not shown as untracked');
  sh(repo, 'git', ['status', '--short'], gitEnv);
  say('^ empty: git does not list the worktree. Which rule hides it (a rule in .git/info/exclude, not the repo\'s tracked .gitignore):');
  const ign = sh(repo, 'git', ['check-ignore', '-v', `${path.relative(repo, ws.path).split(path.sep).join('/')}/README.md`], gitEnv);
  if (ign.status !== 0) throw new Error('the worktree is not ignored');
  sh(repo, 'git', ['ls-files', '--others', '--exclude-standard'], gitEnv);
  say('^ no untracked files at all. The repo\'s tracked files are untouched:');
  sh(repo, 'git', ['log', '--stat', '--oneline'], gitEnv);

  fs.writeFileSync(path.join(outDir, 'transcript.md'), `${lines.join('\n')}\n`);
  say('');
  say(`Transcript: ${path.join(outDir, 'transcript.md')}`);
  sh(repo, 'git', ['worktree', 'remove', '--force', ws.path], gitEnv);
  removeTempWorkspace(base);
}

main().catch((e) => { console.error(e); process.exit(1); });
