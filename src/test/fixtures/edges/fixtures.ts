import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { CARD_STEP, LANE_COLUMN_X, LaneInput, PlacedLane, PlacedTile, buildLanesView, laneInputs, layoutLanes } from '../../../views/dispatchGraphModel';
import { LIVE_SESSIONS, NOW } from '../../suite/dispatch/model/fixture';

/** One gallery fixture (bw-gkqm.2): a laid-out canvas plus the edges to route and score over it. */
export interface EdgeFixture {
  name: string;
  cards: Map<string, PlacedTile>;
  edges: { from: string; to: string }[];
  /** The lane bands this fixture laid out (bw-gkqm.4): each lane's own y-range, for stub containment checks. */
  lanes: PlacedLane[];
}

const ids = (p: string, n: number) => Array.from({ length: n }, (_, i) => `${p}${i}`);

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };

// Compiled to out/test/fixtures/edges; the JSON fixture stays under src/ (tsc does not copy it).
const SCENARIO_V3 = path.resolve(__dirname, '../../../../src/test/fixtures/scenario-v3.issues.json');

/** Today's demo graph (the converted `scenario-v3` fixture, same as the one `dispatchEdges.test.ts` routes). */
function todayScenario(): EdgeFixture {
  const issues: Issue[] = JSON.parse(fs.readFileSync(SCENARIO_V3, 'utf8'));
  const view = buildLanesView(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS), {});
  const layout = layoutLanes(laneInputs(view, true));
  const edges = view.edges.filter((e) => layout.cards.has(e.from) && layout.cards.has(e.to));
  return { name: 'today-scenario', cards: layout.cards, edges, lanes: layout.lanes };
}

/** Stress case: four lanes (epics), each edge crossing from an earlier lane's cards to a later lane's — the shape the epic's stub decision (bw-gkqm.4) exists to tame. */
function crossEpicFanout(): EdgeFixture {
  const laneDefs: LaneInput[] = ['a', 'b', 'c', 'd'].map((l) => ({
    id: l,
    columns: [ids(`${l}r`, 4), ids(`${l}f`, 4), ids(`${l}n`, 4), ids(`${l}l`, 4)],
    plan: [],
  }));
  const layout = layoutLanes(laneDefs);
  const lane = ['a', 'b', 'c', 'd'];
  const edges: { from: string; to: string }[] = [];
  lane.forEach((from, i) => {
    lane.forEach((to, j) => {
      if (i < j) {
        edges.push({ from: `${from}r0`, to: `${to}n0` }, { from: `${from}f1`, to: `${to}l2` });
      }
    });
  });
  return { name: 'cross-epic-fanout', cards: layout.cards, edges, lanes: layout.lanes };
}

/** Stress case: a 24-long chain through the Needs-planning band, whose column cycles `n % 4` independent of row — every 4th link loops backward. */
function deepChain(): EdgeFixture {
  const chain = ids('p', 24);
  const layout = layoutLanes([{ id: 'a', columns: [[], [], [], []], plan: chain }]);
  const edges = chain.slice(0, -1).map((from, i) => ({ from, to: chain[i + 1] }));
  return { name: 'deep-chain', cards: layout.cards, edges, lanes: layout.lanes };
}

/** Stress case: 12 blockers in Ready fan in on a single dependent in Later. */
function fanIn10(): EdgeFixture {
  const blockers = ids('r', 12);
  const layout = layoutLanes([{ id: 'a', columns: [blockers, [], [], ['l0']], plan: [] }]);
  const edges = blockers.map((from) => ({ from, to: 'l0' }));
  return { name: 'fan-in-10', cards: layout.cards, edges, lanes: layout.lanes };
}

/** Stress case: the 14px Ready-to-In-flight gutter, with every In-flight card offset half a row so each hop crosses it on a diagonal. */
function narrowGutter(): EdgeFixture {
  const n = 8;
  const cards = new Map<string, PlacedTile>();
  const ready = ids('r', n);
  const inFlight = ids('f', n);
  ready.forEach((id, i) => cards.set(id, { x: LANE_COLUMN_X[0], y: 40 + i * CARD_STEP }));
  inFlight.forEach((id, i) => cards.set(id, { x: LANE_COLUMN_X[1], y: 40 + i * CARD_STEP + CARD_STEP / 2 }));
  const edges = ready.map((from, i) => ({ from, to: inFlight[i] }));
  const height = Math.max(...[...cards.values()].map((c) => c.y)) + CARD_STEP;
  return { name: 'narrow-gutter', cards, edges, lanes: [{ id: 'a', y: 0, height }] };
}

export function buildEdgeFixtures(): EdgeFixture[] {
  return [todayScenario(), crossEpicFanout(), deepChain(), fanIn10(), narrowGutter()];
}
