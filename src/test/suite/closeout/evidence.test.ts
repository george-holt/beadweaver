import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CloseoutBundle, gatherEvidence, RawBead, sourceFromBeads, validateBundle } from '../../../closeout/evidence';

// The CLI wrapper is plain JS (scripts/closeout/gather.js); required in-process because the unit tier may not spawn.
// eslint-disable-next-line @typescript-eslint/no-var-requires
const gather = require(path.resolve(__dirname, '../../../../scripts/closeout/gather.js')) as {
  main(argv: string[], io?: { log(m: string): void; error(m: string): void }): number;
};

const SHA_A = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const SHA_B = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';

/** A fixture epic with three AC: AC1 served by fx-epic.1, AC2 by fx-epic.2 (one [review] criterion deferred), AC3 by nothing. */
function fixtureBeads(): RawBead[] {
  return [
    {
      id: 'fx-epic',
      title: 'Fixture epic',
      issue_type: 'epic',
      status: 'open',
      description: 'An epic. Spec: docs/design/widgets.md.',
      acceptance_criteria: '1. Widgets render\n2. Widgets can be renamed\n3. Widgets export to CSV',
    },
    {
      id: 'fx-epic.1',
      title: 'Render widgets (AC1)',
      issue_type: 'task',
      status: 'closed',
      parent: 'fx-epic',
      description: 'Serves the epic\'s AC1.',
      close_reason: 'Merged to main in ' + SHA_A + ' by the merge queue. npm test exit 0 (1045 passing).',
      metadata: { merged_commit: SHA_A, ac_evidence: JSON.stringify([{ criterion: 1, met: true, evidence: 'widgets.test.ts' }]) },
    },
    {
      id: 'fx-epic.2',
      title: 'Rename widgets',
      issue_type: 'task',
      status: 'closed',
      parent: 'fx-epic',
      description: 'Covers AC 2 of the epic.',
      close_reason: 'Merged to main in ' + SHA_B + ' by the merge queue.',
      metadata: { review_approval: JSON.stringify({ criteria: [2], by: 'george', at: '2026-10-20T00:00:00Z', deferred: { '2': 'fx-epic.3' } }) },
    },
    {
      id: 'fx-epic.3',
      title: 'Follow-up from fx-epic.2: rename undo',
      issue_type: 'task',
      status: 'open',
      parent: 'fx-epic',
      description: 'Deferred from fx-epic.2 at Merge: rename undo',
    },
    {
      id: 'fx-epic.4',
      title: 'Tidy widget code',
      issue_type: 'chore',
      status: 'closed',
      parent: 'fx-epic',
      close_reason: 'Done',
    },
    { id: 'fx-other', title: 'Unrelated', issue_type: 'task', status: 'open' },
  ];
}

