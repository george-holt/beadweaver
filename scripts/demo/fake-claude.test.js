'use strict';
// Run: node --test scripts/demo/fake-claude.test.js
const test = require('node:test');
const assert = require('node:assert');
const { plan, isConflictPrompt } = require('./fake-claude');

const UUID = '11111111-2222-3333-4444-555555555555';

test('a launch: the bead id from the prompt, the session id it was given, and its linger from BW_FAKE_LINGERS', () => {
  const p = plan(['-p', '--session-id', UUID, '/bw-dispatch demo-a'], { BW_FAKE_LINGERS: 'demo-b:5,demo-a:40' }, '/x');
  assert.deepStrictEqual(p.argv, ['demo-a', '--session-id', UUID, '--linger', '40']);
});

test('a launch of a bead named in BW_FAKE_NOHANDOFF_LAUNCH or _ALWAYS ends without a handoff', () => {
  assert.ok(plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_NOHANDOFF_LAUNCH: 'demo-a' }, '/x').argv.includes('--no-handoff'));
  assert.ok(plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_NOHANDOFF_ALWAYS: 'demo-z,demo-a' }, '/x').argv.includes('--no-handoff'));
  assert.ok(!plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_NOHANDOFF_LAUNCH: 'demo-b' }, '/x').argv.includes('--no-handoff'));
});

test('a resume: the bead id is the worktree name, no linger, and only _ALWAYS withholds the handoff', () => {
  const cwd = String.raw`C:\w\.beads\worktrees\demo-a`;
  const resumed = plan(['-p', '--resume', UUID, 'fix it'], { BW_FAKE_LINGERS: 'demo-a:40', BW_FAKE_NOHANDOFF_LAUNCH: 'demo-a' }, cwd);
  assert.deepStrictEqual(resumed.argv, ['demo-a', '--session-id', UUID]);
  assert.strictEqual(resumed.revision, 'fix it');
  assert.ok(plan(['-p', '--resume', UUID, 'x'], { BW_FAKE_NOHANDOFF_ALWAYS: 'demo-a' }, cwd).argv.includes('--no-handoff'));
});

test('a resume stays alive for BW_FAKE_RESUME_LINGER seconds, so a retrying bead is visible in flight', () => {
  const cwd = String.raw`C:\w\.beads\worktrees\demo-a`;
  assert.deepStrictEqual(plan(['-p', '--resume', UUID, 'x'], { BW_FAKE_RESUME_LINGER: '8' }, cwd).argv, ['demo-a', '--session-id', UUID, '--linger', '8']);
});

test('BW_FAKE_ASK passes --ask through on both a launch and a resume', () => {
  assert.deepStrictEqual(plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_ASK: 'demo-z,demo-a' }, '/x').argv, ['demo-a', '--ask', 'demo-a']);
  const cwd = String.raw`C:\w\.beads\worktrees\demo-a`;
  assert.deepStrictEqual(plan(['-p', '--resume', UUID, 'x'], { BW_FAKE_ASK: 'demo-a' }, cwd).argv, ['demo-a', '--session-id', UUID, '--ask', 'demo-a']);
  assert.ok(!plan(['-p', '/bw-dispatch demo-a'], { BW_FAKE_ASK: 'demo-b' }, '/x').argv.includes('--ask'));
});

test('isConflictPrompt recognises a conflict-resolution session (conflictResolutionPrompt, no --resume) and nothing else', () => {
  // The real command line has gone through retry.ts's inert() first, which strips the apostrophe in "<id>'s branch"
  // down to a bare space ("demo-a s branch", not "demo-a's branch") -- this is the shape fake-claude.js actually sees.
  assert.ok(isConflictPrompt(['-p', '--model', 'x', 'A rebase of demo-a s branch onto main is paused in this worktree (the merge queue started it) with conflicts in: x.ts.']));
  // The unescaped shape (if conflictResolutionPrompt's wording ever stops needing inert()) still matches too.
  assert.ok(isConflictPrompt(['-p', '--model', 'x', "A rebase of demo-a's branch onto main is paused in this worktree..."]));
  assert.ok(!isConflictPrompt(['-p', '/bw-dispatch demo-a']));
  assert.ok(!isConflictPrompt(['-p', '--resume', UUID, "A rebase of demo-a's branch onto main is paused..."]), 'a resume is never mistaken for a conflict session, even with similar wording');
});
