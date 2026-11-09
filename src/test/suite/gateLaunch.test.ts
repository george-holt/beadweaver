import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import type { Issue, IssueBackend } from '../../backend/types';
import { DispatchActions, type ActionsDeps } from '../../dispatch/actions';
import { checkEligibility } from '../../dispatch/eligibility';
import { launchApprovalRows } from '../../views/needsYouModel';
import { gateApprovalOf, launchHoldReader, launchHoldReaderAsync, stablePick } from '../../gates/launchGate';
import { resolveGatePolicy } from '../../gates/policy';
import { projectSettingsPath } from '../../settings/projectSettings';

/** bw-uvke.12: the Launch gate. human-before holds a bead until `gate_approval` is on it; the default holds nothing. */
const bead = (id: string, over: Partial<Issue> = {}): Issue => ({
  id,
  title: id,
  status: 'open',
  priority: 2,
  issueType: 'task',
  acceptanceCriteria: 'It works.',
  dependencies: [],
  metadata: { footprint: JSON.stringify(['kit/hooks/x.js']) },
  ...over,
});

suite('gate launch', () => {
  let root: string;
  let home: string;
  const settings = (value: unknown): void => {
    const file = projectSettingsPath(home, 'repo');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };
  const hold = () => launchHoldReader({ home, name: 'repo', showRepo: () => undefined });

  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gate-launch-'));
    home = path.join(root, 'home');
    fs.mkdirSync(home);
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  const kitHooksHumanBefore = {
    areas: { 'kit-hooks': ['kit/hooks/'] },
    gates: { launch: { entries: [{ type: 'check', mode: 'human-before', when: { areas: ['kit-hooks'] } }] } },
  };

  test('with {area: kit-hooks, mode: human-before} a bead whose footprint is kit/hooks/x.js is not eligible and waits for launch-approval; after Approve launch it is eligible', async () => {
    settings(kitHooksHumanBefore);
    const b = bead('bw-t');
    const held = checkEligibility([b], undefined, hold());
    assert.deepStrictEqual(held.eligible, []);
    assert.strictEqual(held.ineligible[0].reasons[0].rule, 'launch-gate');
    assert.strictEqual(held.ineligible[0].reasons[0].waitingReason, 'launch-approval');
    assert.strictEqual(held.ineligible[0].flagged, false);
    const rows = launchApprovalRows(held.ineligible);
    assert.deepStrictEqual(rows.map((r) => [r.id, r.contextValue]), [['bw-t', 'needsyou.launch-approval']]);
    assert.match(rows[0].description, /Launch approval/);

    // Approve launch writes gate_approval and reads it back.
    const store = new Map<string, Issue>([[b.id, b]]);
    const backend = {
      show: async (id: string) => store.get(id)!,
      setMetadata: async (id: string, key: string, value: string) => {
        const i = store.get(id)!;
        store.set(id, { ...i, metadata: { ...i.metadata, [key]: value } });
      },
    } as unknown as IssueBackend;
    let refreshed = 0;
    const actions = new DispatchActions({ backend, reviewer: () => 'george', refresh: () => refreshed++ } as unknown as ActionsDeps);
    const r = await actions.approveLaunch('bw-t');
    assert.strictEqual(r.approved, true);
    assert.strictEqual(refreshed, 1);
    const approved = store.get('bw-t')!;
    assert.strictEqual(gateApprovalOf(approved, 'launch')?.by, 'george');
    assert.deepStrictEqual(checkEligibility([approved], undefined, hold()).eligible, [approved]);
    assert.strictEqual(launchApprovalRows(checkEligibility([approved], undefined, hold()).ineligible).length, 0);

    const again = await actions.approveLaunch('bw-t');
    assert.deepStrictEqual([again.approved, 'reason' in again && again.reason], [false, 'already-approved']);
  });

  test('a bead outside the area is not held', () => {
    settings(kitHooksHumanBefore);
    const docs = bead('bw-d', { metadata: { footprint: JSON.stringify(['docs/a.md']) } });
    assert.deepStrictEqual(checkEligibility([docs], undefined, hold()).eligible, [docs]);
  });

  test('an approval with no by, or an unparseable at, does not count', () => {
    settings(kitHooksHumanBefore);
    const noBy = bead('bw-n', { metadata: { footprint: JSON.stringify(['kit/hooks/x.js']), gate_approval: JSON.stringify({ gate: 'launch', by: '', at: new Date().toISOString() }) } });
    const badAt = bead('bw-m', { metadata: { footprint: JSON.stringify(['kit/hooks/x.js']), gate_approval: JSON.stringify({ gate: 'launch', by: 'g', at: 'later' }) } });
    assert.strictEqual(checkEligibility([noBy, badAt], undefined, hold()).ineligible.length, 2);
  });

  test('sampled holds the same 1 in N beads every time, and 1 in 1 holds all', () => {
    settings({ gates: { launch: { entries: [{ type: 'check', mode: 'sampled', sample: 3 }] } } });
    const beads = Array.from({ length: 30 }, (_, i) => bead(`bw-s${i}`));
    const first = checkEligibility(beads, undefined, hold()).ineligible.map((x) => x.issue.id);
    const second = checkEligibility(beads, undefined, hold()).ineligible.map((x) => x.issue.id);
    assert.deepStrictEqual(first, second);
    assert.deepStrictEqual(first, beads.map((b) => b.id).filter((id) => stablePick(id, 3)));
    assert.ok(first.length > 0 && first.length < 30, `held ${first.length} of 30`);
    assert.ok(stablePick('anything', 1));
  });

  test('human-after at launch is refused by the schema with a reason, and the gate stays automatic', () => {
    const p = resolveGatePolicy({ repo: { launch: { entries: [{ type: 'check', mode: 'human-after' }] } } });
    assert.strictEqual(p.launch.mode, 'automatic');
    assert.match(p.launch.ignored[0].reason, /human-after is not allowed at launch/);
    settings({ gates: { launch: { entries: [{ type: 'check', mode: 'human-after' }] } } });
    const b = bead('bw-h');
    assert.deepStrictEqual(checkEligibility([b], undefined, hold()).eligible, [b]);
  });
});

