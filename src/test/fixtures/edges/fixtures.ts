import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { foldChains } from '../../../views/chainFold';
import { GraphLayoutInputs, buildLanesView, graphLayoutInputs } from '../../../views/dispatchGraphModel';
import { LIVE_SESSIONS, NOW } from '../../suite/dispatch/model/fixture';

/** One Graph view fixture (bw-pter): the layout input the view builds from its lanes, by name. */
export interface GraphFixture {
  name: string;
  inputs: GraphLayoutInputs;
}

const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };

// Compiled to out/test/fixtures/edges; the JSON fixture and the seed script stay where they are (tsc copies neither).
const SCENARIO_V3 = path.resolve(__dirname, '../../../../src/test/fixtures/scenario-v3.issues.json');
const { complexScenario } = require('../../../../scripts/seed-bw-demo-complex.js') as {
  complexScenario(): {
    beads: { id: string; title: string; type: string; epic?: string; status?: string; priority: string; labels?: string[]; acceptance?: string }[];
    deps: { id: string; on: string; type: string }[];
  };
};

/** What the Graph view lays out for `view`: its inputs with long chains folded, as graph.tsx folds them (bw-pter). */
function asDrawn(view: ReturnType<typeof buildLanesView>): GraphLayoutInputs {
  const inputs = graphLayoutInputs(view, true);
  const folded = foldChains(inputs.beads, inputs.edges, { neverFold: () => false });
  return { groups: inputs.groups, beads: folded.beads, edges: folded.edges };
}

/** Today's demo graph (the converted `scenario-v3` fixture), Show done on. */
function todayScenario(): GraphFixture {
  const issues: Issue[] = JSON.parse(fs.readFileSync(SCENARIO_V3, 'utf8'));
  const view = buildLanesView(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS), {});
  return { name: 'today-scenario', inputs: asDrawn(view) };
}

/** The complex bw-demo scenario (scripts/seed-bw-demo-complex.js), the one `npm run demo:verify-graph` seeds, Show done on. */
function complexDemo(): GraphFixture {
  const { beads, deps } = complexScenario();
  const issues = beads.map(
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
  const view = buildLanesView(deriveDispatch({ issues, liveSessions: new Set(), now: Date.parse('2026-10-16T00:00:00Z') }, PREFS), {});
  return { name: 'complex-demo', inputs: asDrawn(view) };
}

/** Stress case: four epics of eight beads, each epic's first two beads blocking beads in every later epic. */
function crossEpicFanout(): GraphFixture {
  const epics = ['a', 'b', 'c', 'd'];
  const edges: { from: string; to: string }[] = [];
  epics.forEach((from, i) => epics.forEach((to, j) => i < j && edges.push({ from: `${from}0`, to: `${to}4` }, { from: `${from}1`, to: `${to}6` })));
  return {
    name: 'cross-epic-fanout',
    inputs: { groups: epics.map((id) => ({ id, title: `Epic ${id}` })), beads: epics.flatMap((e) => ids(e, 8).map((id) => ({ id, epic: e }))), edges },
  };
}

/** Stress case: a 24-long chain inside one epic. */
function deepChain(): GraphFixture {
  const chain = ids('p', 24);
  return {
    name: 'deep-chain',
    inputs: { groups: [{ id: 'a', title: 'Chain' }], beads: chain.map((id) => ({ id, epic: 'a' })), edges: chain.slice(0, -1).map((from, i) => ({ from, to: chain[i + 1] })) },
  };
}

/** Stress case: 12 blockers fan in on one dependent, beside 9 beads with no dependency. */
function fanIn12(): GraphFixture {
  const blockers = ids('r', 12);
  return {
    name: 'fan-in-12',
    inputs: {
      groups: [{ id: 'a', title: 'Fan in' }],
      beads: [...blockers, 'l0', ...ids('x', 9)].map((id) => ({ id, epic: 'a' })),
      edges: blockers.map((from) => ({ from, to: 'l0' })),
    },
  };
}

/** Stress case: ten small epics with no dependency at all, which pack side by side rather than one row each. */
function manySmallEpics(): GraphFixture {
  const epics = ids('e', 10);
  return {
    name: 'many-small-epics',
    inputs: { groups: epics.map((id) => ({ id, title: id })), beads: epics.flatMap((e) => ids(`${e}-`, 3).map((id) => ({ id, epic: e }))), edges: [] },
  };
}

export function buildGraphFixtures(): GraphFixture[] {
  return [todayScenario(), complexDemo(), crossEpicFanout(), deepChain(), fanIn12(), manySmallEpics()];
}
