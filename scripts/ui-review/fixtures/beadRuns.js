'use strict';
/**
 * Named fixtures for the bead panel's Runs list (bw-vezu), as data, so the review window can put the panel into a state
 * a reviewer needs. Spec: docs/design/checks.md "Runs on the bead panel"; page: src/views/beadRunsHtml.ts.
 *
 * A fixture here has `screen: 'bead-runs'` and `openArgs` (what the screen's command is given: the bead's id), and its
 * `apply({ workspace })` seeds the isolated demo workspace: run records and logs under `<git-common-dir>/beadweaver/runs/`
 * (what the extension reads), and the bead's own `verify`, `ai_review` and `merged_commit` metadata. Nothing is written
 * outside the workspace, which must be inside the temp root.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { BD, SEEDS } = require('../../seed-bw-demo.js');

const BEAD = SEEDS[0].id; // demo-shout: a seeded bead of the demo workspace

const sh = (cwd, file, args) => execFileSync(file, args, { cwd, encoding: 'utf8', env: { ...process.env, DO_NOT_TRACK: '1' } }).trim();

function assertInTempRoot(workspace) {
  const root = fs.realpathSync(os.tmpdir());
  const rel = path.relative(root, fs.realpathSync(workspace));
  if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) {
    throw new Error(`refusing to apply a fixture: the workspace ${workspace} is outside the temp root ${root}`);
  }
}

const MIN = 60_000;

/** A record and its log: `steps` are [command, exitCode, seconds, outputLines], run in order from `startedAt`. */
function writeRun(dir, { id, check, source, beads, commit, startedAt, steps, planned, state, couldNotRun, extra }) {
  const log = [];
  let at = startedAt;
  let line = 1;
  const commands = [];
  for (const [command, exitCode, seconds, output] of steps) {
    const end = at + seconds * 1000;
    commands.push({ command, startedAt: new Date(at).toISOString(), endedAt: new Date(end).toISOString(), exitCode, logLine: line });
    const text = `$ ${command}\n${output}\n[exit ${exitCode}, ${seconds * 1000} ms]\n\n`;
    log.push(text);
    line += text.split('\n').length - 1;
    at = end;
  }
  const logPath = path.join(dir, `${id}.log`).split(path.sep).join('/');
  fs.writeFileSync(logPath, log.join(''));
  const record = {
    id, check, source, beads, ...(commit ? { commit } : {}), state, startedAt: new Date(startedAt).toISOString(), endedAt: new Date(at).toISOString(),
    commands, ...(planned ? { planned } : {}), ...(couldNotRun ? { couldNotRun } : {}), log: logPath, ...(extra ?? {}),
  };
  fs.writeFileSync(path.join(dir, `${id}.json`), JSON.stringify(record, null, 2));
}

const PLAN = ['npm ci', 'npm run compile', 'npm test', 'npm run lint'];