suite('closeout evidence (bw-msxj.1)', () => {
  let repo: string;
  setup(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-closeout-'));
    fs.mkdirSync(path.join(repo, 'docs', 'demos', 'fx-epic.1', 'screenshots'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'demos', 'fx-epic.1', 'screenshots', 'render.png'), '');
    fs.mkdirSync(path.join(repo, 'docs', 'design'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'docs', 'design', 'widgets.md'), '# Widgets\n\nRendering.\n\n## Export *(not built)*\n');
    fs.writeFileSync(path.join(repo, 'docs', 'design', 'other.md'), '# Other *(not built)*\n');
  });
  teardown(() => fs.rmSync(repo, { recursive: true, force: true }));

  const bundle = (beads: RawBead[] = fixtureBeads(), epic = 'fx-epic'): CloseoutBundle =>
    gatherEvidence(epic, sourceFromBeads(beads), { repoRoot: repo, now: () => new Date('2026-10-25T00:00:00Z') });

  test('lists every AC with its child beads, close reasons, merged commits, demo media and deferred follow-ups', () => {
    const b = bundle();
    assert.deepStrictEqual(
      b.criteria.map((c) => [c.n, c.status, c.text, c.children.map((ch) => ch.id)]),
      [
        [1, 'specified', 'Widgets render', ['fx-epic.1']],
        [2, 'specified', 'Widgets can be renamed', ['fx-epic.2']],
        [3, 'specified', 'Widgets export to CSV', []],
      ],
    );
    const [one] = b.criteria[0].children;
    assert.strictEqual(one.closeReason, 'Merged to main in ' + SHA_A + ' by the merge queue. npm test exit 0 (1045 passing).');
    assert.strictEqual(one.mergedCommit, SHA_A);
    assert.deepStrictEqual(one.demoMedia, ['docs/demos/fx-epic.1/screenshots/render.png']);
    assert.deepStrictEqual(one.verification, ['npm test exit 0 (1045 passing).']);
    assert.deepStrictEqual(one.acEvidence, [{ criterion: 1, met: true, evidence: 'widgets.test.ts' }]);

    const [two] = b.criteria[1].children;
    assert.strictEqual(two.mergedCommit, SHA_B, 'falls back to the commit named in the close reason');
    assert.deepStrictEqual(two.demoMedia, []);
    assert.deepStrictEqual(two.deferredFollowUps, [{ id: 'fx-epic.3', fromBead: 'fx-epic.2', criterion: 2, title: 'Follow-up from fx-epic.2: rename undo', status: 'open' }]);
    assert.deepStrictEqual(b.criteria[1].deferredFollowUps.map((f) => f.id), ['fx-epic.3']);

    assert.deepStrictEqual(b.unmapped.map((c) => c.id), ['fx-epic.3', 'fx-epic.4']);
    assert.deepStrictEqual(b.openFollowUps.map((f) => f.id), ['fx-epic.3']);
    assert.deepStrictEqual(b.notBuilt, [{ page: 'docs/design/widgets.md', line: 5, text: '## Export *(not built)*' }]);
    assert.deepStrictEqual(validateBundle(b), []);
  });

  test('gather.js <epic-id> --out <tmp> writes JSON that matches the exported schema', () => {
    const issues = path.join(repo, 'issues.json');
    fs.writeFileSync(issues, JSON.stringify(fixtureBeads()));
    const out = path.join(repo, 'out');
    fs.mkdirSync(out);
    const logs: string[] = [];
    const code = gather.main(['fx-epic', '--out', out, '--issues', issues, '--repo', repo], { log: (m) => logs.push(m), error: (m) => logs.push(m) });
    assert.strictEqual(code, 0, logs.join('\n'));
    const written = JSON.parse(fs.readFileSync(path.join(out, 'fx-epic.closeout.json'), 'utf8')) as unknown;
    assert.deepStrictEqual(validateBundle(written), []);
    assert.strictEqual((written as CloseoutBundle).epic.id, 'fx-epic');
    assert.strictEqual((written as CloseoutBundle).criteria.length, 3);
  });

  test('validateBundle names what is wrong with a malformed bundle', () => {
    assert.notDeepStrictEqual(validateBundle({}), []);
    const b = bundle() as unknown as { criteria: { status: string }[] };
    b.criteria[0].status = 'maybe';
    assert.ok(validateBundle(b).some((e) => /criteria\[0\]\.status/.test(e)));
  });

  test('an epic with no recorded AC yields an explicit unspecified entry holding every child', () => {
    const beads = fixtureBeads().map((b) => (b.id === 'fx-epic' ? { ...b, acceptance_criteria: '' } : b));
    const b = bundle(beads);
    assert.strictEqual(b.criteria.length, 1);
    assert.strictEqual(b.criteria[0].status, 'unspecified');
    assert.strictEqual(b.criteria[0].n, null);
    assert.deepStrictEqual(b.criteria[0].children.map((c) => c.id), ['fx-epic.1', 'fx-epic.2', 'fx-epic.3', 'fx-epic.4']);
    assert.deepStrictEqual(b.unmapped, []);
    assert.deepStrictEqual(validateBundle(b), []);
  });

  test('gather.js fails with a message for an unknown epic', () => {
    const issues = path.join(repo, 'issues.json');
    fs.writeFileSync(issues, JSON.stringify(fixtureBeads()));
    const errors: string[] = [];
    const code = gather.main(['fx-nope', '--issues', issues, '--repo', repo], { log: () => undefined, error: (m) => errors.push(m) });
    assert.notStrictEqual(code, 0);
    assert.ok(errors.some((e) => /fx-nope/.test(e)), errors.join('\n'));
  });
});
