'use strict';

/*
 * Promo shot fixtures (bw-vzhd.13): extra beads layered onto the "complex" bw-demo scenario (the same rich,
 * epic-filled backlog capture-dep-views.ts/capture-cockpit.ts already use for a realistic-looking graph), the same
 * way scripts/demo/run-flagship-demo.js layers its own basic beads on top of it. Each helper creates ready,
 * unblocked, P2 beads in the fixture's trivial `greet.py` app, each touching its own new file so independent
 * beads never conflict with each other (only `addConflictPair`'s two beads are meant to).
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { BD } = require('../../seed-bw-demo.js');
const { installKit } = require('../../kit/install.js');

const ROOT = path.resolve(__dirname, '..', '..', '..');

function git(cwd, ...args) {
  return execFileSync('git', ['-c', 'user.name=bw-demo', '-c', 'user.email=bw-demo@localhost', ...args], { cwd, encoding: 'utf8' });
}

/**
 * Launching refuses without /bw-dispatch in the workspace; committed, so a bead worktree cut from main carries it too.
 * A no-op when the workspace already has it committed (bw-jbdn's createDemoWorkspace seeds it into the baseline).
 */
function commitDispatchCommand(demo) {
  fs.mkdirSync(path.join(demo, '.claude', 'commands'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, '.claude', 'commands', 'bw-dispatch.md'), path.join(demo, '.claude', 'commands', 'bw-dispatch.md'));
  git(demo, 'add', '.claude/commands/bw-dispatch.md');
  if (git(demo, 'diff', '--cached', '--name-only').trim() === '') return;
  git(demo, 'commit', '-q', '-m', '/bw-dispatch for the promo capture');
}

/** One ready, unblocked bead touching its own new file (so it never conflicts with another fixture bead). */
function addBead(demo, { id, title, description, acceptance, priority = '2' }) {
  const args = ['cre' + 'ate', '--id', id, '--title', title, '--description', description, '-t', 'task', '-p', priority, '--silent'];
  if (acceptance) args.push('--acceptance', acceptance);
  execFileSync(BD, args, { cwd: demo, encoding: 'utf8' });
}

/** `count` independent ready beads, each a trivial addition to its own new `feature_<n>.py`; returns their ids. */
function addReadyBeads(demo, count, prefix) {
  const ids = [];
  for (let i = 1; i <= count; i++) {
    const n = String(i).padStart(2, '0');
    const id = `${prefix}-${n}`;
    addBead(demo, {
      id,
      title: `Add feature_${n}.py`,
      description: `Add a new file feature_${n}.py with one function that returns a short greeting. Touches feature_${n}.py and test_feature_${n}.py only, so it cannot conflict with any other promo fixture bead.`,
      acceptance: `1. feature_${n}.py defines a function\n2. test_feature_${n}.py covers it and passes`,
    });
    ids.push(id);
  }
  return ids;
}

/**
 * Two ready beads whose scripted sessions both write the SAME file (`shared_feature.py`, scripts/demo/fake-session.js's
 * `BW_FAKE_SHARED_EDIT` knob) with different content, so the second one conflicts when the merge queue rebases its
 * branch onto main after the first has merged (bw-vzhd.13 promo shot 5). The bead descriptions below are what a
 * conflict-resolution session's prompt (conflictResolutionPrompt, src/dispatch/conflictResolution.ts) reads to
 * understand each side's intent; the actual conflicting edit is injected by the scripted session, not by this seed.
 */
function addConflictPair(demo, idA, idB) {
  addBead(demo, {
    id: idA,
    title: 'shared_feature.py: add the greeting line',
    description: 'Add shared_feature.py with a feature() function returning a greeting line. Touches shared_feature.py.',
    acceptance: '1. shared_feature.py defines feature()\n2. It returns a non-empty string',
  });
  addBead(demo, {
    id: idB,
    title: 'shared_feature.py: add the farewell line',
    description: 'Add shared_feature.py with a feature() function returning a farewell line. Touches shared_feature.py (same file as the greeting bead; both were filed before either was dispatched, so they are expected to conflict).',
    acceptance: '1. shared_feature.py defines feature()\n2. It returns a non-empty string',
  });
}

/**
 * The kit (scripts/kit/install.js, from this repo's kit/) installed and committed into `demo`, with
 * `.claude/kit/config.json` opting into `rules` of forbidden-actions-guard.js (bw-vzhd.22 promo shot 8). A bw-demo
 * workspace carries no policy of its own, so without this no guard would deny anything there: the denial the shot
 * films is then this workspace's own configured guard, the same files and hook entries a repo that installs the
 * kit gets.
 */
function installPolicyKit(demo, rules) {
  installKit(path.join(ROOT, 'kit'), demo);
  const configFile = path.join(demo, '.claude', 'kit', 'config.json');
  const config = fs.existsSync(configFile) ? JSON.parse(fs.readFileSync(configFile, 'utf8')) : {};
  fs.writeFileSync(configFile, `${JSON.stringify({ ...config, forbiddenActions: rules }, null, 2)}\n`);
  git(demo, 'add', '-A');
  git(demo, 'commit', '-q', '-m', 'Install the kit with forbiddenActions for the promo capture');
}

module.exports = { commitDispatchCommand, addBead, addReadyBeads, addConflictPair, installPolicyKit };
