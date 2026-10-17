import * as assert from 'assert';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, DispatchSnapshot, deriveDispatch } from '../../../dispatch/model/dispatch';
import { buildDependencyView, OTHER_GROUP_ID } from '../../../views/dependencyViewModel';
import { buildMatrixView } from '../../../views/matrixModel';
import { bead, blocks, NOW } from '../dispatch/model/fixture';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { complexScenario } = require('../../../../scripts/seed-bw-demo-complex.js');

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };

/** The complex bw-demo scenario (bw-hywc), converted to `Issue[]` the same way the elkjs spike does (scripts/spike/elk-layout/compare.ts). */
function complexFixtureIssues(): Issue[] {
  const { beads, deps } = complexScenario() as {
    beads: { id: string; title: string; type: string; epic?: string; status?: string; priority: string; labels?: string[]; acceptance?: string }[];
    deps: { id: string; on: string; type: string }[];
  };
  return beads.map(
    (b): Issue => ({
      id: b.id,
      title: b.title,
      status: b.status ?? 'open',
      priority: Number(b.priority),
      issueType: b.type,
      acceptanceCriteria: b.acceptance ?? '',
      createdAt: '2026-10-09T00:00:00Z',
      updatedAt: '2026-10-09T00:00:00Z',
      ...(b.epic ? { parent: b.epic } : {}),
      ...(b.labels ? { labels: b.labels } : {}),
      dependencies: deps.filter((d) => d.id === b.id).map((d) => ({ dependsOnId: d.on, type: d.type })),
    }),
  );
}

function matrixOf(issues: Issue[]) {
  const snap: DispatchSnapshot = { issues, liveSessions: new Set<string>(), now: NOW };
  const model = deriveDispatch(snap, PREFS);
  const dependencies = buildDependencyView(model);
  return { model, dependencies, matrix: buildMatrixView(dependencies) };
}

suite('matrixModel: the complex fixture', () => {
  const { model, dependencies, matrix } = matrixOf(complexFixtureIssues());

  test('every open bead appears exactly once, as both a row and a column', () => {
    assert.strictEqual(matrix.beads.length, model.items.length);
    assert.deepStrictEqual(
      new Set(matrix.beads.map((b) => b.id)),
      new Set(model.items.map((i) => i.id)),
    );
  });

  test('epic blocks are contiguous, non-overlapping, and cover every bead; Other is last when present', () => {
    let next = 0;
    for (const block of matrix.epics) {
      assert.strictEqual(block.start, next, `${block.id} starts where the previous block ended`);
      assert.ok(block.end > block.start, `${block.id} is non-empty`);
      next = block.end;
    }
    assert.strictEqual(next, matrix.beads.length, 'blocks cover every row/column');
    const otherIndex = matrix.epics.findIndex((b) => b.id === OTHER_GROUP_ID);
    if (otherIndex >= 0) {
      assert.strictEqual(otherIndex, matrix.epics.length - 1, 'Other is the last block');
    }
  });

  test('every within-epic dependency sits below the diagonal (blocker column before dependent row)', () => {
    const withinEpic = matrix.cells.filter((c) => !c.crossEpic);
    assert.ok(withinEpic.length > 0, 'the fixture actually has within-epic dependencies to check');
    for (const c of withinEpic) {
      assert.ok(c.col < c.row, `${c.from} -> ${c.to}: col ${c.col} should be left of row ${c.row}`);
    }
  });

  test('cross-epic and whole-epic-wait counts match an independent count over the shared dependency slice', () => {
    const groupIdOf = new Map(dependencies.beads.map((b) => [b.id, b.groupId]));
    const epicGroupIds = new Set(dependencies.groups.map((g) => g.id).filter((id) => id !== OTHER_GROUP_ID));
    let expectedCross = 0;
    let expectedWithin = 0;
    let expectedEpicWaits = 0;
    for (const line of dependencies.lines) {
      if (epicGroupIds.has(line.from)) {
        expectedEpicWaits++;
      } else if (groupIdOf.get(line.from) !== groupIdOf.get(line.to)) {
        expectedCross++;
      } else {
        expectedWithin++;
      }
    }
    assert.strictEqual(matrix.cells.filter((c) => c.crossEpic).length, expectedCross, 'cross-epic cell count');
    assert.strictEqual(matrix.cells.filter((c) => !c.crossEpic).length, expectedWithin, 'within-epic cell count');
    assert.strictEqual(matrix.epicWaits.length, expectedEpicWaits, 'whole-epic-wait count');
    assert.ok(expectedCross > 0 && expectedEpicWaits > 0, 'the fixture actually exercises both kinds');
  });

  test('the complex fixture\'s epic graph is acyclic, so nothing in it is flagged against the order', () => {
    assert.ok(matrix.cells.every((c) => !c.againstOrder), 'no cell is against the order');
    assert.ok(matrix.epicWaits.every((w) => !w.againstOrder), 'no whole-epic wait is against the order');
  });
});

suite('matrixModel: dependencies against the order are flagged', () => {
  test('a two-way cross-epic dependency cannot both be below the diagonal: exactly one side is flagged', () => {
    const issues: Issue[] = [
      bead('bw-e1', { issueType: 'epic' }),
      bead('bw-e2', { issueType: 'epic' }),
      bead('bw-a', { parent: 'bw-e1', dependencies: blocks('bw-b') }),
      bead('bw-b', { parent: 'bw-e2', dependencies: blocks('bw-a') }),
    ];
    const { matrix } = matrixOf(issues);
    assert.strictEqual(matrix.cells.length, 2);
    assert.ok(matrix.cells.every((c) => c.crossEpic), 'both edges cross epics');
    const flagged = matrix.cells.filter((c) => c.againstOrder);
    assert.strictEqual(flagged.length, 1, 'exactly one direction of the cycle is against the order');
    const clean = matrix.cells.find((c) => !c.againstOrder)!;
    assert.ok(clean.col < clean.row, 'the un-flagged direction is still below the diagonal');
  });

  test('a bead waiting on a whole epic placed after it is flagged; one placed before it is not', () => {
    const issues: Issue[] = [
      bead('bw-e1', { issueType: 'epic' }),
      bead('bw-e2', { issueType: 'epic' }),
      bead('bw-up', { parent: 'bw-e2', dependencies: blocks('bw-e1') }), // e1 before e2: fine
      bead('bw-down', { parent: 'bw-e1', dependencies: blocks('bw-e2') }), // e2 forced after e1 already: against order
    ];
    const { matrix } = matrixOf(issues);
    assert.strictEqual(matrix.epicWaits.length, 2);
    const up = matrix.epicWaits.find((w) => w.to === 'bw-up')!;
    const down = matrix.epicWaits.find((w) => w.to === 'bw-down')!;
    assert.strictEqual(up.againstOrder, false);
    assert.strictEqual(down.againstOrder, true);
  });
});
