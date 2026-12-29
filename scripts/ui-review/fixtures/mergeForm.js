'use strict';
/**
 * Named fixtures for the Merge form's Checks section (bw-xyyk), as data. Spec: docs/design/checks.md "Merge screen"; page:
 * src/views/decisionHtml.ts. A fixture here has `screen: 'merge-form'` and `openArgs` (the bead's id); `apply({ workspace })`
 * seeds the isolated demo workspace the way beadRuns.js does: run records and logs under `<git-common-dir>/beadweaver/runs/`,
 * and the bead's `verify` metadata and its Ready to merge label. Nothing is written outside the workspace, which must be inside
 * the temp root.
 */
const fs = require('node:fs');
const path = require('node:path');
const { BD } = require('../../seed-bw-demo.js');
const { writeRun, assertInTempRoot, sh, BEAD, MIN } = require('./beadRuns.js');

const SELECTED = `node scripts/run-selected.js host ${Array.from({ length: 22 }, (_, i) => `src/test/suite/views/check${i}.test.ts`).join(' ')}`;

/** Adds what `writeRun` has no field for: the branch tip the run tested and the failing tests its runner named. */
function patchRecord(dir, id, patch) {
  const file = path.join(dir, `${id}.json`);
  const record = JSON.parse(fs.readFileSync(file, 'utf8'));
  const { failedTests, ...rest } = patch;
  Object.assign(record, rest);
  if (failedTests) record.commands[record.commands.length - 1].failedTests = failedTests;
  fs.writeFileSync(file, JSON.stringify(record, null, 2));
}

const FIXTURES = {
  'merge-form-failed-recheck': {
    screen: 'merge-form',
    openArgs: [BEAD],
    story:
      'The Merge form of a bead whose Build and tests passed and whose later Re-check failed (bw-xyyk). The decision block names the failed check under What needs attention. The Checks row sits under Acceptance criteria in the For review group, is already unfolded (bw-dckx), and opens with one verdict line in red: Re-check failed at step 1 of 1: run-selected.js host (22 files), with the date, time and commit it ran on; there is no "6 of 6" summary under it. Below it one card per attempt, oldest first, each with a header line (name, state, when, commit, duration, Open Log): an earlier Build and tests attempt that failed with its failing test named, a later one that passed, and the failed Re-check with the failing test name and first assertion line. The Build and tests cards are marked stale: the branch moved after they ran. The 22 test files are not listed; the command reads "run-selected.js host (22 files)".',
    apply({ workspace }) {
      assertInTempRoot(workspace);
      const common = path.resolve(workspace, sh(workspace, 'git', ['rev-parse', '--git-common-dir']));
      const dir = path.join(common, 'beadweaver', 'runs');
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      const now = Date.now();
      const tip = sh(workspace, 'git', ['rev-parse', 'HEAD']);
      writeRun(dir, { id: 'fx-form-1', check: 'verify', source: 'verify', beads: [BEAD], startedAt: now - 95 * MIN, state: 'failed', steps: [[SELECTED, 1, 241, '  1) Graph fails\n     AssertionError: age stamp not amber yet']] });
      patchRecord(dir, 'fx-form-1', { head: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678', failedTests: [{ name: 'Graph fails', message: 'AssertionError: age stamp not amber yet' }] });
      writeRun(dir, { id: 'fx-form-2', check: 'verify', source: 'verify', beads: [BEAD], startedAt: now - 60 * MIN, state: 'passed', steps: [[SELECTED, 0, 238, '  22 passing']] });
      patchRecord(dir, 'fx-form-2', { head: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678' });
      writeRun(dir, { id: 'fx-form-3', check: 'queue', source: 'queue', beads: [BEAD], startedAt: now - 30 * MIN, state: 'failed', steps: [[SELECTED, 1, 244, '  1) Graph fails\n     AssertionError: age stamp not amber yet']] });
      patchRecord(dir, 'fx-form-3', { head: tip, failedTests: [{ name: 'Graph fails', message: 'AssertionError: age stamp not amber yet\n    at Context.<anonymous>' }] });
      const checks = ['handoff', 'acceptance', 'merge', 'rerun', 'test-integrity', 'media'].map((name) => ({ name, ok: true, detail: '' }));
      // git_branch names the branch whose tip the page compares each run's tested tip with (the stale mark).
      const branch = sh(workspace, 'git', ['rev-parse', '--abbrev-ref', 'HEAD']);
      sh(workspace, BD, ['update', BEAD, '--add-label', 'dispatch-needs-merge', '--set-metadata', `verify=${JSON.stringify({ passed: true, checks })}`, '--set-metadata', `git_branch=${branch}`]);
    },
  },
};

function applyFixture(workspace, home, name) {
  const fixture = FIXTURES[name];
  if (!fixture) throw new Error(`unknown fixture "${name}" (have: ${Object.keys(FIXTURES).join(', ')})`);
  fixture.apply({ workspace, home });
  return fixture;
}

module.exports = { FIXTURES, applyFixture };