const FIXTURES = {
  'bead-runs': {
    screen: 'bead-runs',
    openArgs: [BEAD],
    story:
      'A bead followed from handoff to after the merge in one Runs list (bw-vezu). Merge gate, oldest first: a Build and tests run that failed at step 3 (npm test) and says so on its row, open, without a click; an AI review that found 2 findings (one high); a Re-check that passed. After merge: a Post-merge check that covered 3 beads and passed, and a later Scheduled check on main that failed at its step 2. Every state is a word beside its glyph; Enter on a run opens its log; arrow keys move and expand. Last, under its own heading "Run by the agent, not evidence" (bw-dnek): what the agent ran in its session, `npm test` folded to one row with a count of 3 (expands to each run) and `npm run lint` once.',
    apply({ workspace }) {
      assertInTempRoot(workspace);
      const commit = sh(workspace, 'git', ['rev-parse', 'HEAD']);
      const common = path.resolve(workspace, sh(workspace, 'git', ['rev-parse', '--git-common-dir']));
      const dir = path.join(common, 'beadweaver', 'runs');
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const now = Date.now();
      writeRun(dir, {
        id: 'fx-verify-1', check: 'verify', source: 'verify', beads: [BEAD], startedAt: now - 190 * MIN, state: 'failed', planned: PLAN,
        steps: [['npm ci', 0, 41, 'added 812 packages'], ['npm run compile', 0, 38, 'tsc: no errors'], ['npm test', 1, 96, '  41 passing\n  2 failing\n  1) greet shouts\n     expected HELLO, ADA! got Hello, Ada!']],
      });
      writeRun(dir, {
        id: 'fx-queue-1', check: 'queue', source: 'queue', beads: [BEAD], startedAt: now - 120 * MIN, state: 'passed', planned: PLAN.slice(0, 3),
        steps: [['npm ci', 0, 40, 'added 812 packages'], ['npm run compile', 0, 37, 'tsc: no errors'], ['npm test', 0, 92, '  43 passing']],
      });
      writeRun(dir, {
        id: 'fx-shadow-1', check: 'shadow', source: 'shadow', beads: [BEAD, 'demo-bye', 'demo-lang'], commit, startedAt: now - 60 * MIN, state: 'passed', planned: PLAN.slice(0, 3),
        steps: [['npm ci', 0, 40, 'added 812 packages'], ['npm run compile', 0, 37, 'tsc: no errors'], ['npm test', 0, 95, '  45 passing']],
      });
      writeRun(dir, {
        id: 'fx-interval-1', check: 'interval', source: 'interval', beads: [], commit, startedAt: now - 20 * MIN, state: 'failed', planned: PLAN.slice(0, 3),
        steps: [['npm ci', 0, 40, 'added 812 packages'], ['npm run compile', 2, 12, 'src/greet.ts(4,9): error TS2322']],
      });
      // What the agent ran in its own session (bw-dnek): records as the kit's wrapper writes them. `npm test` three times, the last one passing.
      const agentRun = (id, minutesAgo, exitCode, output) =>
        writeRun(dir, {
          id, check: 'session', source: 'agent', beads: [BEAD], startedAt: now - minutesAgo * MIN, state: exitCode === 0 ? 'passed' : 'failed',
          steps: [['npm test', exitCode, 40, output]], extra: { agent: true, recognisedAs: 'runner', session: 'fx-session' },
        });
      agentRun('fx-agent-1', 230, 1, '  40 passing\n  3 failing');
      agentRun('fx-agent-2', 215, 1, '  42 passing\n  1 failing');
      agentRun('fx-agent-3', 205, 0, '  43 passing');
      writeRun(dir, { id: 'fx-agent-4', check: 'session', source: 'agent', beads: [BEAD], startedAt: now - 200 * MIN, state: 'passed', steps: [['npm run lint', 0, 9, 'no problems']], extra: { agent: true, recognisedAs: 'runner' } });
      const verify = JSON.stringify({ passed: false, reason: 'rerun: npm test exit 1', at: new Date(now - 186 * MIN).toISOString() });
      const review = JSON.stringify({
        findings: [
          { severity: 'high', summary: 'The shout flag upper-cases the name twice', file: 'greet.py', line: 12 },
          { severity: 'low', summary: 'The usage text does not mention --shout' },
        ],
        cost: 0.31, at: new Date(now - 150 * MIN).toISOString(), effort: 'medium', holdAt: 'high',
      });
      sh(workspace, BD, ['update', BEAD, '--set-metadata', `verify=${verify}`, '--set-metadata', `ai_review=${review}`, '--set-metadata', `merged_commit=${commit}`]);
    },
  },
};

function applyFixture(workspace, home, name) {
  const fixture = FIXTURES[name];
  if (!fixture) throw new Error(`unknown fixture "${name}" (have: ${Object.keys(FIXTURES).join(', ')})`);
  fixture.apply({ workspace, home });
  return fixture;
}

module.exports = { FIXTURES, applyFixture, writeRun, assertInTempRoot, sh, BEAD, MIN };
