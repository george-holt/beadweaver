import * as assert from 'assert';
import { verifyBead, VerifyBackend, VerifyWorkspace, VerifyResult, ChangedFile } from '../../../dispatch/verify';
import { Issue } from '../../../backend/types';

const GOOD_EVIDENCE = [
  { criterion: 1, met: true, evidence: 'verify.test.ts: fixture per check' },
  { criterion: 2, met: true, evidence: 'verify.test.ts: recorded and read back' },
];

function bead(meta: Record<string, unknown> = {}, over: Partial<Issue> = {}): Issue {
  return {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'feature',
    acceptanceCriteria: 'A fixture per check\nResults recorded and read back',
    labels: ['dispatch-running'],
    dependencies: [],
    metadata: {
      footprint: JSON.stringify(['src/dispatch/verify.ts', 'src/test/suite/dispatch']),
      outcome: 'done',
      summary: 'built it',
      handoff: 'nothing left',
      tests_touched: '[]',
      ac_evidence: JSON.stringify(GOOD_EVIDENCE),
      ...meta,
    },
    ...over,
  };
}

/** In-memory bd: writes mutate the store, `show` reads it back, calls are logged in order. */
function fakeBackend(issue: Issue, calls: string[] = []): VerifyBackend {
  return {
    async show() {
      return JSON.parse(JSON.stringify(issue));
    },
    async addLabel(_id, label) {
      calls.push(`add ${label}`);
      issue.labels = [...(issue.labels ?? []), label];
    },
    async removeLabel(_id, label) {
      calls.push(`remove ${label}`);
      issue.labels = (issue.labels ?? []).filter((l) => l !== label);
    },
    async setMetadata(_id, key, value) {
      calls.push(`meta ${key}`);
      issue.metadata = { ...issue.metadata, [key]: value };
    },
  };
}

interface WsOpts {
  files?: ChangedFile[];
  added?: { path: string; text: string }[];
  /** command -> exit code and output; unlisted commands pass with no output */
  runs?: Record<string, { exitCode: number; output: string }>;
}

function fakeWorkspace(o: WsOpts = {}, ran: string[] = []): VerifyWorkspace {
  return {
    async changedFiles() {
      return o.files ?? [{ path: 'src/dispatch/verify.ts', status: 'added' }];
    },
    async addedLines() {
      return o.added ?? [];
    },
    async run(command) {
      ran.push(command);
      return o.runs?.[command] ?? { exitCode: 0, output: '' };
    },
  };
}

const CMDS = { commands: ['npm run compile', 'npm test'] };

function check(r: VerifyResult, name: string) {
  const c = r.checks.find((x) => x.name === name);
  assert.ok(c, `no check named ${name}; have ${r.checks.map((x) => x.name).join(',')}`);
  return c;
}

