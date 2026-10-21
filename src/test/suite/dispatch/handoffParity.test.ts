import * as assert from 'assert';
import * as path from 'path';
import { verifyBead, VerifyBackend, VerifyWorkspace } from '../../../dispatch/verify';
import { Issue } from '../../../backend/types';

// bw-kbex: the handoff contract has a writer (kit/hooks/lib/handoff.js, behind scripts/dispatch/handoff.js and
// bd-submit.js) and a reader (verify.ts readHandoff/unfinished). They share KEYS but not semantics, so a writer-side
// contract change (bw-bmtp.1) once left the reader labelling finished beads failed (bw-zsxw, bw-bgxc; fixed by
// bw-jbnb.1). Every handoff here is first accepted by the writer's own validateHandoff, then stored exactly as the
// writer stores it (metadataArgs), then read by verifyBead.
const kit = require(path.join(__dirname, '..', '..', '..', '..', 'kit', 'hooks', 'lib', 'handoff.js')) as {
  validateHandoff(h: unknown, acceptanceCriteria: string): string[];
  metadataArgs(h: unknown, now?: string): string[];
};

const CRITERIA = 'The thing is built\nIts result is read back';
const STARTED_AT = '2026-10-21T09:00:00.000Z';
const HANDOFF_AT = '2026-10-21T10:00:00.000Z';

const DECISION = {
  ask: 'Lower the target, or keep tuning?',
  options: [
    { label: 'Lower the target', consequence: 'Ships today.' },
    { label: 'Keep tuning', consequence: 'Closes the gap later.' },
  ],
  recommendation: { option: 'Lower the target', why: 'Ships a working improvement today.' },
};

const base = {
  summary: 'built it',
  handoff: 'nothing left',
  tests_touched: [],
};

const met = [
  { criterion: 1, met: true, evidence: 'thing.test.ts: built' },
  { criterion: 2, met: true, evidence: 'thing.test.ts: read back' },
];

const unmet = [
  { criterion: 1, met: true, evidence: 'thing.test.ts: built' },
  { criterion: 2, met: false, evidence: 'read-back not reached', attempt: { command: 'npm test', exit: 1, output_tail: '1 failing' } },
];

/**
 * The bead metadata the writer would leave: one `--set-metadata key=value` per present key, plus handoff_at.
 * `validate` false skips the writer's validation, for a handoff an earlier contract accepted.
 */
function stored(h: object, validate = true): Record<string, unknown> {
  if (validate) {
    const errs = kit.validateHandoff(h, CRITERIA);
    assert.deepStrictEqual(errs, [], `validateHandoff rejected the fixture: ${errs.join('; ')}`);
  }
  const args = kit.metadataArgs(h, HANDOFF_AT);
  const meta: Record<string, unknown> = {};
  for (let i = 0; i < args.length; i += 2) {
    assert.strictEqual(args[i], '--set-metadata');
    const at = args[i + 1].indexOf('=');
    meta[args[i + 1].slice(0, at)] = args[i + 1].slice(at + 1);
  }
  return meta;
}

function bead(meta: Record<string, unknown>): Issue {
  return {
    id: 'bw-x',
    title: 'x',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    acceptanceCriteria: CRITERIA,
    labels: ['dispatch-running'],
    dependencies: [],
    metadata: { dispatch_started_at: STARTED_AT, ...meta },
  };
}

function fakeBackend(issue: Issue): VerifyBackend {
  return {
    async show() {
      return JSON.parse(JSON.stringify(issue));
    },
    async relabel(_id, add, remove) {
      issue.labels = [...(issue.labels ?? []).filter((l) => l !== add && !remove.includes(l)), add];
    },
    async setMetadata(_id, key, value) {
      issue.metadata = { ...issue.metadata, [key]: value };
    },
  };
}

/** A workspace every check passes against: one changed source file, no added test markers, every command exits 0. */
function passingWorkspace(ran: string[]): VerifyWorkspace {
  return {
    async changedFiles() {
      return [{ path: 'src/thing.ts', status: 'added' }];
    },
    async addedLines() {
      return [];
    },
    async run(command) {
      ran.push(command);
      return { exitCode: 0, output: '3 passing' };
    },
  };
}

