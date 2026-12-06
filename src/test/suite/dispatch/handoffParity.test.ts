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
    async unsetMetadata(_id, key) {
      const rest = { ...issue.metadata };
      delete rest[key];
      issue.metadata = rest;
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
    assert.deepStrictEqual(r.checks.map((c) => c.name), ['handoff', 'acceptance', 'rerun', 'test-integrity', 'media']);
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

// bw-xncg.1: both writers make the same label change in the handoff's own write -- dispatch-verifying, or nothing for a
// held bead or one the queues own. scripts/dispatch/handoff.js's main runs in-process against a fake bd (this tier may
// not start a process). bd-submit.js runs only as a process against a real bd sandbox (kit/test/test-submit.js does
// that end to end), so here its write is pinned to the shared labelArgs/labelErrors it passes, applied to the same bead.
suite('handoffParity: handoff.js and bd-submit.js leave the same labels (bw-xncg.1)', () => {
  const root = path.join(__dirname, '..', '..', '..', '..');
  const lib = require(path.join(root, 'kit', 'hooks', 'lib', 'handoff.js')) as { labelArgs(labels: string[]): string[] };
  const script = require(path.join(root, 'scripts', 'dispatch', 'handoff.js')) as {
    main(argv: string[], io: object): number;
  };
  const done = { ...base, outcome: 'done', ac_evidence: [{ criterion: 1, met: true, evidence: 'ran it' }] };

  /** The labels a bead carrying `labels` holds after one `bd update` with `args`, applied as bd applies them. */
  function applied(labels: string[], args: string[]): string[] {
    let out = [...labels];
    for (let i = 0; i < args.length; i++) {
      if (args[i] === '--add-label' && !out.includes(args[i + 1])) out.push(args[i + 1]);
      if (args[i] === '--remove-label') out = out.filter((l) => l !== args[i + 1]);
    }
    return out;
  }

  /** handoff.js's main against one fake bead carrying `labels`; returns its exit code, its labels after, and the writes. */
  function runHandoff(labels: string[]): { code: number; labels: string[]; writes: string[][]; err: string } {
    const fs = require('fs') as typeof import('fs');
    const os = require('os') as typeof import('os');
    const store = { labels: [...labels], metadata: {} as Record<string, string> };
    const writes: string[][] = [];
    const bd = (args: string[]): string => {
      if (args[0] === 'show') {
        return JSON.stringify([{ acceptance_criteria: 'one', labels: store.labels, metadata: store.metadata }]);
      }
      writes.push(args);
      store.labels = applied(store.labels, args);
      for (let i = 0; i < args.length; i++) {
        if (args[i] === '--set-metadata') {
          const at = args[i + 1].indexOf('=');
          store.metadata[args[i + 1].slice(0, at)] = args[i + 1].slice(at + 1);
        }
      }
      return '';
    };
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-parity-'));
    const hf = path.join(dir, 'h.json');
    fs.writeFileSync(hf, JSON.stringify(done));
    let err = '';
    try {
      const code = script.main(['bw-x', hf], {
        bd,
        inspectBranch: () => ({ porcelain: '', ahead: 1 }),
        stdout: { write: () => true },
        stderr: { write: (s: string) => ((err += s), true) },
      });
      return { code, labels: store.labels, writes, err };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }

  test('bd-submit.js writes the shared labelArgs in its handoff update and reads them back with labelErrors', () => {
    const src = require('fs').readFileSync(path.join(root, 'kit', 'hooks', 'bd-submit.js'), 'utf8') as string;
    assert.match(src, /runBd\(\['update', id, \.\.\.metadataArgs\(handoff\), \.\.\.labelArgs\(bead\.labels\)/);
    assert.match(src, /const change = labelChange\(bead\.labels\)/);
    assert.match(src, /labelErrors\(change, after\.labels\)/);
  });

  const cases: string[][] = [
    ['dispatch-running'],
    ['dispatch-waiting', 'pool:x'],
    ['dispatch-needs-merge'],
    ['dispatch-verifying'],
    ['dispatch-running', 'hold'],
    ['dispatch-merging'],
    ['dispatch-parked'],
    ['dispatch-queued'],
    ['dispatch-cleanup-pending'],
  ];
  for (const labels of cases) {
    test(`${labels.join(' + ')}: the same labels from either writer, in the handoff's one write`, () => {
      const r = runHandoff(labels);
      assert.strictEqual(r.code, 0, r.err);
      assert.strictEqual(r.writes.length, 1);
      assert.deepStrictEqual([...r.labels].sort(), applied(labels, lib.labelArgs(labels)).sort());
      const keeps = labels.includes('hold') || labels.some((l) => ['dispatch-merging', 'dispatch-parked', 'dispatch-queued', 'dispatch-cleanup-pending'].includes(l));
      assert.deepStrictEqual(r.labels.filter((l) => l.startsWith('dispatch-')), keeps ? labels.filter((l) => l.startsWith('dispatch-')) : ['dispatch-verifying']);
    });
  }
});
