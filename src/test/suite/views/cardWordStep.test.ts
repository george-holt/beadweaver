import * as assert from 'assert';
import type { RunRecord } from '../../../dispatch/runRecord';
import { liveRunStepWords } from '../../../dispatch/runSteps';
import { deriveDispatch, type DispatchPrefs } from '../../../dispatch/model/dispatch';
import { buildStripView } from '../../../views/dispatchStripModel';
import { allBeadNodes, workingNode } from '../../../views/dispatchTreeModel';
import { cardLook } from '../../../views/dispatchGraphModel';
import { bead, NOW } from '../dispatch/model/fixture';

// bw-wrwc: a bead's card says which step its check is on.

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const iso = (ms: number): string => new Date(ms).toISOString();

const run = (over: Partial<RunRecord> = {}): RunRecord => ({
  id: 'r1',
  check: 'verify',
  source: 'verify',
  beads: ['bw-v'],
  state: 'running',
  startedAt: iso(NOW - 200_000),
  planned: ['npm ci', 'npm run compile', 'npm test'],
  commands: [
    { command: 'npm ci', startedAt: iso(NOW - 190_000), endedAt: iso(NOW - 150_000), exitCode: 0 },
    { command: 'npm run compile', startedAt: iso(NOW - 150_000), endedAt: iso(NOW - 100_000), exitCode: 0 },
    { command: 'npm test', startedAt: iso(NOW - 100_000) },
  ],
  log: '/runs/r1.log',
  ...over,
});

const verifying = (id: string) => bead(id, { status: 'in_progress', labels: ['dispatch-verifying'] });
const derive = (runSteps: Map<string, string>, testProgress?: Map<string, { done: number; failed: number; total?: number; startedAt: number }>) =>
  deriveDispatch({ issues: [verifying('bw-v')], liveSessions: new Set(), now: NOW, runSteps, testProgress }, PREFS);

suite('card word step (bw-wrwc)', () => {
  test('a live Build and tests reads "step 3 of 3: npm test" with the live test count on the card', () => {
    const words = liveRunStepWords([run()], NOW);
    assert.strictEqual(words.get('bw-v'), 'step 3 of 3: npm test');
    const m = derive(words, new Map([['bw-v', { done: 40, failed: 1, total: 100, startedAt: NOW }]]));
    assert.strictEqual(cardLook(m.items[0]).word, 'Verifying · step 3 of 3: npm test · tests 40/100, 1 failed');
  });

  test('Re-check (the queue\'s run) counts too; a scheduled check, a finished run and an abandoned run do not', () => {
    assert.ok(liveRunStepWords([run({ source: 'queue', check: 'queue' })], NOW).has('bw-v'));
    assert.strictEqual(liveRunStepWords([run({ source: 'interval', check: 'interval' })], NOW).size, 0);
    assert.strictEqual(liveRunStepWords([run({ state: 'passed' })], NOW).size, 0);
    assert.strictEqual(liveRunStepWords([run({ startedAt: iso(NOW - 25 * 60 * 60_000) })], NOW).size, 0);
  });

  test('without a live run the card word is unchanged', () => {
    assert.strictEqual(cardLook(derive(new Map()).items[0]).word, 'Verifying');
  });
});

suite('card word agrees (bw-wrwc)', () => {
  test('the card, the tree row and the sidebar strip show the same words for the same bead', () => {
    const m = derive(liveRunStepWords([run()], NOW), new Map([['bw-v', { done: 3, failed: 0, startedAt: NOW }]]));
    const card = cardLook(m.items[0]).word;
    assert.ok(card.includes('step 3 of 3: npm test'), card);
    assert.ok(allBeadNodes(m).find((n) => n.id === 'bw-v')!.description.startsWith(`${card} · `), 'tree row');
    assert.ok(workingNode(m).children.find((n) => n.id === 'bw-v')!.description.startsWith(`${card} · `), 'Active Beads row');
    assert.deepStrictEqual(buildStripView(m, NOW).current, [{ id: 'bw-v', word: card }]);
  });
});
