'use strict';
// Run: node --test scripts/demo/stealth-leaks.test.js
const test = require('node:test');
const assert = require('node:assert');
const { findTeammateLeaks, assertTeammateViewsClean } = require('./stealth-leaks.js');

const ID = 'team-app-x7k';
const clean = {
  status: 'On branch main\nYour branch is up to date with \'origin/main\'.\n\nnothing to commit, working tree clean\n',
  lsRemote: 'a1b2c3\trefs/heads/main\nd4e5f6\trefs/heads/add-a-greeting\n',
  log: 'd4e5f6 Add a greeting\na1b2c3 Initial commit\n',
  pr: { title: 'Add a greeting', body: 'Adds greet().\n\n## Acceptance criteria\n\n- [x] greet works', branch: 'add-a-greeting' },
};

test('a clean set of teammate views has no leaks', () => {
  assert.deepStrictEqual(findTeammateLeaks(clean, ID), []);
  assert.doesNotThrow(() => assertTeammateViewsClean(clean, ID));
});

test('each kind of trace is named with the view it showed up in', () => {
  const cases = [
    [{ ...clean, status: '?? .beads/\n' }, 'status', /\.beads/],
    [{ ...clean, lsRemote: 'abc\trefs/dolt/data\n' }, 'lsRemote', /refs\/dolt/],
    [{ ...clean, lsRemote: 'abc\trefs/heads/bead/team-app-1\n' }, 'lsRemote', /bead\//],
    [{ ...clean, log: `abc Add a greeting (${ID})\n` }, 'log', /bead id/],
    [{ ...clean, pr: { ...clean.pr, title: `Add a greeting ${ID}` } }, 'pr.title', /bead id/],
    [{ ...clean, pr: { ...clean.pr, body: 'see .beads/issues.jsonl' } }, 'pr.body', /\.beads/],
    [{ ...clean, pr: { ...clean.pr, branch: 'bead/team-app-x7k' } }, 'pr.branch', /bead\//],
  ];
  for (const [views, where, what] of cases) {
    const leaks = findTeammateLeaks(views, ID);
    assert.ok(leaks.length >= 1, `no leak found for ${where}`);
    assert.ok(leaks.some((l) => l.startsWith(`${where}:`) && what.test(l)), `${where}: ${JSON.stringify(leaks)}`);
  }
});

test('assertTeammateViewsClean throws listing every leak', () => {
  assert.throws(() => assertTeammateViewsClean({ ...clean, status: '?? .beads/', log: `x ${ID}` }, ID), /status:.*\n.*log:/s);
});

test('the bead id is matched case-insensitively and a similar word is not a leak', () => {
  assert.strictEqual(findTeammateLeaks({ ...clean, log: `abc TEAM-APP-X7K\n` }, ID).length, 1);
  assert.deepStrictEqual(findTeammateLeaks({ ...clean, log: 'abc Rename the team-app module\n' }, ID), []);
});
