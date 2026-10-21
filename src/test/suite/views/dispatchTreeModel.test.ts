import * as assert from 'assert';
import { StoredEvent } from '../../../dispatch/events';
import { DispatchPrefs, deriveDispatch, SessionPresence, STATE_PRESENTATION, STATES } from '../../../dispatch/model/dispatch';
import { PendingActionEntry } from '../../../dispatch/pendingActions';
import { activeBeadsBadge, activeBeadsNodes, allBeadNodes, commandCandidates, CONNECT_STATES, DEFAULT_ISSUE_FILTER, dependencyNodes, epicBeadNodes, epicBands, FilterableIssue, ISSUE_STATUSES, IssueFilter, issueFilterDescription, isIssueFilterActive, landedNode, matchesIssueFilter, noEpicBeadNodes, parseIssueFilter, PendingView, pickItem, queueNodes, SESSION_PILL_LABEL, statusOfState } from '../../../views/dispatchTreeModel';
import { bead, blocks, LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = (over: Partial<DispatchPrefs> = {}) => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, { ...PREFS, ...over });

function phaseEvent(at: string, phase: string, over: Partial<StoredEvent> = {}): StoredEvent {
  return { v: 1, at, kind: 'phase', phase, ...over } as StoredEvent;
}

function stepEvent(at: string, step: string, edge: 'started' | 'ended', over: Partial<StoredEvent> = {}): StoredEvent {
  return { v: 1, at, kind: 'step', step, edge, ...over } as StoredEvent;
}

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

suite('allBeadNodes: the single source commandCandidates filters from, independent of which tree shows a state (bw-xuxj)', () => {
  test('lists every open bead, each labelled by the shared STATE_PRESENTATION word, and nothing left out', () => {
    const m = model();
    const nodes = allBeadNodes(m);
    assert.deepStrictEqual([...nodes.map((n) => n.id)].sort(), m.items.map((i) => i.id).sort());
    const expected: Record<string, string> = {
      'bw-run': 'In session',
      'bw-lost': 'Session lost',
      'bw-input': 'Waiting on you · Question',
      'bw-fail': 'Waiting on you · Checks failed',
      'bw-merge': 'Ready to merge',
      'bw-yours': 'Yours',
      'bw-out': 'In progress outside the dispatcher',
    };
    const byId = new Map(nodes.map((n) => [n.id, n]));
    for (const [id, label] of Object.entries(expected)) {
      assert.match(byId.get(id)!.description, new RegExp(`^${label}`), id);
    }
  });

  test('is ordered by state (the shared STATES order), then priority, then id', () => {
    const m = model();
    const nodes = allBeadNodes(m);
    const stateOf = new Map(m.items.map((i) => [i.id, i.state]));
    for (let i = 1; i < nodes.length; i++) {
      assert.ok(STATES.indexOf(stateOf.get(nodes[i - 1].id)!) <= STATES.indexOf(stateOf.get(nodes[i].id)!), `${nodes[i - 1].id} before ${nodes[i].id}`);
    }
  });

  test('every state has an icon in the shared presentation table, and a stale bead says so', () => {
    for (const s of STATES) {
      assert.ok(STATE_PRESENTATION[s].icon, s);
    }
    const stale = allBeadNodes(model()).find((n) => n.id === 'bw-fail')!;
    assert.match(stale.description, /stale/);
  });

  test('the context value names the state, so a menu can offer only the actions that apply', () => {
    const byId = new Map(allBeadNodes(model()).map((n) => [n.id, n.contextValue]));
    assert.strictEqual(byId.get('bw-run'), 'session.in-session');
    assert.strictEqual(byId.get('bw-lost'), 'session.session-lost');
    assert.strictEqual(byId.get('bw-out'), 'session.outside');
  });

  test('AC3: the non-colour session badge -- live for in-session, ended for session-lost, unknown is reserved for runner-offline, none for a bead with no session at all', () => {
    const byId = new Map(allBeadNodes(model()).map((n) => [n.id, n.description]));
    assert.match(byId.get('bw-run')!, /· live$/);
    assert.match(byId.get('bw-lost')!, /· ended$/);
    assert.match(byId.get('bw-draft')!, /· no session$/);
  });

  test('bw-mzcx: a row Connect is offered on gains a .shown suffix while its session is shown; every other row keeps its value', () => {
    const issues = syntheticIssues();
    const plainValues = new Map(allBeadNodes(model()).map((n) => [n.id, n.contextValue]));
    const shown = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW, sessionShown: new Set(issues.map((i) => i.id)) }, PREFS);
    const nodes = allBeadNodes(shown);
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
    const node = allBeadNodes(m).find((n) => n.id === 'bw-chat')!;
    assert.strictEqual(node.contextValue, 'session.yours-manual');
    assert.strictEqual(node.description, 'Yours · in chat chat-ses · ended');
  });

  test('a manual claim with a live session is in chat, not ended, and carries no redundant session badge', () => {
    const issues = [
      bead('bw-chat', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'chat-session-abc' } }),
    ];
    const m = deriveDispatch({ issues, liveSessions: new Set(['bw-chat']), now: NOW }, PREFS);
    const node = allBeadNodes(m).find((n) => n.id === 'bw-chat')!;
    assert.strictEqual(node.description, 'Yours · in chat chat-ses');
  });

  test('a taken-over yours bead keeps the plain session.yours context value', () => {
    assert.strictEqual(allBeadNodes(model()).find((n) => n.id === 'bw-yours')!.contextValue, 'session.yours');
  });
});