suite('gate launch: default', () => {
  test('with no gates every bead eligibility matches main (no hold function, and a hold function that reads no settings)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gate-launch-d-'));
    try {
      const home = path.join(root, 'home');
      fs.mkdirSync(home);
      const beads = [
        bead('bw-a'),
        bead('bw-b', { labels: ['human-only'] }),
        bead('bw-c', { labels: ['dispatch-running'] }),
        bead('bw-d', { acceptanceCriteria: '' }),
        bead('bw-e', { labels: ['pool:gpu'] }),
      ];
      const pools = { sizes: { gpu: 1 }, used: { gpu: 1 } };
      const main = checkEligibility(beads, pools);
      const withGate = checkEligibility(beads, pools, launchHoldReader({ home, name: 'repo', showRepo: () => undefined }));
      assert.deepStrictEqual(withGate, main);
      assert.deepStrictEqual(main.eligible.map((i) => i.id), ['bw-a']);
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  test('bw-btnm: the async hold reader reads the repo layer once for N ready beads, never through the sync path', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gate-launch-e-'));
    try {
      const home = path.join(dir, 'home');
      const file = projectSettingsPath(home, 'repo');
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({
        areas: { 'kit-hooks': ['kit/hooks/'] },
        gates: { launch: { entries: [{ type: 'check', mode: 'human-before', when: { areas: ['kit-hooks'] } }] } },
      }));
      let reads = 0;
      const reader = await launchHoldReaderAsync({
        home,
        name: 'repo',
        repoRoot: dir,
        showRepo: () => { throw new Error('sync git on the host thread'); },
        showRepoAsync: async () => { reads++; return undefined; },
      });
      const beads = Array.from({ length: 50 }, (_, i) => bead(`bw-n${i}`));
      const result = checkEligibility(beads, undefined, reader);
      assert.strictEqual(reads, 1);
      assert.strictEqual(result.ineligible.length, 50);
      assert.strictEqual(result.ineligible[0].reasons[0].rule, 'launch-gate');
    } finally {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });
});
