'use strict';
// Run: node --test scripts/kit/session-events.test.js
//
// bw-sheg: a manual /bead session's claim, submit and release write the same `session` started/ended
// events the dispatcher writes for a dispatched session (src/dispatch/sessionEvents.ts). Builds a
// throwaway git+bd sandbox and runs the real kit scripts, as kit/test/test-submit.js does.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const HOOKS = path.join(__dirname, '..', '..', 'kit', 'hooks');
const { runBd } = require(path.join(HOOKS, 'lib', 'bd-common'));
const { initStore } = require('../../kit/test/prepared-store');

// An independent reading of src/dispatch/events.ts's contract for the `session` kind (not a require of
// it: kit/ ships without src/), so this checks the kit's output against the contract, not against itself.
const SESSION_EDGES = new Set(['started', 'resumed', 'went-quiet', 'active-again', 'ended']);
function sessionEventOf(text) {
  if (typeof text !== 'string' || !text.startsWith('bw-event ')) return undefined;
  const b = JSON.parse(text.slice('bw-event '.length));
  if (b.v !== 1 || typeof b.at !== 'string' || Number.isNaN(Date.parse(b.at)) || b.kind !== 'session') return undefined;
  if (!SESSION_EDGES.has(b.edge) || (b.source !== 'dispatcher' && b.source !== 'manual')) return undefined;
  return b;
}

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms) => execFileSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);

let sandbox;
let tmp;
let counter = 0;

function run(script, sessionId, args, cwd) {
  try {
    return { code: 0, out: execFileSync(process.execPath, [path.join(HOOKS, script), ...args], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_SESSION_ID: sessionId } }) };
  } catch (e) {
    return { code: typeof e.status === 'number' ? e.status : 1, out: (e.stdout || '') + (e.stderr || '') };
  }
}

const show = (id) => JSON.parse(runBd(['show', id, '--json'], { cwd: sandbox }).out)[0];
// bw-kszn: session events are lines in the bead's local log, not Dolt comments.
const sessionEvents = (id) => {
  const file = path.join(sandbox, '.beads', 'bw-events', `${id}.jsonl`);
  const lines = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n') : [];
  return lines.map((text) => sessionEventOf(text)).filter(Boolean);
};
const strip = ({ v, at, ...rest }) => rest; // eslint-disable-line no-unused-vars

/** A bead claimed with its worktree and one commit on its branch. */
function claimed() {
  const id = JSON.parse(runBd(['create', `--title=bead ${++counter}`, '--type=task', '--priority=2', '--acceptance=1. It works.', '--json'], { cwd: sandbox }).out).id;
  const sid = `s${++counter}`;
  const c = run('bd-claim.js', sid, [id, '--with-workspace'], sandbox);
  assert.strictEqual(c.code, 0, c.out);
  const wt = show(id).metadata.git_worktree_path;
  git(['config', 'user.email', 'test@example.com'], wt);
  git(['config', 'user.name', 'Test'], wt);
  fs.writeFileSync(path.join(wt, `${id}.txt`), 'work\n');
  git(['add', '.'], wt);
  git(['commit', '-q', '-m', `work ${id}`], wt);
  return { id, sid, wt };
}

test.before(() => {
  tmp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-session-events-h-'));
  sandbox = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bw-session-events-')).replace(/\\/g, '/');
  git(['init', '-q', '-b', 'master', sandbox]);
  git(['config', 'user.email', 'test@example.com'], sandbox);
  git(['config', 'user.name', 'Test'], sandbox);
  fs.writeFileSync(path.join(sandbox, 'README.md'), 'sandbox\n');
  git(['add', '.'], sandbox);
  git(['commit', '-q', '-m', 'init'], sandbox);
  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'se'],{ cwd: sandbox });
  fs.mkdirSync(path.join(sandbox, '.claude', 'kit'), { recursive: true });
  fs.writeFileSync(path.join(sandbox, '.claude', 'kit', 'config.json'), JSON.stringify({ dispatchHumanLabel: true }));
});

test.after(() => {
  try {
    git(['worktree', 'prune'], sandbox);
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
      } catch {
        if (attempt < 8) sleep(500); // a just-exited dolt server can briefly hold a file lock on Windows
      }
    }
  }
});

test('claim writes a manual session started event', () => {
  const b = claimed();
  assert.deepStrictEqual(sessionEvents(b.id).map(strip), [{ kind: 'session', edge: 'started', source: 'manual' }]);
});

test('submit writes a manual session ended event, outcome submitted', () => {
  const b = claimed();
  const handoff = path.join(tmp, `h${++counter}.json`);
  fs.writeFileSync(handoff, JSON.stringify({ outcome: 'done', summary: 'Did it', handoff: 'Review it', tests_touched: [], ac_evidence: [{ criterion: 1, met: true, evidence: 'ran it' }] }));
  const r = run('bd-submit.js', b.sid, [b.id, handoff], b.wt);
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(sessionEvents(b.id).map(strip), [
    { kind: 'session', edge: 'started', source: 'manual' },
    { kind: 'session', edge: 'ended', source: 'manual', outcome: 'submitted' },
  ]);
});

test('release writes a manual session ended event, outcome released', () => {
  const b = claimed();
  const r = run('bd-session-release.js', b.sid, [b.id, '--done=half', '--remaining=half', '--verification=none yet', '--blocker=waiting on the human\'s approval'], b.wt);
  assert.strictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(sessionEvents(b.id).map(strip), [
    { kind: 'session', edge: 'started', source: 'manual' },
    { kind: 'session', edge: 'ended', source: 'manual', outcome: 'released' },
  ]);
});

test('a refused submit writes no ended event', () => {
  const b = claimed();
  const r = run('bd-submit.js', 'someone-else', [b.id, path.join(tmp, 'missing.json')], b.wt);
  assert.notStrictEqual(r.code, 0, r.out);
  assert.deepStrictEqual(sessionEvents(b.id).map((e) => e.edge), ['started']);
});