// bw-ajwn.6, docs/design/progress.md: the current timeline entry replaces the plain state word in a row's description.
suite('dispatchTreeModel: current phase (bw-ajwn.6)', () => {
  test('a reported phase replaces the "In session" word, same text cardLook shows, with the session badge still after it', () => {
    const events = new Map([['bw-run', [phaseEvent('2026-10-09T23:56:00.000Z', 'green', { ac: 3, behavior: 2 })]]]);
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, events }, PREFS);
    assert.strictEqual(allBeadNodes(m).find((n) => n.id === 'bw-run')!.description, 'Green 3.2 · 4m · live');
    assert.strictEqual(epicBeadNodes(m, 'bw-e1').find((n) => n.id === 'bw-run')!.description, 'Green 3.2 · 4m · live');
  });

  test('no events: the row description is exactly what it was before this bead', () => {
    const m = model();
    assert.strictEqual(allBeadNodes(m).find((n) => n.id === 'bw-run')!.description, 'In session · live');
    assert.strictEqual(epicBeadNodes(m, 'bw-e1').find((n) => n.id === 'bw-run')!.description, 'In session · live');
  });

  test('the Active Beads pane (bw-nzzt.2) shows the same current-phase text too, with its own session pill after it', () => {
    const events = new Map([['bw-run', [phaseEvent('2026-10-09T23:56:00.000Z', 'green', { ac: 3, behavior: 2 })]]]);
    const m = deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, events }, PREFS);
    const working = activeBeadsNodes(m).find((g) => g.activeNode === 'working')!;
    assert.strictEqual(working.children.find((c) => c.id === 'bw-run')!.description, 'Green 3.2 · 4m · session live');
  });
});

// bw-ajwn.7: the Active Beads pane's Queued and Merging groups -- the "Queue tree" of docs/design/dispatch-views.md --
// show each row's current step from child 3's step events, or the plain wait so far when it has none.
suite('dispatchTreeModel: the Queue tree\'s "queue step" (bw-ajwn.7, docs/design/progress.md)', () => {
  const queueRow = (m: ReturnType<typeof deriveDispatch>, node: 'queued' | 'merging', id: string) =>
    activeBeadsNodes(m).find((g) => g.activeNode === node)!.children.find((c) => c.id === id)!;

  test('a queued bead with no step events shows today\'s wording: "Queued", with how long it has waited', () => {
    const issues = [...syntheticIssues(), bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'], metadata: { dispatch_sling: new Date(NOW - 3 * 60_000).toISOString() } })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.strictEqual(queueRow(m, 'queued', 'bw-q').description, 'Queued · 3m');
  });

  test('a queued bead with no sling record yet (just enqueued) stays the bare word', () => {
    const issues = [...syntheticIssues(), bead('bw-q2', { status: 'in_progress', labels: ['dispatch-queued'] })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.strictEqual(queueRow(m, 'queued', 'bw-q2').description, 'Queued');
  });

  test('a merging bead with a plain observed step shows it and the elapsed time: "Merging: re-verify · 1m"', () => {
    const issues = [...syntheticIssues(), bead('bw-mg', { status: 'in_progress', labels: ['dispatch-merging'] })];
    const events = new Map([['bw-mg', [stepEvent(new Date(NOW - 60_000).toISOString(), 're-verify', 'started')]]]);
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW, events }, PREFS);
    assert.strictEqual(queueRow(m, 'merging', 'bw-mg').description, 'Merging: re-verify · 1m');
  });

  test('a merging bead retrying a push race names the attempt and cap, seconds-precise: "Merging: push (retry 2/3) · 20s"', () => {
    const issues = [...syntheticIssues(), bead('bw-mg2', { status: 'in_progress', labels: ['dispatch-merging'] })];
    const events = new Map([
      [
        'bw-mg2',
        [
          stepEvent(new Date(NOW - 25_000).toISOString(), 'push', 'started'),
          stepEvent(new Date(NOW - 20_000).toISOString(), 'push', 'ended', { outcome: 'failed', detail: 'attempt 1 of 3' }),
          stepEvent(new Date(NOW - 20_000).toISOString(), 'push', 'started'),
        ],
      ],
    ]);
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW, events }, PREFS);
    assert.strictEqual(queueRow(m, 'merging', 'bw-mg2').description, 'Merging: push (retry 2/3) · 20s');
  });

  test('a merging bead with no step events shows today\'s wording: the bare "Merging" word', () => {
    const issues = [...syntheticIssues(), bead('bw-mg3', { status: 'in_progress', labels: ['dispatch-merging'] })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.strictEqual(queueRow(m, 'merging', 'bw-mg3').description, 'Merging');
  });
});

