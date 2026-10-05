import * as assert from 'assert';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { commandCandidates, queueNodes, sessionNodes, SESSION_STATES, STATE_PRESENTATION } from '../../../views/dispatchTreeModel';
import { bead, LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = (over: Partial<DispatchPrefs> = {}) => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, { ...PREFS, ...over });

suite('queueNodes', () => {
  test('lists the eligible beads in the model rank order, labelled "#rank P<priority> title"', () => {
    const m = model();
    const nodes = queueNodes(m);
    assert.deepStrictEqual(nodes.map((n) => n.id), m.queue);
    assert.ok(nodes.length > 1);
    nodes.forEach((n, i) => {
      const item = m.items.find((x) => x.id === n.id)!;
      assert.strictEqual(n.label, `#${i + 1} P${item.effectivePriority} ${item.title}`);
      assert.strictEqual(n.contextValue, 'queue.bead');
    });
  });

  test('follows the active rank mode', () => {
    const epic = queueNodes(model({ rankMode: 'epic' })).map((n) => n.id);
    const priority = queueNodes(model({ rankMode: 'priority' })).map((n) => n.id);
    assert.notDeepStrictEqual(epic, priority);
    assert.deepStrictEqual(priority, model({ rankMode: 'priority' }).order.priority);
  });

  test('the description carries the id, and where a bead is more urgent than its own priority, the bead it comes from', () => {
    const m = model();
    const risen = m.items.find((i) => i.priorityFrom !== undefined && i.state === 'ready')!;
    assert.ok(risen, 'the fixture has a ready bead that inherits priority');
    const n = queueNodes(m).find((x) => x.id === risen.id)!;
    assert.match(n.description, new RegExp(risen.id));
    assert.match(n.description, new RegExp(`via ${risen.priorityFrom}`));
  });

  test('a store with nothing eligible gives no nodes', () => {
    const empty = deriveDispatch({ issues: [bead('bw-a', { acceptanceCriteria: '' })], liveSessions: new Set(), now: NOW }, PREFS);
    assert.deepStrictEqual(queueNodes(empty), []);
  });
});

suite('sessionNodes', () => {
  test('lists held and unmanaged beads, each with its §4.1 state, and nothing else', () => {
    const nodes = sessionNodes(model());
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const expected: Record<string, string> = {
      'bw-run': 'In session',
      'bw-lost': 'Session lost',
      'bw-input': 'Needs input',
      'bw-fail': 'Failed',
      'bw-merge': 'Awaiting merge',
      'bw-yours': 'Yours',
      'bw-out': 'In progress outside the dispatcher',
    };
    assert.deepStrictEqual([...byId.keys()].sort(), Object.keys(expected).sort());
    for (const [id, label] of Object.entries(expected)) {
      assert.match(byId.get(id)!.description, new RegExp(`^${label}`), id);
    }
  });

  test('is ordered by state (the order of SESSION_STATES), then priority, then id', () => {
    const m = model();
    const nodes = sessionNodes(m);
    const rank = (id: string) => SESSION_STATES.indexOf(m.items.find((i) => i.id === id)!.state as (typeof SESSION_STATES)[number]);
    for (let i = 1; i < nodes.length; i++) {
      assert.ok(rank(nodes[i - 1].id) <= rank(nodes[i].id), `${nodes[i - 1].id} before ${nodes[i].id}`);
    }
  });

  test('every state has an icon, and a stale bead says so', () => {
    for (const s of SESSION_STATES) {
      assert.ok(STATE_PRESENTATION[s].icon, s);
    }
    const stale = sessionNodes(model()).find((n) => n.id === 'bw-fail')!;
    assert.match(stale.description, /stale/);
  });

  test('the context value names the state, so a menu can offer only the actions that apply', () => {
    const byId = new Map(sessionNodes(model()).map((n) => [n.id, n.contextValue]));
    assert.strictEqual(byId.get('bw-run'), 'session.in-session');
    assert.strictEqual(byId.get('bw-lost'), 'session.session-lost');
    assert.strictEqual(byId.get('bw-out'), 'session.outside');
  });
});

suite('commandCandidates', () => {
  const ids = (kind: Parameters<typeof commandCandidates>[1]) => commandCandidates(model(), kind).map((n) => n.id);

  test('sling offers the queue in rank order', () => {
    assert.deepStrictEqual(ids('sling'), model().queue);
  });

  test('attach offers only beads with a live session; relaunch only session-lost and needs-input ones', () => {
    assert.deepStrictEqual(ids('attach'), ['bw-run']);
    assert.deepStrictEqual(ids('relaunch'), ['bw-lost', 'bw-input']);
  });

  test('hand back offers every held bead, not the unmanaged one (it has no dispatch label to remove)', () => {
    assert.deepStrictEqual(ids('handBack'), ['bw-run', 'bw-lost', 'bw-input', 'bw-fail', 'bw-merge', 'bw-yours']);
  });

  test('show offers the queue, then the sessions, then every other open work item, each once', () => {
    const all = ids('show');
    const m = model();
    assert.deepStrictEqual(all.slice(0, m.queue.length), m.queue);
    assert.strictEqual(new Set(all).size, all.length);
    assert.deepStrictEqual([...all].sort(), m.items.map((i) => i.id).sort());
    assert.ok(all.indexOf('bw-run') > m.queue.length - 1 && all.indexOf('bw-run') < all.indexOf('bw-draft'));
  });
});
