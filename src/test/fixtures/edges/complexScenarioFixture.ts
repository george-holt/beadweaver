import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { foldChains } from '../../../views/chainFold';
import { LayoutBead, LayoutEdge, LayoutGroup } from '../../../views/dependencyLayout';

// The complex bw-demo scenario (scripts/seed-bw-demo-complex.js), in memory: compiled to out/test/fixtures/edges,
// the repo root is 4 levels up.
const { complexScenario } = require('../../../../scripts/seed-bw-demo-complex.js') as {
  complexScenario(): {
    beads: { id: string; title: string; type: string; epic?: string; status?: string; priority: string; labels?: string[]; acceptance?: string }[];
    deps: { id: string; on: string; type: string }[];
  };
};

const OTHER = 'other';
const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const NOW = Date.parse('2026-10-16T00:00:00Z');

/**
 * The beads level's input on the complex scenario, folded as the view folds it (bw-uczr.20): the groups in
 * view order (model.epics, then Other), each open bead's group, and the bead-level dependency lines between
 * open beads, after foldChains. The same shape dependencyLayout.test.ts's `scenario()` builds inline.
 */
export function complexFoldedFixture(): { groups: LayoutGroup[]; beads: LayoutBead[]; edges: LayoutEdge[] } {
  const { beads: raw, deps } = complexScenario();
  const issues = raw.map(
    (b) =>
      ({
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
      }) as Issue,
  );
  const model = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);
  const epicIds = new Set(model.epics.map((e) => e.id));
  const groupOf = (epicId?: string) => (epicId && epicIds.has(epicId) ? epicId : OTHER);
  const groups: LayoutGroup[] = [
    ...model.epics.filter((e) => e.open + e.done > 0).map((e) => ({ id: e.id, title: e.title })),
    { id: OTHER, title: 'Other (no epic)' },
  ];
  const beads = model.items.map((i) => ({ id: i.id, epic: groupOf(i.epicId) }));
  const ids = new Set(beads.map((b) => b.id));
  const edges = model.items.flatMap((i) => i.unmet.filter((u) => ids.has(u)).map((u) => ({ from: u, to: i.id })));
  const f = foldChains(beads, edges, { neverFold: () => false });
  return { groups, beads: f.beads, edges: f.edges };
}