suite('activeBeadsNodes: the Active Beads pane\'s lifecycle rows (bw-nzzt.2, wiring bw-nzzt.1\'s activeBeadsGroupsOf)', () => {
  test('groups Working and Ready to merge, a Needs you placeholder with no children of its own (the first-move sub-grouping is needsYouModel.ts\'s job), skipping every empty node and every ready/gated/draft/deferred/no-active-blocker bead', () => {
    const groups = activeBeadsNodes(model());
    const byNode = new Map(groups.map((g) => [g.activeNode, g.children.map((c) => c.id)]));
    assert.deepStrictEqual(byNode.get('working'), ['bw-out', 'bw-run']);
    assert.deepStrictEqual(byNode.get('readyToMerge'), ['bw-merge']);
    assert.deepStrictEqual(byNode.get('needsYou'), []);
    assert.ok(!byNode.has('blocked'), 'no waiting bead has an active blocker in the fixture');
    assert.ok(!byNode.has('queued') && !byNode.has('verifying') && !byNode.has('merging'));
    const shown = new Set(groups.flatMap((g) => g.children.map((c) => c.id)));
    for (const readyId of model().queue) {
      assert.ok(!shown.has(readyId), `${readyId} is Ready: no Active Beads node at all`);
    }
  });

  test('queued, retrying, verifying, merging and submitted each get a node', () => {
    const held = (id: string, label: string) => bead(id, { status: 'in_progress', labels: [label] });
    const issues = [...syntheticIssues(), held('bw-q', 'dispatch-queued'), held('bw-rt', 'dispatch-retrying'), held('bw-vf', 'dispatch-verifying'), held('bw-mg', 'dispatch-merging'), held('bw-sub', 'dispatch-submitted')];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const byNode = new Map(activeBeadsNodes(m).map((g) => [g.activeNode, g.children.map((c) => c.id)]));
    assert.deepStrictEqual(byNode.get('queued'), ['bw-q']);
    assert.ok(byNode.get('working')!.includes('bw-rt'));
    assert.deepStrictEqual([...(byNode.get('verifying') ?? [])].sort(), ['bw-sub', 'bw-vf']);
    assert.deepStrictEqual(byNode.get('merging'), ['bw-mg']);
  });

  test('a lifecycle group label carries its count, and a Blocked row names the active blocker it is waiting on', () => {
    const issues = [...syntheticIssues(), bead('bw-blocker', { status: 'in_progress', labels: ['dispatch-running'] }), bead('bw-blocked', { dependencies: blocks('bw-blocker') })];
    const m = deriveDispatch({ issues, liveSessions: new Set(['bw-blocker']), now: NOW }, PREFS);
    const groups = activeBeadsNodes(m);
    const working = groups.find((g) => g.activeNode === 'working')!;
    assert.strictEqual(working.label, `Working (${working.children.length})`);
    const blocked = groups.find((g) => g.activeNode === 'blocked')!;
    const row = blocked.children.find((c) => c.id === 'bw-blocked')!;
    assert.match(row.description, /blocked by bw-blocker/);
  });

  test('AC5: the session pill, not the generic badge, names the session; no word at all for a state with none', () => {
    const groups = activeBeadsNodes(model());
    const working = groups.find((g) => g.activeNode === 'working')!;
    assert.match(working.children.find((c) => c.id === 'bw-run')!.description, /session live$/);
    assert.doesNotMatch(working.children.find((c) => c.id === 'bw-out')!.description, /session/);
  });

  test('an empty model gives no groups', () => {
    const empty = deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS);
    assert.deepStrictEqual(activeBeadsNodes(empty), []);
  });
});

