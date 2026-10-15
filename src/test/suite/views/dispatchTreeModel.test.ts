import * as assert from 'assert';
import { DispatchPrefs, deriveDispatch } from '../../../dispatch/model/dispatch';
import { commandCandidates, CONNECT_STATES, epicBeadNodes, epicBands, pickItem, queueNodes, sessionNodes, SESSION_STATES, STATE_PRESENTATION } from '../../../views/dispatchTreeModel';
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

  test('re-ranks when an priority of an epic changes: the beads of the more urgent epic lead the epic-first queue', () => {
    const firstEpic = (issues = syntheticIssues()) => {
      const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
      return m.items.find((i) => i.id === queueNodes(m)[0].id)!.epicId;
    };
    assert.strictEqual(firstEpic(), 'bw-e2');
    const flipped = syntheticIssues().map((i) => (i.id === 'bw-e1' ? { ...i, priority: 0, createdAt: '2026-09-01T00:00:00Z' } : i));
    assert.strictEqual(firstEpic(flipped), 'bw-e1');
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
      'bw-merge': 'Ready to merge',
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

  test('bw-mzcx: a row Connect is offered on gains a .shown suffix while its session is shown; every other row keeps its value', () => {
    const issues = syntheticIssues();
    const plainValues = new Map(sessionNodes(model()).map((n) => [n.id, n.contextValue]));
    const shown = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW, sessionShown: new Set(issues.map((i) => i.id)) }, PREFS);
    const nodes = sessionNodes(shown);
    assert.ok(nodes.some((n) => CONNECT_STATES.includes(shown.items.find((i) => i.id === n.id)!.state)), 'the fixture has a Connect row');
    for (const n of nodes) {
      const state = shown.items.find((i) => i.id === n.id)!.state;
      assert.strictEqual(n.contextValue, CONNECT_STATES.includes(state) ? `${plainValues.get(n.id)}.shown` : plainValues.get(n.id), `${n.id} (${state})`);
    }
  });

  test('a manual claim (bw-vsnu) gets its own context value and description, naming the owning chat session; a dead one says so', () => {
    const issues = [
      bead('bw-chat', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'chat-session-abc' } }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);
    const node = sessionNodes(m).find((n) => n.id === 'bw-chat')!;
    assert.strictEqual(node.contextValue, 'session.yours-manual');
    assert.match(node.description, /^Yours · in chat chat-ses · ended$/);
  });

  test('a manual claim with a live session is in chat, not ended', () => {
    const issues = [
      bead('bw-chat', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'chat-session-abc' } }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set(['bw-chat']), now: NOW }, PREFS);
    const node = sessionNodes(m).find((n) => n.id === 'bw-chat')!;
    assert.strictEqual(node.description, 'Yours · in chat chat-ses');
  });

  test('a taken-over yours bead keeps the plain session.yours context value', () => {
    assert.strictEqual(sessionNodes(model()).find((n) => n.id === 'bw-yours')!.contextValue, 'session.yours');
  });
});

