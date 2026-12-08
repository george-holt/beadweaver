#!/usr/bin/env node
'use strict';

/*
 * bw-dnkr: each lifecycle transition the kit hooks make is ONE bd write: claim (bd-claim.js), submit
 * (bd-submit.js; lib/handoff.js's writer is counted in test-handoff.js) and release (bd-session-release.js).
 * Runs the real hooks against a real throwaway bd store, with a preload (NODE_OPTIONS --require) that logs every
 * bd call made through child_process whose subcommand is not a read. Re-runnable:
 *
 *   node kit/test/test-one-write.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const HOOKS_DIR = path.resolve(__dirname, '..', 'hooks');
const { runBd } = require(path.join(HOOKS_DIR, 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');

const PRELOAD = `
const cp = require('child_process');
const fs = require('fs');
const READS = new Set(['show', 'list', 'where', 'count', 'ready', 'search', 'query', 'blocked', 'stats', 'memories', 'prime', 'config', 'version', 'help']);
// On Linux, 'bd' is @beads/bd's node shim (bd.js), which re-spawns the native bd with the same args; this preload
// reaches the shim through NODE_OPTIONS, so it would log the one write twice. The shim's own spawn is not a write.
let inBdShim = false;
try { inBdShim = /[\\\\/]bd\\.js$/.test(fs.realpathSync(process.argv[1] || '')); } catch { /* not a file */ }
for (const fn of ['execFileSync', 'spawnSync', 'execFile', 'spawn']) {
  const orig = cp[fn];
  cp[fn] = function (file, args, ...rest) {
    if (inBdShim) return orig.call(this, file, args, ...rest);
    const a = Array.isArray(args) ? args : [];
    const exe = String(file).replace(/\\\\/g, '/').split('/').pop().toLowerCase();
    if (/^bd(\\.exe)?$/.test(exe)) {
      const sub = a.find((x) => typeof x === 'string' && !x.startsWith('-'));
      if (sub && !READS.has(sub)) fs.appendFileSync(process.env.BW_WRITE_LOG, JSON.stringify({ sub, id: a[a.indexOf(sub) + 1] }) + '\\n');
    }
    return orig.call(this, file, args, ...rest);
  };
}
`;

function git(args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

let sandbox;
let tmp;
let counter = 0;

const showBead = (id) => JSON.parse(runBd(['show', id, '--json'], { cwd: sandbox }).out)[0];

function createBead() {
  const args = ['create', `--title=bead ${++counter}`, '--type=task', '--priority=2', '--acceptance=1. It works.', '--json'];
  return JSON.parse(runBd(args, { cwd: sandbox }).out).id;
}

/** Runs a hook and returns {code, out, writes}: the bd writes it made, as [{sub, id}]. */
function run(script, sessionId, args, cwd) {
  const log = path.join(tmp, `writes-${++counter}.log`);
  fs.writeFileSync(log, '');
  const preload = path.join(tmp, 'preload.js');
  let code = 0;
  let out = '';
  try {
    out = execFileSync('node', [path.join(HOOKS_DIR, script), ...args], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CLAUDE_CODE_SESSION_ID: sessionId,
        BW_WRITE_LOG: log,
        NODE_OPTIONS: `${process.env.NODE_OPTIONS || ''} --require ${JSON.stringify(preload)}`.trim(),
      },
    });
  } catch (e) {
    code = typeof e.status === 'number' ? e.status : 1;
    out = (e.stdout || '') + (e.stderr || '');
  }
  const writes = fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return { code, out, writes };
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

function sleep(ms) {
  execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

function setup() {
  tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'one-write-tmp-'));
  fs.writeFileSync(path.join(tmp, 'preload.js'), PRELOAD);
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'one-write-test-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['-C', sandbox, 'config', 'user.email', 'test@example.com']);
  git(['-C', sandbox, 'config', 'user.name', 'Test']);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['-C', sandbox, 'add', '.']);
  git(['-C', sandbox, 'commit', '-q', '-m', 'init']);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'ow'],{ cwd: sandbox });
  fs.mkdirSync(path.join(sandbox, '.claude', 'kit'), { recursive: true });
  fs.writeFileSync(path.join(sandbox, '.claude', 'kit', 'config.json'), JSON.stringify({ dispatchHumanLabel: true }));
}

function teardown() {
  try {
    git(['-C', sandbox, 'worktree', 'prune']);
  } catch {
    /* best effort */
  }
  try {
    runBd(['dolt', 'stop'], { cwd: sandbox });
    sleep(750);
  } catch {
    /* best effort */
  }
  for (const dir of [sandbox, tmp]) {
    for (let attempt = 1; attempt <= 8; attempt++) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
        break;
      } catch (e) {
        if (attempt === 8) console.warn(`(cleanup) could not remove ${dir}: ${e.message}`);
        else sleep(500);
      }
    }
  }
}

const only = (r, id) => {
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(
    r.writes.map((w) => w.sub),
    ['update'],
    `exactly one bd write, an update (got ${JSON.stringify(r.writes)})`
  );
  assert.strictEqual(r.writes[0].id, id, 'on the bead itself');
};

function main() {
  setup();
  try {
    record('1. claim (bd-claim.js, with a workspace) is one bd write', () => {
      const id = createBead();
      only(run('bd-claim.js', 's1', [id, '--with-workspace'], sandbox), id);
    });

    record('2. submit (bd-submit.js) is one bd write', () => {
      const id = createBead();
      assert.strictEqual(run('bd-claim.js', 's2', [id, '--with-workspace'], sandbox).code, 0);
      const wt = showBead(id).metadata.git_worktree_path;
      git(['-C', wt, 'config', 'user.email', 'test@example.com']);
      git(['-C', wt, 'config', 'user.name', 'Test']);
      fs.writeFileSync(path.join(wt, `${id}.txt`), 'work\n');
      git(['-C', wt, 'add', '.']);
      git(['-C', wt, 'commit', '-q', '-m', `work ${id}`]);
      const hf = path.join(tmp, `h${++counter}.json`);
      fs.writeFileSync(
        hf,
        JSON.stringify({
          outcome: 'done',
          summary: 'Did it',
          handoff: 'Review it',
          tests_touched: [],
          ac_evidence: [{ criterion: 1, met: true, evidence: 'ran it' }],
        })
      );
      only(run('bd-submit.js', 's2', [id, hf], wt), id);
    });

    record('3. release (bd-session-release.js) is one bd write', () => {
      const id = createBead();
      assert.strictEqual(run('bd-claim.js', 's3', [id], sandbox).code, 0);
      only(run('bd-session-release.js', 's3', [id, '--done=d', '--remaining=r', '--verification=v', '--blocker=none'], sandbox), id);
    });

    record('4. abandon (bd-abandon.js) is one bd write', () => {
      const id = createBead();
      assert.strictEqual(run('bd-claim.js', 's4', [id], sandbox).code, 0);
      only(run('bd-abandon.js', 's4', [id, '--reason=premise contradicted'], sandbox), id);
    });
  } finally {
    teardown();
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}

main();