suite('activeBeadsBadge (AC3): Needs you count plus Ready to merge count', () => {
  test('counts the two buckets of the fixture model, not pending asks (a live signal outside the pure model)', () => {
    assert.strictEqual(activeBeadsBadge(model()), 5);
  });

  test('zero when neither bucket has a bead', () => {
    const empty = deriveDispatch({ issues: [], liveSessions: new Set(), now: NOW }, PREFS);
    assert.strictEqual(activeBeadsBadge(empty), 0);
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

  test('show offers the queue, then every other open work item, each once, in state order', () => {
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

  test('a plain node already leads with the id, so its item is unchanged', () => {
    const m = model();
    const node = allBeadNodes(m)[0];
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

  test('AC4: a state the Epics tree never had a row for before (bw-xuxj) still gets the shared word and icon, never the raw state id', () => {
    const issues = [...syntheticIssues(), bead('bw-vf', { status: 'in_progress', labels: ['dispatch-verifying'], parent: 'bw-e1' })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const node = epicBeadNodes(m, 'bw-e1').find((n) => n.id === 'bw-vf')!;
    assert.match(node.description, /^Verifying/);
    assert.notStrictEqual(node.description, 'verifying');
    assert.strictEqual(node.icon, 'beaker');
  });

  test('an unknown epic has no beads', () => {
    assert.deepStrictEqual(epicBeadNodes(model(), 'bw-nope'), []);
  });
});

suite('noEpicBeadNodes (bw-nzzt.3 AC2): every open non-epic bead with no parent epic, exactly once', () => {
  test('lists exactly the open beads with no epicId, each appearing once, the eligible ones first in queue order', () => {
    const m = model();
    const nodes = noEpicBeadNodes(m);
    const ids = nodes.map((n) => n.id);
    assert.strictEqual(new Set(ids).size, ids.length, 'no duplicates');
    const standalone = m.items.filter((i) => i.epicId === undefined);
    assert.deepStrictEqual([...ids].sort(), standalone.map((i) => i.id).sort());
    assert.ok(ids.length > 0, 'the fixture has at least one standalone bead');
    const ready = m.queue.filter((id) => ids.includes(id));
    assert.deepStrictEqual(ids.slice(0, ready.length), ready);
  });

  test('a bead under "No epic" is a bead node like any other (label, state, contextValue)', () => {
    const m = model();
    const node = noEpicBeadNodes(m).find((n) => n.id === 'bw-def')!;
    assert.ok(node, 'bw-def (deferred, no parent) is in the fixture');
    assert.strictEqual(node.label, 'bw-def ' + m.items.find((i) => i.id === 'bw-def')!.title);
    assert.strictEqual(node.contextValue, 'bead.deferred');
  });

  test('every epic\'s own beads are excluded', () => {
    const m = model();
    const ids = noEpicBeadNodes(m).map((n) => n.id);
    for (const epic of m.epics) {
      for (const i of m.items.filter((x) => x.epicId === epic.id)) {
        assert.ok(!ids.includes(i.id), `${i.id} belongs to ${epic.id}, must not appear under No epic`);
      }
    }
  });

  test('no standalone beads gives no nodes', () => {
    const issues = syntheticIssues().filter((i) => !['bw-def', 'bw-n1', 'bw-c1', 'bw-c2'].includes(i.id));
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.deepStrictEqual(noEpicBeadNodes(m), []);
  });
});

suite('All Issues filters (bw-nzzt.4 AC1): matchesIssueFilter over status, type and text', () => {
  const ALL: IssueFilter = { statuses: [...ISSUE_STATUSES], types: [], text: '' };
  const login: FilterableIssue = { id: 'bw-abcd', title: 'Fix the Login page', issueType: 'bug', status: 'open' };

  test('status: a bead passes only when its status is in the set', () => {
    assert.ok(matchesIssueFilter({ ...ALL, statuses: ['open'] }, login));
    assert.ok(!matchesIssueFilter({ ...ALL, statuses: ['closed', 'deferred'] }, login));
    assert.ok(!matchesIssueFilter({ ...ALL, statuses: [] }, login), 'an empty status set shows no bead');
  });

  test('type: a bead passes only when its type is in the set; an empty set is every type', () => {
    assert.ok(matchesIssueFilter({ ...ALL, types: ['bug', 'task'] }, login));
    assert.ok(!matchesIssueFilter({ ...ALL, types: ['feature'] }, login));
    assert.ok(matchesIssueFilter({ ...ALL, types: [] }, login));
  });

  test('text: case-insensitive, trimmed, on id or title; empty matches anything', () => {
    assert.ok(matchesIssueFilter({ ...ALL, text: 'login' }, login), 'title, lower case');
    assert.ok(matchesIssueFilter({ ...ALL, text: '  LOGIN ' }, login), 'title, upper case, padded');
    assert.ok(matchesIssueFilter({ ...ALL, text: 'BW-AB' }, login), 'id');
    assert.ok(!matchesIssueFilter({ ...ALL, text: 'logout' }, login));
    assert.ok(matchesIssueFilter({ ...ALL, text: '   ' }, login));
  });

  test('combinations: every filter must pass', () => {
    assert.ok(matchesIssueFilter({ statuses: ['open'], types: ['bug'], text: 'login' }, login), 'all three pass');
    assert.ok(!matchesIssueFilter({ statuses: ['closed'], types: ['bug'], text: 'login' }, login), 'status fails');
    assert.ok(!matchesIssueFilter({ statuses: ['open'], types: ['task'], text: 'login' }, login), 'type fails');
    assert.ok(!matchesIssueFilter({ statuses: ['open'], types: ['bug'], text: 'zzz' }, login), 'text fails');
    assert.ok(!matchesIssueFilter({ statuses: ['open'], types: ['task'], text: 'zzz' }, login), 'type and text fail');
    assert.ok(!matchesIssueFilter({ statuses: ['deferred'], types: ['task'], text: '' }, login), 'status and type fail');
  });

  test('an epic (no status) matches on type and text alone', () => {
    const epic: FilterableIssue = { id: 'bw-e1', title: 'Alpha', issueType: 'epic' };
    assert.ok(matchesIssueFilter({ ...ALL, statuses: [] }, epic));
    assert.ok(!matchesIssueFilter({ ...ALL, types: ['bug'] }, epic));
  });

  test('statusOfState: held states read as in progress, waiting as blocked, cleanup pending as closed', () => {
    assert.strictEqual(statusOfState('ready'), 'open');
    assert.strictEqual(statusOfState('gated'), 'open');
    assert.strictEqual(statusOfState('draft'), 'open');
    assert.strictEqual(statusOfState('waiting'), 'blocked');
    assert.strictEqual(statusOfState('deferred'), 'deferred');
    assert.strictEqual(statusOfState('in-session'), 'in_progress');
    assert.strictEqual(statusOfState('awaiting-merge'), 'in_progress');
    assert.strictEqual(statusOfState('cleanup-pending'), 'closed');
  });

  test('the tree builders apply it: a type filter narrows an epic\'s beads, the No epic node and the bands', () => {
    const m = model();
    const spikes: IssueFilter = { ...DEFAULT_ISSUE_FILTER, types: ['spike'] };
    assert.deepStrictEqual(epicBeadNodes(m, 'bw-e2', undefined, spikes).map((n) => n.id), ['bw-spk']);
    assert.deepStrictEqual(noEpicBeadNodes(m, undefined, spikes), []);
    assert.deepStrictEqual(epicBands(m, spikes).flatMap((b) => b.epics.map((e) => e.id)), ['bw-e2'], 'bw-e1 has no spike, so it goes');
    assert.deepStrictEqual(epicBands(m, { ...DEFAULT_ISSUE_FILTER, text: 'alpha' }).flatMap((b) => b.epics.map((e) => e.id)), ['bw-e1'], 'an epic matching the text itself stays');
  });
});

suite('All Issues filters (bw-nzzt.4 AC2): closed beads hidden by default, shown under their epic or No epic', () => {
  const withClosed: IssueFilter = { ...DEFAULT_ISSUE_FILTER, statuses: [...ISSUE_STATUSES] };

  test('by default, a closed bead appears nowhere', () => {
    const m = model();
    assert.ok(m.closedItems.some((c) => c.id === 'bw-done'), 'the fixture has bw-done, closed, under bw-e1');
    assert.ok(!epicBeadNodes(m, 'bw-e1').some((n) => n.id === 'bw-done'));
    assert.ok(!noEpicBeadNodes(m).some((n) => n.id === 'bw-done'));
    assert.ok(!DEFAULT_ISSUE_FILTER.statuses.includes('closed'));
  });

  test('with closed selected, a closed bead appears under its open epic, after the open ones, as a closed row', () => {
    const m = model();
    const nodes = epicBeadNodes(m, 'bw-e1', undefined, withClosed);
    const done = nodes.find((n) => n.id === 'bw-done')!;
    assert.ok(done, 'bw-done is listed under bw-e1');
    assert.strictEqual(nodes[nodes.length - 1].id, 'bw-done');
    assert.strictEqual(done.description, 'Closed');
    assert.strictEqual(done.contextValue, 'bead.closed');
    assert.ok(!noEpicBeadNodes(m, undefined, withClosed).some((n) => n.id === 'bw-done'));
  });

  test('a closed bead with no epic, or whose epic is closed too, appears under No epic', () => {
    const issues = [
      ...syntheticIssues(),
      bead('bw-cs', { status: 'closed', title: 'standalone, closed' }),
      bead('bw-ce', { issueType: 'epic', status: 'closed' }),
      bead('bw-cc', { status: 'closed', parent: 'bw-ce' }),
    ];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    const ids = noEpicBeadNodes(m, undefined, withClosed).map((n) => n.id);
    assert.ok(ids.includes('bw-cs') && ids.includes('bw-cc'), ids.join(','));
    assert.ok(!noEpicBeadNodes(m).some((n) => n.id === 'bw-cs' || n.id === 'bw-cc'), 'hidden by default');
  });

  test('closed only: open beads go, closed ones stay', () => {
    const m = model();
    assert.deepStrictEqual(epicBeadNodes(m, 'bw-e1', undefined, { ...DEFAULT_ISSUE_FILTER, statuses: ['closed'] }).map((n) => n.id), ['bw-done']);
  });

  test('a cleanup-pending bead (closed, still in model.items) is listed once, not twice', () => {
    const issues = [...syntheticIssues(), bead('bw-cln', { status: 'closed', labels: ['dispatch-cleanup-pending'], parent: 'bw-e1' })];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.ok(m.items.some((i) => i.id === 'bw-cln' && i.state === 'cleanup-pending'), 'the fixture bead is cleanup-pending');
    assert.ok(!epicBeadNodes(m, 'bw-e1').some((n) => n.id === 'bw-cln'), 'closed, so hidden by default');
    assert.strictEqual(epicBeadNodes(m, 'bw-e1', undefined, withClosed).filter((n) => n.id === 'bw-cln').length, 1);
  });
});

suite('All Issues filters (bw-nzzt.4 AC3): the view description builder', () => {
  test('no active filter, no description', () => {
    assert.strictEqual(issueFilterDescription(DEFAULT_ISSUE_FILTER), undefined);
    assert.ok(!isIssueFilterActive(DEFAULT_ISSUE_FILTER));
    assert.ok(!isIssueFilterActive({ ...DEFAULT_ISSUE_FILTER, statuses: [...DEFAULT_ISSUE_FILTER.statuses].reverse(), text: '  ' }), 'order and blank text do not count');
  });

  test('each active filter is named, in status, type, text order', () => {
    assert.strictEqual(issueFilterDescription({ ...DEFAULT_ISSUE_FILTER, statuses: ['closed', 'open'] }), 'Status: Open, Closed');
    assert.strictEqual(issueFilterDescription({ ...DEFAULT_ISSUE_FILTER, types: ['bug', 'task'] }), 'Type: bug, task');
    assert.strictEqual(issueFilterDescription({ ...DEFAULT_ISSUE_FILTER, text: ' login ' }), '"login"');
    assert.strictEqual(issueFilterDescription({ statuses: [...ISSUE_STATUSES], types: ['bug'], text: 'login' }), 'Status: Open, In progress, Blocked, Deferred, Closed · Type: bug · "login"');
    assert.strictEqual(issueFilterDescription({ ...DEFAULT_ISSUE_FILTER, statuses: [] }), 'Status: none');
  });

  test('parseIssueFilter: a stored filter reads back; anything malformed falls back to the default', () => {
    const f: IssueFilter = { statuses: ['closed'], types: ['bug'], text: 'x' };
    assert.deepStrictEqual(parseIssueFilter(JSON.parse(JSON.stringify(f))), f);
    assert.deepStrictEqual(parseIssueFilter(undefined), DEFAULT_ISSUE_FILTER);
    assert.deepStrictEqual(parseIssueFilter({ statuses: ['open', 'bogus', 3], types: 'bug', text: 7 }), { statuses: ['open'], types: [], text: '' });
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

suite('SESSION_PILL_LABEL (AC5): the Active Beads pane\'s session pill', () => {
  test('a session word only when one is present; none for "none"', () => {
    const EXPECTED: Record<SessionPresence, string | undefined> = {
      live: 'session live',
      ended: 'session ended',
      unknown: 'session unknown',
      none: undefined,
    };
    assert.deepStrictEqual(SESSION_PILL_LABEL, EXPECTED);
  });
});

suite('dependencyNodes (bw-eazq.4): the Waiting on / Unblocks child nodes for one bead', () => {
  test('AC1: counts and children equal the open blockers / open dependents taken straight from the snapshot\'s dependency edges', () => {
    const issues = syntheticIssues();
    const openIds = new Set(issues.filter((i) => i.status !== 'closed').map((i) => i.id));
    const m = model();

    // bw-xblk's own `blocks` edges (independent of `unmet`): one open blocker, bw-r2.
    const openBlockers = issues.find((i) => i.id === 'bw-xblk')!.dependencies.filter((d) => d.type === 'blocks' && openIds.has(d.dependsOnId)).map((d) => d.dependsOnId);
    const waitingOn = dependencyNodes(m, 'bw-xblk').find((n) => n.label.startsWith('Waiting on'))!;
    assert.strictEqual(waitingOn.label, `Waiting on (${openBlockers.length})`);
    assert.deepStrictEqual(waitingOn.children.map((c) => c.id), openBlockers);
    const blockerRow = waitingOn.children[0];
    assert.strictEqual(blockerRow.id, 'bw-r2');
    assert.strictEqual(blockerRow.label, `bw-r2 ${m.items.find((i) => i.id === 'bw-r2')!.title}`);
    assert.match(blockerRow.description, /^[A-Z]/, 'leads with a capitalised state word');

    // Every open bead whose own `blocks` edges name bw-r2, taken independently of `opens`/`advances`.
    const openDependents = issues.filter((i) => openIds.has(i.id) && i.dependencies.some((d) => d.type === 'blocks' && d.dependsOnId === 'bw-r2')).map((i) => i.id);
    const unblocks = dependencyNodes(m, 'bw-r2').find((n) => n.label.startsWith('Unblocks'))!;
    assert.strictEqual(unblocks.label, `Unblocks (${openDependents.length})`);
    assert.deepStrictEqual(unblocks.children.map((c) => c.id), openDependents);
  });

  test('AC2: a bead with no open blockers has no Waiting on node, and one with no open dependents has no Unblocks node', () => {
    const m = model();

    const r2 = dependencyNodes(m, 'bw-r2');
    assert.ok(!r2.some((n) => n.label.startsWith('Waiting on')), 'bw-r2 has no open blocker of its own');
    assert.ok(r2.some((n) => n.label.startsWith('Unblocks')), 'bw-r2 unblocks bw-xblk');

    const xblk = dependencyNodes(m, 'bw-xblk');
    assert.ok(xblk.some((n) => n.label.startsWith('Waiting on')), 'bw-xblk waits on bw-r2');
    assert.ok(!xblk.some((n) => n.label.startsWith('Unblocks')), 'nothing in the fixture waits on bw-xblk');

    assert.deepStrictEqual(dependencyNodes(m, 'bw-n1'), [], 'bw-n1 has neither blockers nor dependents: no nodes at all');
  });

  test('an unknown bead id gives no nodes', () => {
    assert.deepStrictEqual(dependencyNodes(model(), 'bw-nope'), []);
  });

  test('a bead row carries its own waitingOnCount/unblocksCount, so a tree can mark it collapsible without calling dependencyNodes', () => {
    const m = model();
    const byEpic1 = epicBeadNodes(m, 'bw-e1').find((n) => n.id === 'bw-r2')!;
    assert.strictEqual(byEpic1.waitingOnCount, 0);
    assert.strictEqual(byEpic1.unblocksCount, 1);
    const byEpic2 = epicBeadNodes(m, 'bw-e2').find((n) => n.id === 'bw-xblk')!;
    assert.strictEqual(byEpic2.waitingOnCount, 1);
    assert.strictEqual(byEpic2.unblocksCount, 0);
  });

  test('the Active Beads pane\'s own row carries the same counts', () => {
    const issues = [...syntheticIssues(), bead('bw-blocker', { status: 'in_progress', labels: ['dispatch-running'] }), bead('bw-blocked', { dependencies: blocks('bw-blocker') })];
    const m = deriveDispatch({ issues, liveSessions: new Set(['bw-blocker']), now: NOW }, PREFS);
    const blocked = activeBeadsNodes(m).find((g) => g.activeNode === 'blocked')!.children.find((c) => c.id === 'bw-blocked')!;
    assert.strictEqual(blocked.waitingOnCount, 1);
  });
});

suite('pending actions (bw-tjvp AC2): a stubbed registry decorates a row in its last observed group', () => {
  const stub = (entries: Record<string, PendingActionEntry> = {}, failures: Record<string, string> = {}): PendingView => ({
    get: (id) => entries[id],
    failureFor: (id) => failures[id],
  });

  test('allBeadNodes: a pending mark replaces the state word with the action word (plus phase, once known), never colour alone', () => {
    const m = model();
    const pending = stub({ 'bw-merge': { action: 'merge', startedAt: 0 } });
    const node = allBeadNodes(m, pending).find((n) => n.id === 'bw-merge')!;
    assert.match(node.description, /^Merging…/);
    assert.strictEqual(node.icon, 'sync');

    const withPhase = stub({ 'bw-merge': { action: 'merge', startedAt: 0, phase: 'squashing' } });
    const phased = allBeadNodes(m, withPhase).find((n) => n.id === 'bw-merge')!;
    assert.strictEqual(phased.description.startsWith('Merging… squashing'), true);
  });

  test('allBeadNodes: no entry and no failure leaves the row exactly as without a registry', () => {
    const m = model();
    assert.deepStrictEqual(allBeadNodes(m, stub()), allBeadNodes(m));
  });

  test('activeBeadsNodes: a Ready-to-merge row reads "Merging…" the instant it is marked pending, still in its own (unchanged) lifecycle group', () => {
    const m = model();
    const pending = stub({ 'bw-merge': { action: 'merge', startedAt: 0 } });
    const before = activeBeadsNodes(m).find((g) => g.activeNode === 'readyToMerge')!;
    const after = activeBeadsNodes(m, pending).find((g) => g.activeNode === 'readyToMerge')!;
    assert.deepStrictEqual(after.children.map((c) => c.id), before.children.map((c) => c.id), 'same group, same membership');
    assert.match(after.children.find((c) => c.id === 'bw-merge')!.description, /^Merging…/);
  });

  test('epicBeadNodes/noEpicBeadNodes: the pending word reaches the All Issues tree\'s rows too', () => {
    const m = model();
    const pending = stub({ 'bw-merge': { action: 'merge', startedAt: 0 } });
    const node = epicBeadNodes(m, 'bw-e1', pending).find((n) => n.id === 'bw-merge')!;
    assert.match(node.description, /^Merging…/);
  });

  test('AC6: a recorded failure appends the reason inline with a warning icon, alongside the (existing) toast', () => {
    const m = model();
    const pending = stub({}, { 'bw-merge': 'bw-merge changed before it could be merged' });
    const node = allBeadNodes(m, pending).find((n) => n.id === 'bw-merge')!;
    assert.match(node.description, /^Ready to merge · bw-merge changed before it could be merged/);
    assert.strictEqual(node.icon, 'warning');
  });
});

// bw-vkgh.4: the Active Beads pane's own "Landed (4h)" node, parity with the landed model (bw-vkgh.1).
suite('landedNode', () => {
  const HOUR = 60 * 60 * 1000;
  const MIN = 60 * 1000;

  test('landedNode lists exactly the landed model\'s beads, in close-time order, newest first', () => {
    const issues = [
      ...syntheticIssues(),
      bead('bw-older', { status: 'closed', closedAt: new Date(NOW - 2 * HOUR).toISOString() }),
      bead('bw-newer', { status: 'closed', closedAt: new Date(NOW - 30 * MIN).toISOString() }),
    ];
    const m = deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW }, PREFS);
    assert.deepStrictEqual(m.landed.map((l) => l.id), ['bw-newer', 'bw-older']);
    const node = landedNode(m)!;
    assert.strictEqual(node.label, 'Landed (4h)');
    assert.deepStrictEqual(node.children.map((c) => c.id), m.landed.map((l) => l.id));
    assert.strictEqual(node.children[0].description, 'Closed 30m · unblocked 0');
  });

  test('a landed bead\'s row names how many beads it unblocked', () => {
    const issues = [bead('bw-blocker', { status: 'closed', closedAt: new Date(NOW - 10 * MIN).toISOString() }), bead('bw-freed', { dependencies: blocks('bw-blocker') })];
    const m = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);
    const node = landedNode(m)!;
    assert.strictEqual(node.children.find((c) => c.id === 'bw-blocker')!.description, 'Closed 10m · unblocked 1');
  });

  test('the node is omitted when the landed model is empty', () => {
    assert.strictEqual(landedNode(model()), undefined);
  });
});