suite('verifyBead', () => {
  test('all five checks pass: dispatch-needs-merge, label swapped without a gap, result recorded and read back', async () => {
    const issue = bead();
    const calls: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(issue, calls), fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    assert.strictEqual(r.passed, true);
    assert.deepStrictEqual(r.checks.map((c) => c.name), ['handoff', 'acceptance', 'rerun', 'test-integrity', 'footprint']);
    assert.ok(r.checks.every((c) => c.ok));
    assert.deepStrictEqual(issue.labels, ['dispatch-needs-merge']);
    // add before remove: the bead is never momentarily outside a held state
    assert.ok(calls.indexOf('add dispatch-needs-merge') < calls.indexOf('remove dispatch-running'));
    const stored = JSON.parse(issue.metadata?.verify as string);
    assert.strictEqual(stored.passed, true);
    assert.strictEqual(stored.label, 'dispatch-needs-merge');
    assert.strictEqual(stored.checks.length, 5);
  });

  test('handoff: missing outcome, malformed JSON and a non-done outcome each fail with dispatch-failed', async () => {
    const cases: Record<string, Record<string, unknown>> = {
      missing: { outcome: undefined },
      'bad outcome': { outcome: 'finished' },
      blocked: { outcome: 'blocked' },
      'bad ac json': { ac_evidence: '{not json' },
    };
    for (const [name, meta] of Object.entries(cases)) {
      const ran: string[] = [];
      const r = await verifyBead('bw-x', fakeBackend(bead(meta)), fakeWorkspace({}, ran), CMDS);
      assert.strictEqual(r.label, 'dispatch-failed', name);
      assert.strictEqual(check(r, 'handoff').ok, false, name);
      assert.deepStrictEqual(ran, [], `${name}: the rerun is not spent on a session that did not finish`);
    }
  });

  test('handoff outcome needs-input: dispatch-needs-input, question carried, nothing rerun', async () => {
    const issue = bead({ outcome: 'needs-input', question: 'Which glob syntax?' });
    const ran: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({}, ran), CMDS);
    assert.strictEqual(r.label, 'dispatch-needs-input');
    assert.match(r.reason ?? '', /Which glob syntax\?/);
    assert.deepStrictEqual(ran, []);
    assert.deepStrictEqual(issue.labels, ['dispatch-needs-input']);
  });

  test('acceptance: a criterion with no ac_evidence entry, and one marked not met, fail', async () => {
    const missing = await verifyBead('bw-x', fakeBackend(bead({ ac_evidence: JSON.stringify([GOOD_EVIDENCE[0]]) })), fakeWorkspace(), CMDS);
    assert.strictEqual(missing.label, 'dispatch-failed');
    assert.match(check(missing, 'acceptance').detail, /criterion 2/);

    const notMet = [GOOD_EVIDENCE[0], { criterion: 2, met: false, evidence: 'not met: ran out of time' }];
    const r = await verifyBead('bw-x', fakeBackend(bead({ ac_evidence: JSON.stringify(notMet) })), fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-failed');
    assert.match(check(r, 'acceptance').detail, /criterion 2.*not met/);
  });

  test('rerun: claimed green but the dispatcher rerun fails -> dispatch-failed, with the failing command and counts', async () => {
    const issue = bead({ summary: 'all tests pass' });
    const runs = { 'npm test': { exitCode: 1, output: '  41 passing (2s)\n  3 failing\n' } };
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ runs }), CMDS);
    assert.strictEqual(r.label, 'dispatch-failed');
    assert.strictEqual(check(r, 'handoff').ok, true);
    assert.strictEqual(check(r, 'acceptance').ok, true);
    const rerun = check(r, 'rerun');
    assert.strictEqual(rerun.ok, false);
    assert.match(rerun.detail, /npm test/);
    assert.match(rerun.detail, /41 passing/);
    assert.match(rerun.detail, /3 failing/);
    assert.deepStrictEqual(issue.labels, ['dispatch-failed']);
    assert.match(JSON.parse(issue.metadata?.verify as string).reason, /rerun/);
  });

  test('rerun: commands run in order, pass counts recorded; no configured commands fails rather than passing unverified', async () => {
    const ran: string[] = [];
    const runs = { 'npm test': { exitCode: 0, output: '  44 passing (2s)\n' } };
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ runs }, ran), CMDS);
    assert.deepStrictEqual(ran, ['npm run compile', 'npm test']);
    assert.match(check(r, 'rerun').detail, /44 passing/);

    const none = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace(), { commands: [] });
    assert.strictEqual(none.label, 'dispatch-failed');
    assert.match(check(none, 'rerun').detail, /no build\/test commands configured/);
  });

  test('test integrity: a deleted test file fails unless tests_touched names it with a reason', async () => {
    const files: ChangedFile[] = [{ path: 'src/test/suite/dispatch/old.test.ts', status: 'deleted' }];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files }), CMDS);
    assert.strictEqual(r.label, 'dispatch-failed');
    assert.match(check(r, 'test-integrity').detail, /old\.test\.ts.*deleted/);

    const declared = JSON.stringify([{ test: 'src/test/suite/dispatch/old.test.ts', reason: 'superseded by verify.test.ts' }]);
    const ok = await verifyBead('bw-x', fakeBackend(bead({ tests_touched: declared })), fakeWorkspace({ files }), CMDS);
    assert.strictEqual(check(ok, 'test-integrity').ok, true);
  });

  test('test integrity: a new skip/only marker fails; ordinary added lines do not', async () => {
    for (const text of ["  it.skip('x', () => {});", "  suite.only('x', () => {});", "  xit('x', () => {});", "  test.skip('x')"]) {
      const added = [{ path: 'src/test/suite/a.test.ts', text }];
      const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ added }), CMDS);
      assert.strictEqual(r.label, 'dispatch-failed', text);
      assert.match(check(r, 'test-integrity').detail, /a\.test\.ts.*skip\/only/, text);
    }
    const fine = [{ path: 'src/test/suite/a.test.ts', text: "  test('skips nothing', () => {});" }];
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ added: fine }), CMDS);
    assert.strictEqual(check(r, 'test-integrity').ok, true);
  });

  test('test integrity: a tests_touched entry without a reason fails', async () => {
    const touched = JSON.stringify([{ test: 'src/test/suite/a.test.ts', reason: '  ' }]);
    const r = await verifyBead('bw-x', fakeBackend(bead({ tests_touched: touched })), fakeWorkspace(), CMDS);
    assert.strictEqual(r.label, 'dispatch-failed');
    assert.match(check(r, 'test-integrity').detail, /a\.test\.ts.*no reason/);
  });

  test('footprint drift: a file outside the footprint is a warning that widens the footprint, not a failure', async () => {
    const issue = bead();
    const files: ChangedFile[] = [
      { path: 'src/dispatch/verify.ts', status: 'added' },
      { path: 'package.json', status: 'modified' },
    ];
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ files }), CMDS);
    assert.strictEqual(r.label, 'dispatch-needs-merge');
    const fp = check(r, 'footprint');
    assert.strictEqual(fp.ok, true);
    assert.strictEqual(fp.warning, true);
    assert.match(fp.detail, /package\.json/);
    assert.deepStrictEqual(JSON.parse(issue.metadata?.footprint as string), [
      'src/dispatch/verify.ts',
      'src/test/suite/dispatch',
      'package.json',
    ]);
  });

  test('footprint drift: files inside the footprint leave it untouched', async () => {
    const issue = bead();
    const before = issue.metadata?.footprint;
    const files: ChangedFile[] = [{ path: 'src/test/suite/dispatch/verify.test.ts', status: 'added' }];
    const r = await verifyBead('bw-x', fakeBackend(issue), fakeWorkspace({ files }), CMDS);
    assert.strictEqual(check(r, 'footprint').warning, undefined);
    assert.strictEqual(issue.metadata?.footprint, before);
  });

  test('failures are all reported, not just the first, once the handoff is acceptable', async () => {
    const files: ChangedFile[] = [{ path: 'src/test/suite/a.test.ts', status: 'deleted' }];
    const runs = { 'npm test': { exitCode: 2, output: '' } };
    const r = await verifyBead('bw-x', fakeBackend(bead()), fakeWorkspace({ files, runs }), CMDS);
    assert.strictEqual(check(r, 'rerun').ok, false);
    assert.strictEqual(check(r, 'test-integrity').ok, false);
    assert.match(r.reason ?? '', /rerun/);
    assert.match(r.reason ?? '', /test-integrity/);
  });
});