const CMDS = { commands: ['npm run compile', 'npm test'] };

async function verify(h: object) {
  const issue = bead(stored(h));
  const ran: string[] = [];
  const r = await verifyBead('bw-x', fakeBackend(issue), passingWorkspace(ran), CMDS);
  return { r, ran, labels: issue.labels };
}

suite('handoff parity: every handoff validateHandoff accepts, verifyBead labels by its outcome (bw-kbex)', () => {
  test('done: the checks run and the bead is dispatch-needs-merge', async () => {
    const { r, ran, labels } = await verify({ ...base, outcome: 'done', ac_evidence: met });
    assert.strictEqual(r.label, 'dispatch-needs-merge', r.reason);
    assert.strictEqual(r.passed, true);
    assert.deepStrictEqual(r.checks.map((c) => c.name), ['handoff', 'acceptance', 'rerun', 'test-integrity']);
    assert.deepStrictEqual(ran, CMDS.commands);
    assert.deepStrictEqual(labels, ['dispatch-needs-merge']);
  });

  test('blocked with a decision: dispatch-waiting (blocked), blocked true, nothing rerun (bw-eptd.3)', async () => {
    const { r, ran, labels } = await verify({ ...base, outcome: 'blocked', decision: DECISION, ac_evidence: unmet });
    assert.strictEqual(r.label, 'dispatch-waiting');
    assert.strictEqual(r.waitingReason, 'blocked');
    assert.strictEqual(r.blocked, true);
    assert.deepStrictEqual(ran, []);
    assert.deepStrictEqual(labels, ['dispatch-waiting']);
  });

  test('needs-input with a decision and no question (contract 6): dispatch-waiting (question), the ask named', async () => {
    const { r, ran, labels } = await verify({ ...base, outcome: 'needs-input', decision: DECISION, ac_evidence: unmet });
    assert.strictEqual(r.label, 'dispatch-waiting', r.reason);
    assert.strictEqual(r.waitingReason, 'question');
    assert.match(r.reason ?? '', /Lower the target, or keep tuning\?/);
    assert.deepStrictEqual(ran, []);
    assert.deepStrictEqual(labels, ['dispatch-waiting']);
  });

  test('needs-input with the legacy question as well as a decision: dispatch-waiting (question), the question named', async () => {
    // The writer requires `decision` on every non-done outcome, so the legacy shape it still accepts is
    // `question` beside `decision`; the reader prefers `question` there.
    const { r, ran, labels } = await verify({ ...base, outcome: 'needs-input', question: 'Which fixture?', decision: DECISION, ac_evidence: unmet });
    assert.strictEqual(r.label, 'dispatch-waiting', r.reason);
    assert.strictEqual(r.waitingReason, 'question');
    assert.match(r.reason ?? '', /Which fixture\?/);
    assert.deepStrictEqual(ran, []);
    assert.deepStrictEqual(labels, ['dispatch-waiting']);
  });

  test('needs-input with the legacy question only: contract 6 refuses a new one, but one already stored still reads as dispatch-waiting (question)', async () => {
    const legacy = { ...base, outcome: 'needs-input', question: 'Which fixture?', ac_evidence: unmet };
    const errs = kit.validateHandoff(legacy, CRITERIA);
    assert.deepStrictEqual(errs, ['decision is required when outcome is blocked or needs-input']);
    // Stored as the writer stores any handoff, as a pre-contract-6 session left it.
    const issue = bead(stored(legacy, false));
    const ran: string[] = [];
    const r = await verifyBead('bw-x', fakeBackend(issue), passingWorkspace(ran), CMDS);
    assert.strictEqual(r.label, 'dispatch-waiting', r.reason);
    assert.strictEqual(r.waitingReason, 'question');
    assert.match(r.reason ?? '', /Which fixture\?/);
    assert.deepStrictEqual(ran, []);
    assert.deepStrictEqual(issue.labels, ['dispatch-waiting']);
  });
});