suite('commandCandidates', () => {
  const ids = (kind: Parameters<typeof commandCandidates>[1]) => commandCandidates(model(), kind).map((n) => n.id);

  test('sling offers the queue in rank order', () => {
    assert.deepStrictEqual(ids('sling'), model().queue);
  });

  test('take over offers the beads (never a live background session, which has no terminal: bw-jnxr) waiting on the human (question, stuck, ready to merge); relaunch only session-lost ones (an answered bead is resumed by Input needed…, bw-rdcs.8)', () => {
    assert.deepStrictEqual(ids('attach'), ['bw-input', 'bw-fail', 'bw-merge']);
    assert.deepStrictEqual(ids('relaunch'), ['bw-lost']);
  });

  test('stop (bw-vbvr) offers only the in-session bead', () => {
    assert.deepStrictEqual(ids('stop'), ['bw-run']);
  });

  test('answer offers beads waiting on an answer and beads whose verify failed; send back only beads ready to merge; connect every state with a session to connect to', () => {
    assert.deepStrictEqual(ids('answer'), ['bw-input', 'bw-fail']);
    assert.deepStrictEqual(ids('sendBack'), ['bw-merge']);
    assert.deepStrictEqual(ids('merge'), ['bw-merge']);
    assert.deepStrictEqual(ids('connect'), ['bw-lost', 'bw-input', 'bw-fail', 'bw-merge']);
    // bw-eekp: View output is for the sessions that are running or were lost; the others have a handoff to read instead
    assert.deepStrictEqual(ids('viewOutput'), ['bw-run', 'bw-lost']);
  });

  test('diff offers only beads ready to merge; approve only drafts', () => {
    assert.deepStrictEqual(ids('diff'), ['bw-merge']);
    assert.deepStrictEqual(ids('approve'), ['bw-draft']);
  });

  test('hand back to system offers only taken-over beads; set aside offers the beads waiting on the human, never a live session or an unmanaged bead (bw-rdcs.9)', () => {
    assert.deepStrictEqual(ids('handBackToSystem'), ['bw-yours']);
    assert.deepStrictEqual(ids('setAside'), ['bw-lost', 'bw-input', 'bw-fail', 'bw-merge', 'bw-yours']);
  });

  test('hand back to system never offers a manual claim: it has no session to hand back to (bw-vsnu)', () => {
    const issues = [...syntheticIssues(), bead('bw-chat', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'chat-1' } })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.deepStrictEqual(commandCandidates(m, 'handBackToSystem').map((n) => n.id), ['bw-yours']);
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

suite('pickItem: the picker mapping always leads with the bead id (bw-jdag)', () => {
  test('a queued bead\'s item has a label that starts with its id, with rank and priority moved to the description', () => {
    const m = model();
    const node = queueNodes(m)[0];
    const item = pickItem(node);
    assert.ok(item.label.startsWith(node.id), item.label);
    assert.match(item.description, /^#1 P\d+/);
  });

  test('the queue description keeps a risen bead\'s "via" note after the rank and priority', () => {
    const m = model();
    const risen = m.items.find((i) => i.priorityFrom !== undefined && i.state === 'ready')!;
    const node = queueNodes(m).find((n) => n.id === risen.id)!;
    const item = pickItem(node);
    assert.match(item.description, new RegExp(`^#\\d+ P\\d+ · ↑ via ${risen.priorityFrom}$`));
  });

  test('a session or plain node already leads with the id, so its item is unchanged', () => {
    const m = model();
    const node = sessionNodes(m)[0];
    const item = pickItem(node);
    assert.strictEqual(item.label, node.label);
    assert.strictEqual(item.description, node.description);
  });

  test('every commandCandidates row, from any tree, leads its label with the bead id', () => {
    const m = model();
    (['sling', 'show'] as const).forEach((kind) => {
      commandCandidates(m, kind).forEach((n) => {
        assert.ok(pickItem(n).label.startsWith(n.id), `${kind}: ${n.label}`);
      });
    });
  });

  test('queueNodes itself is unchanged: it still labels rows "#rank P<priority> title"', () => {
    const m = model();
    const nodes = queueNodes(m);
    nodes.forEach((n, i) => {
      const item = m.items.find((x) => x.id === n.id)!;
      assert.strictEqual(n.label, `#${i + 1} P${item.effectivePriority} ${item.title}`);
    });
  });
});

suite('epicBands', () => {
  test('groups the open epics into P0..P4 bands, listing only bands that hold an epic, in epic order', () => {
    const bands = epicBands(model());
    assert.deepStrictEqual(bands.map((b) => [b.label, b.epics.map((e) => e.id)]), [['P0', ['bw-e2']], ['P1', ['bw-e1']]]);
  });

  test('within a band the epics follow (created_at, id): the model epic order', () => {
    const issues = syntheticIssues().concat([
      bead('bw-e3', { issueType: 'epic', priority: 1, createdAt: '2026-09-01T00:00:00Z', title: 'Older' }),
      bead('bw-e0', { issueType: 'epic', priority: 1, createdAt: '2026-10-01T00:00:00Z', title: 'Same age, lower id' }),
    ]);
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.deepStrictEqual(epicBands(m)[1].epics.map((e) => e.id), ['bw-e3', 'bw-e0', 'bw-e1']);
  });

  test('an epic reads "●<in flight> ◌<open, not held> · <eligible> eligible", titled by the epic', () => {
    const m = model();
    const e1 = m.epics.find((e) => e.id === 'bw-e1')!;
    const node = epicBands(m).flatMap((b) => b.epics).find((e) => e.id === 'bw-e1')!;
    assert.strictEqual(node.label, `${e1.id} ${e1.title}`);
    assert.strictEqual(node.description, `●${e1.inFlight} ◌${e1.open - e1.inFlight} · ${e1.eligible} eligible`);
    assert.ok(e1.inFlight > 0 && e1.eligible > 0, 'the fixture epic has both');
    assert.strictEqual(node.contextValue, 'epic');
  });

  test('no epics gives no bands', () => {
    assert.deepStrictEqual(epicBands(deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS)), []);
  });
});

suite('epicBeadNodes', () => {
  test('lists the open beads of the epic, the eligible ones first in queue order, then the rest by priority and id', () => {
    const m = model();
    const nodes = epicBeadNodes(m, 'bw-e1');
    const ids = nodes.map((n) => n.id);
    const mine = m.items.filter((i) => i.epicId === 'bw-e1');
    assert.deepStrictEqual([...ids].sort(), mine.map((i) => i.id).sort());
    const ready = m.queue.filter((id) => ids.includes(id));
    assert.deepStrictEqual(ids.slice(0, ready.length), ready);
    const rest = nodes.slice(ready.length).map((n) => m.items.find((i) => i.id === n.id)!);
    assert.deepStrictEqual(rest.map((i) => [i.priority, i.id]), [...rest].sort((a, b) => a.priority - b.priority || (a.id < b.id ? -1 : 1)).map((i) => [i.priority, i.id]));
  });

  test('a bead reads "<id> title" with its state, and an eligible one is a Queue bead (so Sling works from here)', () => {
    const m = model();
    const nodes = epicBeadNodes(m, 'bw-e1');
    const run = nodes.find((n) => n.id === 'bw-run')!;
    assert.strictEqual(run.label, 'bw-run ' + m.items.find((i) => i.id === 'bw-run')!.title);
    assert.match(run.description, /In session/);
    assert.strictEqual(nodes.find((n) => n.id === 'bw-r1')!.contextValue, 'queue.bead');
  });

  test('an unknown epic has no beads', () => {
    assert.deepStrictEqual(epicBeadNodes(model(), 'bw-nope'), []);
  });
});

suite('commandCandidates: the reconcile offer (bw-rzuv.3)', () => {
  const offered = () => {
    const issues = [
      ...syntheticIssues(),
      bead('bw-end', { status: 'in_progress', labels: ['dispatch-running'] }),
      bead('bw-dead', { status: 'in_progress', labels: ['dispatch-retrying'] }),
    ];
    return deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, reconcileOffers: new Set(['bw-end', 'bw-dead']), now: NOW }, PREFS);
  };

  test('verifyNow offers exactly the beads that ended without a handoff, running or retrying', () => {
    assert.deepStrictEqual(commandCandidates(offered(), 'verifyNow').map((n) => n.id), ['bw-dead', 'bw-end']);
    assert.deepStrictEqual(commandCandidates(model(), 'verifyNow'), []);
  });

  test('set aside also offers a dead retrying bead, and connect already does; relaunch never does', () => {
    const ids = (kind: Parameters<typeof commandCandidates>[1]) => commandCandidates(offered(), kind).map((n) => n.id);
    assert.ok(ids('setAside').includes('bw-dead'));
    assert.ok(ids('connect').includes('bw-dead'));
    assert.ok(!ids('relaunch').includes('bw-dead'));
    assert.ok(ids('relaunch').includes('bw-end'));
    assert.ok(!commandCandidates(model(), 'setAside').some((n) => n.id === 'bw-dead'));
  });
});
