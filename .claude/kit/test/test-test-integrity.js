#!/usr/bin/env node
'use strict';

/*
 * Tests for lib/test-integrity.js (bw-kakc): the one rule verify and handoff.js share.
 *   node kit/test/test-test-integrity.js
 */

const assert = require('assert');
const path = require('path');
const { integrityProblems, unmatchedRemovals, removalWarning, parseDiff } = require(path.join(__dirname, '..', 'hooks', 'lib', 'test-integrity'));

let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failed++;
    console.log(`FAIL ${name}\n     ${e.message}`);
  }
}

const F = 'src/test/suite/breathing.test.ts';
const removedSuite = [
  { path: F, text: "suite('breathing background', () => {" },
  { path: F, text: "  test('pulses every 4s', () => {});" },
  { path: F, text: "  test('stops when reduced motion is set', () => {});" },
];

test('a removed suite and its tests, undeclared, fail and the message states the rule with an example entry', () => {
  const p = integrityProblems({ changed: [{ path: F, status: 'modified' }], added: [], removed: removedSuite, touched: [] });
  assert.ok(p.some((x) => /pulses every 4s.*removed without a tests_touched entry/.test(x)), p.join('\n'));
  const rule = p.find((x) => x.startsWith('Rule:'));
  assert.ok(rule && /contain one another/.test(rule) && /Example: \{"test":/.test(rule), rule);
});

test('an entry naming the removed suite covers every test removed from that file', () => {
  const p = integrityProblems({
    changed: [{ path: F, status: 'modified' }], added: [], removed: removedSuite,
    touched: [{ test: 'breathing background', reason: 'replaced by a static accent' }],
  });
  assert.deepStrictEqual(p, []);
});

test('an entry carrying extra text around the test name still matches (the bw-dpat round 2)', () => {
  const p = integrityProblems({
    changed: [{ path: F, status: 'modified' }], added: [],
    removed: [{ path: F, text: "  test('pulses every 4s', () => {});" }],
    touched: [{ test: "breathing background > pulses every 4s", reason: 'feature removed' }],
  });
  assert.deepStrictEqual(p, []);
});

test('a removed test is also declared by its file path', () => {
  const p = integrityProblems({
    changed: [{ path: F, status: 'modified' }], added: [], removed: removedSuite,
    touched: [{ test: 'suite/breathing.test.ts', reason: 'feature removed' }],
  });
  assert.deepStrictEqual(p, []);
});

test('a deleted test file needs an entry; the example names the path', () => {
  const p = integrityProblems({ changed: [{ path: F, status: 'deleted' }], added: [], removed: removedSuite, touched: [] });
  assert.ok(p.some((x) => x === `${F} deleted without a tests_touched entry`), p.join('\n'));
  assert.ok(p.some((x) => x.includes(`"test":"${F}"`)), p.join('\n'));
});

test('a test removed and re-added under the same name is not a removal', () => {
  const line = "  test('pulses every 4s', () => {});";
  const p = integrityProblems({ changed: [{ path: F, status: 'modified' }], added: [{ path: F, text: line }], removed: [{ path: F, text: line }], touched: [] });
  assert.deepStrictEqual(p, []);
});

test('parseDiff splits a -U0 diff into added and removed lines per file', () => {
  const d = parseDiff(`--- a/${F}\n+++ b/${F}\n@@ -1 +1 @@\n-  test('old', () => {});\n+  test('new', () => {});\n`);
  assert.deepStrictEqual(d.removed, [{ path: F, text: "  test('old', () => {});" }]);
  assert.deepStrictEqual(d.added, [{ path: F, text: "  test('new', () => {});" }]);
});

test('removalWarning names the tests mentioning an identifier a removal bead names', () => {
  const w = removalWarning(
    { title: 'Replace the breathing background with a static accent', description: 'Remove `breathingBackground` from the panel.' },
    [{ path: F, text: 'breathingBackground pulses' }, { path: 'other.test.ts', text: 'nothing' }]
  );
  assert.ok(w.includes(F) && !w.includes('other.test.ts') && /tests_touched/.test(w), w);
});

test('removalWarning is silent for a bead that removes nothing', () => {
  assert.strictEqual(removalWarning({ title: 'Add `fooBar` badge', description: 'new' }, [{ path: F, text: 'fooBar' }]), '');
});

test('unmatchedRemovals lists the removed tests no entry matches, never a deleted file or a skip marker (bw-xrxu)', () => {
  const removed = [{ path: F, text: "  test('rule one', () => {});" }, { path: F, text: "  test('rule two', () => {});" }];
  const touched = [{ test: 'rule two', reason: 'moved' }];
  assert.deepStrictEqual(unmatchedRemovals({ changed: [], added: [], removed, touched }), [{ path: F, name: 'rule one' }]);
  assert.deepStrictEqual(unmatchedRemovals({ changed: [{ path: F, status: 'deleted' }], added: [], removed, touched: [] }), []);
  assert.deepStrictEqual(unmatchedRemovals({ changed: [], added: [{ path: F, text: "  it.skip('x', () => {});" }], removed: [], touched: [] }), []);
});

test('accepted removals are skipped by integrityProblems; a marker or a deleted file is never accepted (bw-xrxu)', () => {
  const removed = [{ path: F, text: "  test('rule one', () => {});" }];
  assert.strictEqual(integrityProblems({ changed: [], added: [], removed, touched: [] }).length > 0, true);
  assert.deepStrictEqual(integrityProblems({ changed: [], added: [], removed, touched: [], accepted: [{ path: F, name: 'rule one' }] }), []);
  const skip = [{ path: F, text: "  it.skip('x', () => {});" }];
  assert.ok(integrityProblems({ changed: [], added: skip, touched: [], accepted: [{ path: F, name: 'x' }] }).length > 0);
  assert.ok(integrityProblems({ changed: [{ path: F, status: 'deleted' }], added: [], touched: [], accepted: [{ path: F, name: 'x' }] }).length > 0);
});

// bw-ksjc (bw-ajvf): the change is read against where the branch left main, so tests main added since are not "removed".
{
  const fs = require('fs');
  const os = require('os');
  const { execFileSync } = require('child_process');
  const { readChange } = require(path.join(__dirname, '..', 'hooks', 'lib', 'test-integrity'));
  const repo = fs.mkdtempSync(path.join(process.env.BW_TEMP || os.tmpdir(), 'bw-readchange-'));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-C', repo, ...args], { encoding: 'utf8' });
  const write = (f, text) => {
    fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true });
    fs.writeFileSync(path.join(repo, f), text);
  };
  try {
    git('init', '-q', '-b', 'main');
    write('a.test.js', "test('one', () => {});\n");
    write('src.js', 'x\n');
    git('add', '-A');
    git('commit', '-q', '-m', 'base');
    git('checkout', '-q', '-b', 'bead/x');
    write('src.js', 'y\n');
    git('commit', '-qam', 'branch change');
    git('checkout', '-q', 'main');
    write('a.test.js', "test('one', () => {});\ntest('main added', () => {});\n");
    write('new.test.js', "test('also main', () => {});\n");
    git('add', '-A');
    git('commit', '-q', '-m', 'main moves on');
    git('checkout', '-q', 'bead/x');

    test('a branch behind main that removes nothing reports no test as removed (bw-ajvf)', () => {
      const change = readChange(git, 'main');
      assert.deepStrictEqual(integrityProblems({ ...change, touched: [] }), []);
    });

    test('a branch behind main that really removes a test is still rejected (bw-ajvf)', () => {
      write('a.test.js', '');
      git('commit', '-qam', 'drop the test');
      const p = integrityProblems({ ...readChange(git, 'main'), touched: [] });
      assert.ok(p.some((x) => /"one" removed without a tests_touched entry/.test(x)), p.join('\n'));
    });

    test('a branch that merged the integration ref, with the local main left behind, reports none of main\'s changes as its own (bw-ksjc)', () => {
      const mainTip = git('rev-parse', 'main').trim();
      const baseCommit = git('rev-parse', 'main~1').trim();
      git('update-ref', 'refs/beadweaver/main', mainTip);
      git('checkout', '-q', '-b', 'bead/y', baseCommit);
      write('src.js', 'z\n');
      git('commit', '-qam', 'branch work');
      // main moves again: a test is removed there, and the branch takes the integration ref by a merge commit
      git('checkout', '-q', 'main');
      write('a.test.js', "test('main added', () => {});\n");
      git('commit', '-qam', 'main removes a test');
      git('update-ref', 'refs/beadweaver/main', git('rev-parse', 'main').trim());
      git('checkout', '-q', 'bead/y');
      git('branch', '-f', 'main', baseCommit);
      git('merge', '-q', '--no-edit', 'refs/beadweaver/main');
      const p = integrityProblems({ ...readChange(git, 'main'), touched: [] });
      assert.deepStrictEqual(p, []);
    });
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
  }
}

process.exit(failed === 0 ? 0 : 1);
