import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CapacityReading } from '../../../dispatch/capacity';
import { CapacityReserve, DEFAULT_CAPACITY_RESERVE, capacityOutlook } from '../../../dispatch/capacityOutlook';
import {
  FrictionClass,
  GuardFrictionAlert,
  GuardFrictionDeps,
  GuardFrictionRun,
  fileBeads,
  frictionAlert,
  isDue,
  parseFrictionText,
  readLastRun,
  runIfDue,
  runNow,
} from '../../../metrics/guardFriction';
import { activeNodeOf, DispatchPrefs, NeedsYouEntry, NeedsYouKind, deriveDispatch } from '../../../dispatch/model/dispatch';
import {
  activeBeadsNeedsYouRows,
  capacityWarning,
  FIRST_MOVE_LABEL,
  GroupNode,
  GUARD_FRICTION_ROW_ID,
  NEEDS_YOU_FIRST_MOVE,
  NEEDS_YOU_KINDS,
  NeedsYouChild,
  newNeedsYou,
  activeBeadsNeedsYouCount,
  needsYouNodes,
  notificationActions,
  notificationText,
  parseNotifyOn,
  PRESENTATION,
  SHOW_SESSION_ACTION,
  capacityUnusedNote,
  statusBarState,
} from '../../../views/needsYouModel';
import { activeBeadsBadgeTooltip } from '../../../views/dispatchStatus';
import { bead, LIVE_SESSIONS, NOW, syntheticIssues } from '../dispatch/model/fixture';
import { PendingAsk } from '../../../dispatch/permissionBroker';
import { menuFactsOf, menuForFacts, treeMenuSuffix } from '../../../views/beadContext';
import { attributeSessions, IDLE_GRACE_MS } from '../../../dispatch/claudeSessions';
import { commandCandidates } from '../../../views/dispatchTreeModel';
import { verbsOf } from '../../../views/dispatchPanelModel';
import { RunawayAlert } from '../../../dispatch/stall';

const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: ['needs-design'], staleAfterDays: 5 };
const model = (over: Partial<DispatchPrefs> = {}) => deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW }, { ...PREFS, ...over });
const modelWithCapacity = (capacity: CapacityReading | undefined, prefsOver: Partial<DispatchPrefs> = {}) =>
  deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, capacity }, { ...PREFS, ...prefsOver });

/** A window whose reset is `remainingMs` away, out of a `durationMs` rolling window (bw-hjrn.2). */
const windowReading = (utilization: number, remainingMs: number): CapacityReading['window'] => ({ utilization, resetsAt: new Date(NOW + remainingMs).toISOString() });
const READING = (over: Partial<CapacityReading> = {}): CapacityReading => ({
  // Half of each period elapsed; both on pace for 80%, short of their reserves (bw-hjrn.9), so no low-fuel warning.
  window: windowReading(40, 2.5 * 60 * 60 * 1000),
  week: windowReading(40, 3.5 * 24 * 60 * 60 * 1000),
  observedAt: new Date(NOW).toISOString(),
  sessionId: 'probe-1',
  ...over,
});

// out/test/suite/views -> repo root
const manifest = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../package.json'), 'utf8'));

suite('needsYouNodes runaway entries (bw-jbnb.8)', () => {
  const withRunaway = (runaway: ReadonlyMap<string, RunawayAlert>, stalledIds?: ReadonlySet<string>) =>
    deriveDispatch({ issues: syntheticIssues(), liveSessions: LIVE_SESSIONS, now: NOW, runaway, ...(stalledIds ? { stalledIds } : {}) }, PREFS);
  const rowsOf = (m: ReturnType<typeof model>, kind: NeedsYouKind) =>
    needsYouNodes(m).flatMap((g) => (g.kind === 'group' && g.needsYouKind === kind ? g.children : []));

  test('over-spend: a running bead with a spend alert shows an over-spend entry with the amount; without one, none', () => {
    assert.deepStrictEqual(rowsOf(model(), 'over-spend'), []);
    const m = withRunaway(new Map([['bw-run', { kind: 'over-spend', usd: 23.4, limitUsd: 15 }]]));
    assert.deepStrictEqual(m.needsYou.filter((e) => e.id === 'bw-run'), [{ id: 'bw-run', kind: 'over-spend' }]);
    const [row] = rowsOf(m, 'over-spend');
    assert.match(row.description ?? '', /\$23\.40/);
    assert.match(row.tooltip ?? '', /\$23\.40.*\$15\.00/s);
    assert.strictEqual(row.contextValue, 'needsyou.over-spend');
  });

  test('no-commit: a no-commit alert is its own entry, distinct from stalled, and stalled outranks it', () => {
    const m = withRunaway(new Map([['bw-run', { kind: 'no-commit', minutes: 72, limitMinutes: 60 }]]));
    assert.deepStrictEqual(m.needsYou.filter((e) => e.id === 'bw-run'), [{ id: 'bw-run', kind: 'no-commit' }]);
    const [row] = rowsOf(m, 'no-commit');
    assert.match(row.description ?? '', /72m/);
    assert.notStrictEqual(PRESENTATION['no-commit'].label, PRESENTATION.stalled.label);
    const both = withRunaway(new Map([['bw-run', { kind: 'no-commit', minutes: 72, limitMinutes: 60 }]]), new Set(['bw-run']));
    assert.deepStrictEqual(both.needsYou.filter((e) => e.id === 'bw-run'), [{ id: 'bw-run', kind: 'stalled' }]);
  });

  test('over-spend and no-commit rows are under Check on it in Active Beads, and only a running bead carries one', () => {
    assert.strictEqual(NEEDS_YOU_FIRST_MOVE['over-spend'], 'checkOnIt');
    assert.strictEqual(NEEDS_YOU_FIRST_MOVE['no-commit'], 'checkOnIt');
    const m = withRunaway(new Map([['bw-run', { kind: 'over-spend', usd: 20, limitUsd: 15 }], ['bw-e1', { kind: 'over-spend', usd: 20, limitUsd: 15 }]]));
    assert.deepStrictEqual(m.needsYou.filter((e) => e.kind === 'over-spend').map((e) => e.id), ['bw-run']);
    assert.strictEqual(m.items.find((i) => i.id === 'bw-run')?.group, 'you');
  });

  test('over-spend and no-commit rows offer Stop and Dismiss (package.json menus)', () => {
    const menus: { command: string; when: string }[] = manifest.contributes.menus['view/item/context'];
    const alerts: Record<string, RunawayAlert> = { 'over-spend': { kind: 'over-spend', usd: 20, limitUsd: 15 }, 'no-commit': { kind: 'no-commit', minutes: 72, limitMinutes: 60 } };
    for (const [kind, alert] of Object.entries(alerts)) {
      const m = withRunaway(new Map([['bw-run', alert]]));
      const [row] = rowsOf(m, kind as NeedsYouKind);
      // bw-cmmw: the tree appends the bead's menu facts after the row kind, so Stop comes from `;state=in-session;`.
      const viewItem = `${row.contextValue}${treeMenuSuffix(menuFactsOf(m.items.find((i) => i.id === 'bw-run')))}`;
      for (const command of ['beadweaver.stopBead', 'beadweaver.dismissRunawayBead']) {
        const shown = menus.filter((e) => e.command === command && e.when.includes('beadweaver.activeBeads')).some((e) =>
          [...e.when.matchAll(/viewItem =~ \/(.+?)\/(?=[\s)]|$)/g)].every((r) => new RegExp(r[1]).test(viewItem)),
        );
        assert.ok(shown, `${command} on ${viewItem}`);
      }
    }
    assert.ok(manifest.contributes.commands.some((c: { command: string }) => c.command === 'beadweaver.dismissRunawayBead'));
    const props = manifest.contributes.configuration.properties ?? Object.assign({}, ...manifest.contributes.configuration.map((c: { properties: object }) => c.properties));
    assert.strictEqual(props['beadweaver.lite.spendAlertUsd'].default, 15);
    assert.strictEqual(props['beadweaver.lite.noCommitMinutes'].default, 60);
  });
});

suite('needsYouNodes', () => {
  test('the groups hold exactly the model needs-you list, each entry once, in the model order', () => {
    const m = model();
    const groups = needsYouNodes(m).filter((n) => n.kind === 'group');
    const flat = groups.flatMap((g) => g.children.map((c) => `${g.needsYouKind}:${c.id}`));
    assert.deepStrictEqual(flat, m.needsYou.map((e) => `${e.kind}:${e.id}`));
    assert.ok(flat.length >= 5, 'the fixture exercises most kinds');
  });

  test('a group is labelled with its count, and an empty kind has no group', () => {
    const m = model();
    const groups = needsYouNodes(m).filter((n) => n.kind === 'group');
    for (const g of groups) {
      assert.match(g.label, new RegExp(`\\(${g.children.length}\\)$`));
    }
    const kinds = new Set(m.needsYou.map((e) => e.kind));
    assert.deepStrictEqual(groups.map((g) => g.needsYouKind), [...new Set(m.needsYou.map((e) => e.kind))]);
    assert.strictEqual(groups.length, kinds.size);
  });

  test('bw-eptd.7: a shown session leaves every row\'s context value as it was (the .shown suffix only ever grayed out Connect)', () => {
    const issues = syntheticIssues();
    const values = (m: ReturnType<typeof model>) =>
      needsYouNodes(m).flatMap((g) => (g.kind === 'group' ? g.children.map((c) => [g.needsYouKind, c.id, c.contextValue] as const) : []));
    const shown = values(deriveDispatch({ issues, liveSessions: LIVE_SESSIONS, now: NOW, sessionShown: new Set(issues.map((i) => i.id)) }, PREFS));
    assert.deepStrictEqual(shown, values(model()));
  });

  test('a needs-input child offers Answer; other kinds do not', () => {
    const groups = needsYouNodes(model()).filter((n) => n.kind === 'group');
    for (const g of groups) {
      for (const c of g.children) {
        assert.strictEqual(c.contextValue, g.needsYouKind === 'needs-input' ? 'needsyou.needs-input' : `needsyou.${g.needsYouKind}`);
      }
    }
  });

  test('a summary node counts the beads without acceptance criteria, and is absent when there are none', () => {
    const m = model();
    const summary = needsYouNodes(m).find((n) => n.kind === 'summary')!;
    assert.ok(summary);
    assert.match(summary.label, new RegExp(`^${m.ledger.noCriteria} bead`));
    const clean = deriveDispatch({ issues: [bead('bw-a')], liveSessions: new Set(), now: NOW }, PREFS);
    assert.strictEqual(needsYouNodes(clean).length, 0);
  });
});

suite('activeBeadsNeedsYouCount', () => {
  test('does not move with eligible work', () => {
    const m = model();
    assert.ok(m.queue.length > 0);
    const more = deriveDispatch(
      { issues: [...syntheticIssues(), bead('bw-extra1'), bead('bw-extra2')], liveSessions: LIVE_SESSIONS, now: NOW },
      PREFS,
    );
    assert.ok(more.queue.length > m.queue.length);
    assert.strictEqual(activeBeadsNeedsYouCount(more), activeBeadsNeedsYouCount(m));
  });
});

suite('statusBarState', () => {
  test('text is "$(bell) n need the user" with no Window/Week percentages: the meters live in the sidebar strip and the panel (bw-hjrn.16)', () => {
    const m = modelWithCapacity(READING());
    const s = statusBarState(m, 0, NOW);
    assert.strictEqual(s.text, `$(bell) ${activeBeadsNeedsYouCount(m)} need the user`);
    assert.doesNotMatch(s.text, /Window|Week|%/);
  });

  test('the tooltip carries no capacity either: no Window/Week figures, no going-unused or running-low words (bw-gtxu)', () => {
    for (const reading of [READING(), undefined, READING({ week: windowReading(80, 3.5 * 24 * 60 * 60 * 1000) })]) {
      const s = statusBarState(modelWithCapacity(reading), 0, NOW);
      assert.doesNotMatch(s.text + s.tooltip, /Window|Week|week|unused|running low|reserve|capacity/);
    }
  });
});

suite('capacityUnusedNote: going unused lives in the Active Beads tooltip (bw-gtxu)', () => {
  test('says so when the window is projected to go unused at this pace while ready work waits', () => {
    // 40% used at the window's halfway point projects to 80%: still short of (100 - threshold).
    const m = modelWithCapacity(READING());
    assert.ok(m.ledger.byState.ready > 0, 'the fixture exercises ready work');
    assert.match(capacityUnusedNote(m, NOW) ?? '', /projected to go unused.*\(estimated\)/);
  });

  test('the badge tooltip is the need count, then the note; the note alone when nothing needs the user', () => {
    assert.strictEqual(activeBeadsBadgeTooltip(2, 'Note.'), '2 need the user. Note.');
    assert.strictEqual(activeBeadsBadgeTooltip(1), '1 needs the user.');
    assert.strictEqual(activeBeadsBadgeTooltip(0, 'Note.'), 'Note.');
  });

  test('no note once the window is projected to fill; at 96% it is in the reserve, so low fuel is the alert instead (bw-hjrn.9)', () => {
    const full = READING({ window: windowReading(96, 2.5 * 60 * 60 * 1000) });
    assert.strictEqual(capacityUnusedNote(modelWithCapacity(full), NOW), undefined);
  });

  test('no note when nothing is ready, even if the window will go unused', () => {
    const idle = deriveDispatch({ issues: [bead('bw-a', { acceptanceCriteria: '' })], liveSessions: new Set(), now: NOW, capacity: READING() }, PREFS);
    assert.strictEqual(idle.ledger.byState.ready, 0);
    assert.strictEqual(capacityUnusedNote(idle, NOW), undefined);
  });

  test('no note with no capacity reading at all', () => {
    assert.strictEqual(capacityUnusedNote(modelWithCapacity(undefined), NOW), undefined);
  });
});

// bw-hjrn.9: the low-fuel light. Times are the viewer's local clock, so expectations are built the same way.
const HOUR = 60 * 60 * 1000;
const WIN_MS = 5 * HOUR;
const WEEK_MS = 7 * 24 * HOUR;
const hhmm = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};
const dayHhmm = (ms: number): string => `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(ms).getDay()]} ${hhmm(ms)}`;
const outlookOf = (over: Partial<CapacityReading>, reserve: CapacityReserve = DEFAULT_CAPACITY_RESERVE) => capacityOutlook(READING(over), reserve, NOW);

suite('capacityWarning: the low-fuel row, in words with times (bw-hjrn.9)', () => {
  test('will-run-out into the reserve but not to empty before reset: when it reaches the reserve, and when the period resets', () => {
    // 50% used at the window's halfway point: the 15% reserve (from 85%) is reached 1h45m from now; 100% only at reset.
    const w = capacityWarning(outlookOf({ window: windowReading(50, WIN_MS / 2) }));
    assert.strictEqual(w?.text, `Window reaches the user's 15% reserve ~${hhmm(NOW + 1.75 * HOUR)} at this pace; resets ${hhmm(NOW + WIN_MS / 2)}`);
  });

  test('will-run-out to empty: "runs out ~Wed 14:00 at this pace; resets Thu 09:00", the week with its weekday', () => {
    // 80% used at the week's halfway point: 100% is reached an eighth of a week (21h) from now.
    const w = capacityWarning(outlookOf({ week: windowReading(80, WEEK_MS / 2) }));
    assert.strictEqual(w?.text, `Week runs out ~${dayHhmm(NOW + 21 * HOUR)} at this pace; resets ${dayHhmm(NOW + WEEK_MS / 2)}`);
  });

  test('in-reserve: "Window: in the user\'s 15% reserve, resets 17:10"', () => {
    const w = capacityWarning(outlookOf({ window: windowReading(90, WIN_MS / 2) }));
    assert.strictEqual(w?.text, `Window: in the user's 15% reserve, resets ${hhmm(NOW + WIN_MS / 2)}`);
  });

  test('both periods at once: one row, window first, joined by " · "', () => {
    const w = capacityWarning(outlookOf({ window: windowReading(90, WIN_MS / 2), week: windowReading(92, WEEK_MS / 2) }));
    assert.strictEqual(w?.text, `Window: in the user's 15% reserve, resets ${hhmm(NOW + WIN_MS / 2)} · Week: in the user's 10% reserve, resets ${dayHhmm(NOW + WEEK_MS / 2)}`);
  });

  test('the reserve named is the setting in force, not the default', () => {
    const w = capacityWarning(outlookOf({ window: windowReading(82, WIN_MS / 2) }, { windowPercent: 20, weekPercent: 10 }));
    assert.match(w?.text ?? '', /^Window: in the user's 20% reserve, /);
  });

  test('no row when neither period is running low: ok, going unused, too early to project, or no reading', () => {
    assert.strictEqual(capacityWarning(outlookOf({})), undefined, 'both going unused');
    assert.strictEqual(capacityWarning(outlookOf({ window: windowReading(42, WIN_MS / 2), week: windowReading(42, WEEK_MS / 2) })), undefined, 'both ok');
    assert.strictEqual(capacityWarning(outlookOf({ window: windowReading(3, WIN_MS * 0.97), week: undefined })), undefined, 'too early; no week');
    assert.strictEqual(capacityWarning(capacityOutlook(undefined, DEFAULT_CAPACITY_RESERVE, NOW)), undefined, 'no reading');
  });

  test('it only warns, and says what to do: the hint and tooltip say nothing is stopped, and the tooltip names the estimate and the settings', () => {
    const w = capacityWarning(outlookOf({ week: windowReading(80, WEEK_MS / 2) }))!;
    assert.match(w.hint, /Nothing is stopped/);
    assert.match(w.hint, /start fewer/i);
    assert.match(w.tooltip, /estimate/);
    assert.match(w.tooltip, /beadweaver\.capacity\.weekReservePercent/);
  });
});

suite('capacityUnusedNote vs the low-fuel row (bw-hjrn.9, bw-gtxu)', () => {
  test('the window cannot be both going unused and running low: low fuel wins, so no going-unused note', () => {
    // 46% at the halfway point projects to 92%: short of full by more than the going-unused threshold, but past the 15% reserve.
    assert.strictEqual(capacityUnusedNote(modelWithCapacity(READING({ window: windowReading(46, WIN_MS / 2) })), NOW), undefined);
  });
});

suite('newNeedsYou / parseNotifyOn', () => {
  const e = (id: string, kind: NeedsYouEntry['kind']): NeedsYouEntry => ({ id, kind });

  test('only the kinds listed in notifyOn raise, and only entries that were not already there', () => {
    const next = [e('a', 'failed'), e('b', 'needs-input'), e('c', 'stale'), e('d', 'failed')];
    const prev = [e('d', 'failed')];
    assert.deepStrictEqual(newNeedsYou(prev, next, new Set(['failed'])), [e('a', 'failed')]);
    assert.deepStrictEqual(newNeedsYou(prev, next, new Set(['failed', 'stale'])), [e('a', 'failed'), e('c', 'stale')]);
    assert.deepStrictEqual(newNeedsYou(prev, next, new Set()), []);
  });

  test('the first model is a baseline: nothing raises', () => {
    assert.deepStrictEqual(newNeedsYou(undefined, [e('a', 'failed')], new Set(['failed'])), []);
  });

  test('a bead whose kind changed is new again', () => {
    assert.deepStrictEqual(newNeedsYou([e('a', 'needs-input')], [e('a', 'failed')], new Set(['failed'])), [e('a', 'failed')]);
  });

  test('parseNotifyOn keeps known kinds, defaults on a bad value', () => {
    assert.deepStrictEqual([...parseNotifyOn(['failed', 'bogus', 7])], ['failed']);
    assert.deepStrictEqual([...parseNotifyOn(undefined)].sort(), ['awaiting-merge', 'blocked', 'criteria-unmet', 'ended-no-handoff', 'failed', 'needs-input', 'no-commit', 'over-spend', 'runner-offline', 'session-dead', 'session-lost', 'session-startup', 'session-stopped', 'session-waiting']);
    assert.deepStrictEqual([...parseNotifyOn([])], []);
  });

  test('queue-stale is a known kind, but not in the default notifyOn (bw-hjrn.3)', () => {
    assert.deepStrictEqual([...parseNotifyOn(['queue-stale'])], ['queue-stale']);
    assert.ok(![...parseNotifyOn(undefined)].includes('queue-stale'));
  });
});

suite('needsYouNodes: dispatch-queued past waitAlertMinutes (bw-hjrn.3)', () => {
  test('a long-waiting queued bead gets its own group, labelled and iconed', () => {
    const queued = bead('bw-q', {
      status: 'in_progress',
      labels: ['dispatch-queued'],
      metadata: { dispatch_wait_reason: 'sessions', dispatch_sling: new Date(NOW - 150 * 60_000).toISOString() },
    });
    const m = deriveDispatch({ issues: [queued], liveSessions: new Set(), now: NOW }, PREFS);
    const group = needsYouNodes(m).find((n): n is GroupNode => n.kind === 'group' && n.needsYouKind === 'queue-stale');
    assert.ok(group, 'a queue-stale group is present');
    assert.strictEqual(group!.label, 'Still queued (1)');
    assert.strictEqual(group!.children[0].id, 'bw-q');
  });
});

suite('needsYouNodes: v2 states (bw-dafz)', () => {
  const issues = [
    bead('bw-q', { status: 'in_progress', labels: ['dispatch-queued'] }),
    bead('bw-rt', { status: 'in_progress', labels: ['dispatch-retrying'] }),
    bead('bw-mg', { status: 'in_progress', labels: ['dispatch-merging'] }),
    bead('bw-cl', { status: 'closed', labels: ['dispatch-cleanup-pending'] }),
  ];
  const m = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);

  test('only a merged bead whose cleanup is pending needs you; queued, retrying and merging are the system\'s', () => {
    const groups = needsYouNodes(m).filter((n) => n.kind === 'group');
    assert.deepStrictEqual(groups.map((g) => `${g.needsYouKind}:${g.children.map((c) => c.id)}`), ['cleanup-pending:bw-cl']);
    assert.strictEqual(groups[0].label, 'Cleanup pending (1)');
    assert.strictEqual(activeBeadsNeedsYouCount(m), 1);
  });

  test('a new cleanup-pending entry notifies only when it is in notifyOn', () => {
    assert.strictEqual(newNeedsYou([], m.needsYou, parseNotifyOn(['cleanup-pending'])).length, 1);
    assert.strictEqual(newNeedsYou([], m.needsYou, parseNotifyOn(undefined)).length, 0);
  });

  test('a retrying bead uses a slot; a queued or merging one does not (the ledger the status bar itself derives from)', () => {
    assert.strictEqual(m.ledger.slotsUsed, 1);
    assert.strictEqual(m.ledger.byState.retrying, 1);
    assert.strictEqual(m.ledger.byState.queued, 1);
    assert.strictEqual(m.ledger.byState.merging, 1);
  });
});

suite('A session waiting on the human (bw-eptd.2 AC4)', () => {
  const running = bead('bw-w', { status: 'in_progress', labels: ['dispatch-running'] });
  const at = (waiting: boolean) =>
    deriveDispatch({ issues: [running], liveSessions: new Set(['bw-w']), terminalSessions: new Set(['bw-w']), ...(waiting ? { waitingSessions: new Set(['bw-w']) } : {}), now: NOW }, PREFS);

  test('raises exactly one notification, "<id> is waiting on you" with Show Session (bw-eptd.2; bw-wbkk reverted the bw-eptd.7 rename), and one Needs You entry', () => {
    const before = at(false);
    const after = at(true);
    assert.deepStrictEqual(before.needsYou, [], 'a working session needs nobody');
    assert.deepStrictEqual(after.needsYou, [{ id: 'bw-w', kind: 'session-waiting' }], 'one Needs You entry');
    const groups = needsYouNodes(after).filter((n) => n.kind === 'group');
    assert.deepStrictEqual(groups.map((g) => `${g.needsYouKind}:${g.children.map((c) => c.id)}`), ['session-waiting:bw-w']);
    assert.strictEqual(groups[0].label, 'Needs the user (1)');
    const raised = newNeedsYou(before.needsYou, after.needsYou, parseNotifyOn(undefined));
    assert.deepStrictEqual(raised, [{ id: 'bw-w', kind: 'session-waiting' }], 'exactly one notification, on by default');
    assert.strictEqual(notificationText(raised[0], 'title'), 'bw-w is waiting on the user');
    assert.deepStrictEqual(notificationActions(raised[0]), [SHOW_SESSION_ACTION]);
    assert.strictEqual(SHOW_SESSION_ACTION, 'Show Session');
    assert.deepStrictEqual(newNeedsYou(after.needsYou, at(true).needsYou, parseNotifyOn(undefined)), [], 'still waiting on the next refresh: not raised again');
  });

  test('every other kind of notification carries no button', () => {
    assert.deepStrictEqual(notificationActions({ id: 'bw-x', kind: 'needs-input' }), []);
  });

  test('a waiting session is in the Active Beads Needs you node, not Working; and it holds a slot', () => {
    const m = at(true);
    assert.strictEqual(m.items[0].sessionWaiting, true);
    assert.strictEqual(activeNodeOf(m.items[0]), 'needsYou');
    assert.strictEqual(activeNodeOf(at(false).items[0]), 'working');
    assert.strictEqual(m.ledger.slotsUsed, 1);
  });

  test('a bead past its handoff whose session terminal is still alive holds a session slot (bw-eptd.2)', () => {
    const m = deriveDispatch({ issues: [bead('bw-m', { status: 'in_progress', labels: ['dispatch-needs-merge'] })], liveSessions: new Set(['bw-m']), terminalSessions: new Set(['bw-m']), now: NOW }, PREFS);
    assert.strictEqual(m.ledger.slotsUsed, 1);
  });
});

suite('needsYouNodes: a manual claim with no live process (bw-vsnu)', () => {
  const issues = [bead('bw-chat', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'chat-1' } })];
  const m = deriveDispatch({ issues, liveSessions: new Set(), now: NOW }, PREFS);

  test('groups under session-dead, ahead of plain staleness, with its own label and icon', () => {
    const groups = needsYouNodes(m).filter((n) => n.kind === 'group');
    assert.deepStrictEqual(groups.map((g) => `${g.needsYouKind}:${g.children.map((c) => c.id)}`), ['session-dead:bw-chat']);
    assert.strictEqual(groups[0].label, 'Session ended (1)');
    assert.ok(groups[0].icon, 'has an icon');
  });

  test('is in the default notifyOn set, same as session-lost', () => {
    assert.strictEqual(newNeedsYou([], m.needsYou, parseNotifyOn(undefined)).length, 1);
  });
});

suite('needsYouNodes: Take over on a never-claimed manual-submit bead (bw-seub)', () => {
  const genuineDeadClaim = [bead('bw-dead', { status: 'in_progress', labels: ['dispatch-human'], metadata: { claude_session_id: 'chat-1' } })];
  const neverClaimed = [bead('bw-takeover-only', { status: 'in_progress', labels: ['dispatch-human'] })];

  test('both group under session-dead, but only the never-claimed one gets the no-session hint (no /bead + Submit since bw-eptd.6/.7)', () => {
    const dead = deriveDispatch({ issues: genuineDeadClaim, liveSessions: new Set(), now: NOW }, PREFS);
    const never = deriveDispatch({ issues: neverClaimed, liveSessions: new Set(), now: NOW }, PREFS);
    const deadChild = (needsYouNodes(dead).find((n) => n.kind === 'group') as GroupNode).children[0];
    const neverChild = (needsYouNodes(never).find((n) => n.kind === 'group') as GroupNode).children[0];
    assert.match(deadChild.tooltip, /set it aside to release the claim/);
    assert.doesNotMatch(deadChild.tooltip, /No session to resume/);
    assert.match(neverChild.tooltip, /No session to resume/);
    assert.doesNotMatch(neverChild.tooltip, /set it aside to release the claim/);
  });
});

suite('Asking group (bw-qjxw.2)', () => {
  const ask = (beadId: string, toolUseId: string, toolName: string, input: Record<string, unknown>): PendingAsk => ({ beadId, sessionId: 's', toolUseId, toolName, input });
  const bash = ask('bw-run', 't1', 'Bash', { command: 'node --test a.js' });
  const q = ask('bw-lost', 't2', 'AskUserQuestion', { questions: [{ question: 'Which database?', header: 'DB', multiSelect: false, options: [{ label: 'a', description: '' }] }] });

  test('a pending ask appears under Asking as an approval, with its bead id and command, before every other group (interaction shape, bw-smgt.3)', () => {
    const nodes = needsYouNodes(model(), [bash]);
    assert.strictEqual(nodes[0].kind, 'asking');
    const g = nodes[0] as Extract<(typeof nodes)[number], { kind: 'asking' }>;
    assert.strictEqual(g.label, 'Asking (1)');
    assert.strictEqual(g.children.length, 1);
    assert.match(g.children[0].label, /^bw-run approval$/);
    assert.strictEqual(g.children[0].description, 'node --test a.js');
    assert.strictEqual(g.children[0].contextValue, 'needsyou.asking');
    assert.deepStrictEqual(g.children[0].ask, { beadId: 'bw-run', toolUseId: 't1' });
  });

  test('a question renders as a question, with its first question text (interaction shape, bw-smgt.3)', () => {
    const g = needsYouNodes(model(), [q])[0] as Extract<ReturnType<typeof needsYouNodes>[number], { kind: 'asking' }>;
    assert.strictEqual(g.children[0].description, 'Which database?');
    assert.match(g.children[0].label, /^bw-lost question$/);
  });

  test('both kinds render side by side in the same Asking group (interaction shape, bw-smgt.3)', () => {
    const g = needsYouNodes(model(), [bash, q])[0] as Extract<ReturnType<typeof needsYouNodes>[number], { kind: 'asking' }>;
    assert.strictEqual(g.label, 'Asking (2)');
    assert.deepStrictEqual(
      g.children.map((c) => c.label),
      ['bw-run approval', 'bw-lost question'],
    );
  });

  test('it disappears when answered or when the session is gone: with no pending asks there is no Asking group', () => {
    const before = needsYouNodes(model(), [bash]);
    const after = needsYouNodes(model(), []);
    assert.ok(before.some((n) => n.kind === 'asking'));
    assert.ok(!after.some((n) => n.kind === 'asking'));
    assert.deepStrictEqual(after.map((n) => n.id), needsYouNodes(model()).map((n) => n.id));
  });

  test('two asks from one bead are two entries with distinct tree ids', () => {
    const g = needsYouNodes(model(), [bash, ask('bw-run', 't9', 'Bash', { command: 'ls' })])[0] as Extract<ReturnType<typeof needsYouNodes>[number], { kind: 'asking' }>;
    assert.strictEqual(new Set(g.children.map((c) => c.treeId)).size, 2);
  });

  test('the badge and the status bar count pending asks, and say "asking" in words', () => {
    const m = model();
    const base = activeBeadsNeedsYouCount(m);
    assert.strictEqual(activeBeadsNeedsYouCount(m, [bash, bash]), base + 2);
    assert.strictEqual(statusBarState(m, 0).text, statusBarState(m).text);
    assert.match(statusBarState(m, 2).text, new RegExp(`^\\$\\(bell\\) ${base + 2} need the user \\(2 asking\\)$`));
  });
});

suite('needsYouNodes failed session (bw-rdcs.18)', () => {
  const failedBead = (meta: Record<string, string>) =>
    bead('bw-f', {
      status: 'in_progress',
      labels: ['dispatch-failed'],
      metadata: { verify: JSON.stringify({ reason: 'handoff: no handoff written: the session exited with status 1 without writing one' }), ...meta },
    });
  const failedChild = (meta: Record<string, string>) => {
    const m = deriveDispatch({ issues: [failedBead(meta)], liveSessions: new Set(), now: NOW }, PREFS);
    const g = needsYouNodes(m).find((n) => n.kind === 'group' && n.needsYouKind === 'failed');
    return g?.kind === 'group' ? g.children[0] : undefined;
  };

  test('a failed bead carries the path of its saved session log, and its tooltip names why and where to read it', () => {
    const c = failedChild({ dispatch_session_log: 'C:/store/sessions/bw-f.log' });
    assert.ok(c, 'a failed group exists');
    assert.strictEqual(c.sessionLog, 'C:/store/sessions/bw-f.log');
    assert.match(c.tooltip, /exited with status 1/);
    assert.match(c.tooltip, /C:\/store\/sessions\/bw-f\.log/);
    assert.match(c.contextValue, /^needsyou\.failed/);
  });

  test('a failed bead with no saved log carries none', () => {
    const c = failedChild({});
    assert.ok(c);
    assert.strictEqual(c.sessionLog, undefined);
    assert.match(c.tooltip, /exited with status 1/, 'the reason is shown even with no log');
  });
});

suite('needsYouNodes failed verify (bw-fgum)', () => {
  const failedChild = (verify: Record<string, unknown>) => {
    const i = bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: JSON.stringify(verify) } });
    const m = deriveDispatch({ issues: [i], liveSessions: new Set(), now: NOW }, PREFS);
    const g = needsYouNodes(m).find((n) => n.kind === 'group' && n.needsYouKind === 'failed');
    return g?.kind === 'group' ? (g.children[0] as NeedsYouChild) : undefined;
  };

  test('a failed bead carries the path of the verify run\'s full-output log, and its tooltip names it', () => {
    const c = failedChild({ reason: 'rerun failed', logPath: 'C:/repo/.git/beadweaver/verify-logs/bw-f/run.log' });
    assert.ok(c, 'a failed group exists');
    assert.strictEqual(c.verifyLog, 'C:/repo/.git/beadweaver/verify-logs/bw-f/run.log');
    assert.match(c.tooltip, /Verify output: C:\/repo\/\.git\/beadweaver\/verify-logs\/bw-f\/run\.log/);
  });

  test('a failed bead whose verify record has no logPath carries none', () => {
    const c = failedChild({ reason: 'rerun failed' });
    assert.ok(c);
    assert.strictEqual(c.verifyLog, undefined);
    assert.doesNotMatch(c.tooltip, /Verify output/);
  });
});

suite('needsYouNodes blocked (bw-fdpq): a well-formed `blocked` handoff reads as a decision point, not a crash', () => {
  const verify = (over: Record<string, unknown>) => ({ reason: 'handoff: no handoff written: the session exited with status 1 without writing one', ...over });
  const child = (verifyOver: Record<string, unknown>, kind: 'failed' | 'blocked') => {
    const i = bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: JSON.stringify(verify(verifyOver)) } });
    const m = deriveDispatch({ issues: [i], liveSessions: new Set(), now: NOW }, PREFS);
    const g = needsYouNodes(m).find((n) => n.kind === 'group' && n.needsYouKind === kind);
    return g?.kind === 'group' ? g.children[0] : undefined;
  };

  test('blocked: true on the verify record puts the bead in its own blocked group, with the handoff summary surfaced', () => {
    const blocked = child({ reason: 'handoff: outcome is blocked: confirm the guard phrases, or file follow-ups', blocked: true }, 'blocked');
    assert.ok(blocked, 'a blocked group exists');
    assert.match(blocked.tooltip, /confirm the guard phrases, or file follow-ups/);
    assert.match(blocked.contextValue, /^needsyou\.blocked/);
    assert.ok(!child({ reason: 'handoff: outcome is blocked: x', blocked: true }, 'failed'), 'a well-formed blocked handoff does not also land in the failed group');

    const crash = child({}, 'failed');
    assert.ok(crash, 'a genuine crash is still a failed group');
    assert.ok(!child({}, 'blocked'), 'a genuine crash is never read as blocked');
  });

  test('blocked and failed carry a different label, and blocked is never the crash colour', () => {
    const i = bead('bw-f', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { verify: JSON.stringify(verify({ blocked: true })) } });
    const m = deriveDispatch({ issues: [i], liveSessions: new Set(), now: NOW }, PREFS);
    const groups = needsYouNodes(m).filter((n): n is GroupNode => n.kind === 'group');
    const blockedGroup = groups.find((g) => g.needsYouKind === 'blocked');
    assert.ok(blockedGroup);
    // AC6: not the bare word "Blocked" -- that now names the unrelated waiting/"Blocked" Active Beads node (bw-nzzt.1, absorbing bw-uwrt).
    assert.doesNotMatch(blockedGroup.label, /^Blocked \(\d+\)$/);
    assert.match(blockedGroup.label, /\(\d+\)$/);
    assert.notStrictEqual(blockedGroup.color, 'errorForeground', 'blocked is a decision point, not red like a crash');
  });

  test('a blocked bead gets the same needsYou menu commands as a failed one (bw-fdpq)', () => {
    const menus = manifest.contributes.menus['view/item/context'] as { command: string; when: string }[];
    // bw-cmmw: each row is its kind plus its bead's facts; a blocked bead is a `failed` one (bw-fdpq), so both rows carry
    // the same facts, and every entry -- the inline icons keyed on the row kind included -- must treat them alike.
    const facts = treeMenuSuffix({ ...menuFactsOf(undefined), state: 'failed', session: true });
    const holds = (when: string, viewItem: string): boolean =>
      Function(
        `return (${when
          .replace(/viewItem =~ \/(.+?)\/(?=[\s)]|$)/g, (_m, re: string) => String(new RegExp(re).test(viewItem)))
          .replace(/viewItem (==|!=) ([\w.-]+)/g, (_m, op: string, v: string) => String((op === '==') === (viewItem === v)))
          .replace(/\bview == ([\w.]+)/g, (_m, v: string) => String(v === 'beadweaver.activeBeads'))})`,
      )() as boolean;
    for (const cmd of ['beadweaver.showSessionBead', 'beadweaver.verifyNowBead', 'beadweaver.mergeBead', 'beadweaver.viewSessionLog', 'beadweaver.viewVerifyLog', 'beadweaver.setAsideBead']) {
      const entries = menus.filter((m) => m.command === cmd);
      assert.ok(entries.some((e) => holds(e.when, `needsyou.failed${facts}`)), `${cmd} is not offered on a failed Needs you row`);
      for (const e of entries) {
        assert.strictEqual(holds(e.when, `needsyou.blocked${facts}`), holds(e.when, `needsyou.failed${facts}`), `${cmd}: ${e.when}`);
        // bw-derz: a criteria-unmet bead is a failed one too, so it gets the same verbs.
        assert.strictEqual(holds(e.when, `needsyou.criteria-unmet${facts}`), holds(e.when, `needsyou.failed${facts}`), `${cmd}: ${e.when}`);
      }
    }
  });
});

suite('a failed manual bead with no dispatch_session is told it has no session to talk to (bw-rdcs.19 AC3; no Take over since bw-eptd.6)', () => {
  test('its hint differs from a resumable failed bead\'s', () => {
    const noSession = bead('bw-ns', { status: 'in_progress', labels: ['dispatch-failed'] });
    const resumable = bead('bw-rs', { status: 'in_progress', labels: ['dispatch-failed'], metadata: { dispatch_session: '5e551011-aaaa' } });
    const m = deriveDispatch({ issues: [noSession, resumable], liveSessions: new Set(), now: NOW }, PREFS);
    const g = needsYouNodes(m).find((n) => n.kind === 'group' && n.needsYouKind === 'failed');
    assert.ok(g?.kind === 'group');
    const ns = g.children.find((c) => c.id === 'bw-ns')!;
    const rs = g.children.find((c) => c.id === 'bw-rs')!;
    assert.match(ns.tooltip, /No session to resume/);
    assert.doesNotMatch(rs.tooltip, /No session to resume/);
  });
});

suite('needsYouNodes: the reconcile offer and label conflicts (bw-rzuv.3)', () => {
  const m = () =>
    deriveDispatch(
      {
        issues: [
          bead('bw-end', { status: 'in_progress', labels: ['dispatch-running'] }),
          bead('bw-dead', { status: 'in_progress', labels: ['dispatch-retrying'] }),
          bead('bw-both', { status: 'in_progress', labels: ['dispatch-failed', 'dispatch-needs-merge'] }),
        ],
        liveSessions: new Set(),
        reconcileOffers: new Set(['bw-end', 'bw-dead']),
        now: NOW,
      },
      PREFS,
    );

  test('"Ended without a handoff" lists both beads, a running one and a retrying one; the retrying row has its own contextValue so Relaunch is not offered', () => {
    const g = needsYouNodes(m()).find((n) => n.kind === 'group' && n.needsYouKind === 'ended-no-handoff');
    assert.ok(g && g.kind === 'group');
    assert.match(g.label, /^Ended without a handoff \(2\)$/);
    assert.deepStrictEqual(g.children.map((c) => [c.id, c.contextValue]), [['bw-dead', 'needsyou.ended-no-handoff-retrying'], ['bw-end', 'needsyou.ended-no-handoff']]);
  });

  test('a stalled in-session bead the reconciler offers (bw-zsxw) gets its own contextValue, so Relaunch and Connect stay off it', () => {
    const fresh = new Date(NOW - 5_000).toISOString();
    const stalled = deriveDispatch(
      {
        issues: [bead('bw-stall', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_started_at: fresh } })],
        liveSessions: new Set(),
        stalledIds: new Set(['bw-stall']),
        reconcileOffers: new Set(['bw-stall']),
        now: NOW,
      },
      PREFS,
    );
    const g = needsYouNodes(stalled).find((n) => n.kind === 'group' && n.needsYouKind === 'ended-no-handoff');
    assert.ok(g && g.kind === 'group');
    assert.deepStrictEqual(g.children.map((c) => [c.id, c.contextValue]), [['bw-stall', 'needsyou.ended-no-handoff-in-session']]);
  });

  test('a label conflict is its own group, naming the labels', () => {
    const g = needsYouNodes(m()).find((n) => n.kind === 'group' && n.needsYouKind === 'label-conflict');
    assert.ok(g && g.kind === 'group');
    assert.deepStrictEqual(g.children.map((c) => [c.id, c.contextValue]), [['bw-both', 'needsyou.label-conflict']]);
    assert.match(g.children[0].tooltip, /dispatch-failed, dispatch-needs-merge/);
  });

  test('the hint names Resolve Label Conflict, not "open it and remove the wrong one" (bw-yzwf.5)', () => {
    const g = needsYouNodes(m()).find((n) => n.kind === 'group' && n.needsYouKind === 'label-conflict');
    assert.ok(g && g.kind === 'group');
    assert.match(g.children[0].tooltip, /Resolve Label Conflict/);
    assert.ok(!/open it and remove the wrong one/.test(g.children[0].tooltip));
  });

  test("the label-conflict row's contextValue matches package.json's inline menu entry (bw-yzwf.5)", () => {
    const g = needsYouNodes(m()).find((n) => n.kind === 'group' && n.needsYouKind === 'label-conflict');
    assert.ok(g && g.kind === 'group');
    // bw-cmmw: the tree appends the bead's menu facts after the row kind; the inline entry is keyed on the kind (`^kind;`).
    const contextValue = `${g.children[0].contextValue}${treeMenuSuffix(menuFactsOf(m().items.find((i) => i.id === g.children[0].id)))}`;
    const inlineEntries = (manifest.contributes.menus['view/item/context'] as { command: string; when: string; group: string }[]).filter(
      (entry) => entry.when.includes('view == beadweaver.activeBeads') && entry.group.startsWith('inline') && [...entry.when.matchAll(/viewItem =~ \/(.+?)\/(?=[\s)]|$)/g)].some((r) => /^\^/.test(r[1]) && new RegExp(r[1]).test(contextValue)),
    );
    assert.deepStrictEqual(inlineEntries.map((entry) => entry.command), ['beadweaver.resolveLabelConflict']);
  });

  test('both kinds count in the badge', () => {
    const model = m();
    assert.ok(activeBeadsNeedsYouCount(model) >= 2);
    assert.ok(model.needsYou.some((e) => e.kind === 'ended-no-handoff') && model.needsYou.some((e) => e.kind === 'label-conflict'));
  });
});

suite('NEEDS_YOU_FIRST_MOVE (AC4): every NeedsYouKind maps to exactly one first-move sub-group, awaiting-merge to Ready to merge (bw-eptd.7)', () => {
  for (const kind of NEEDS_YOU_KINDS) {
    test(`${kind} -> ${NEEDS_YOU_FIRST_MOVE[kind]}`, () => {
      const move = NEEDS_YOU_FIRST_MOVE[kind];
      if (kind === 'awaiting-merge') {
        assert.strictEqual(move, 'merge', 'Ready to merge is a Waiting on you sub-group of its own');
      } else {
        assert.ok(move === 'answer' || move === 'checkOnIt' || move === 'tidyUp', `${kind}: ${move}`);
      }
    });
  }

  test('every kind in the map is a known NeedsYouKind, and every NeedsYouKind has an entry', () => {
    const keys = Object.keys(NEEDS_YOU_FIRST_MOVE) as NeedsYouKind[];
    assert.deepStrictEqual([...keys].sort(), [...NEEDS_YOU_KINDS].sort());
  });

  test('FIRST_MOVE_LABEL names all four sub-groups: Answer, Ready to merge, Check on it, Tidy up', () => {
    assert.deepStrictEqual(FIRST_MOVE_LABEL, { answer: 'Answer', merge: 'Ready to merge', checkOnIt: 'Check on it', tidyUp: 'Tidy up' });
  });
});

suite('guardFriction: the daily check runs at most once per 24 h (bw-vzgs.8 AC1)', () => {
  const HOUR = 60 * 60 * 1000;
  let home: string;
  let workspace: string;
  let calls: { script: string; args: readonly string[] }[];
  const FRICTION_OUT = 'friction-file (dry run; --apply writes)\n  would file                     claim/heredoc  6 denials, 2 sessions\n';
  const deps = (now: number): GuardFrictionDeps => ({
    home,
    workspace,
    now: () => now,
    transcriptDirs: () => [path.join(workspace, 'transcripts')],
    run: async (script, args) => {
      calls.push({ script: path.basename(script), args });
      return { code: 0, stdout: path.basename(script) === 'friction-file.js' ? FRICTION_OUT : 'guard report\n', stderr: '' };
    },
  });

  setup(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-guardfriction-home-'));
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-guardfriction-ws-'));
    fs.mkdirSync(path.join(workspace, 'scripts', 'metrics'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'scripts', 'metrics', 'guards.js'), '');
    fs.writeFileSync(path.join(workspace, 'scripts', 'metrics', 'friction-file.js'), '');
    calls = [];
  });
  teardown(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  test('no last run: runs the guard report and the friction dry run, and records the run under the fixture home', async () => {
    const run = await runIfDue(deps(NOW));
    assert.deepStrictEqual(calls.map((c) => c.script), ['guards.js', 'friction-file.js']);
    assert.ok(!calls.some((c) => c.args.includes('--apply')), 'the daily run is a dry run');
    assert.ok(calls.every((c) => c.args.includes(home)), 'both scripts get the fixture home');
    const last = readLastRun(home)!;
    assert.strictEqual(last.at, new Date(NOW).toISOString());
    assert.deepStrictEqual(last.classes, [{ key: 'claim/heredoc', status: 'would file', denials: 6, sessions: 2 }]);
    assert.deepStrictEqual(run, last);
    assert.ok(fs.existsSync(path.join(home, 'metrics', 'last-run.json')));
    assert.match(fs.readFileSync(last.report, 'utf8'), /guard report[\s\S]*would file/);
  });

  test('a run 23 h later does not run again; 24 h later it does', async () => {
    await runIfDue(deps(NOW));
    calls.length = 0;
    const cached = await runIfDue(deps(NOW + 23 * HOUR));
    assert.strictEqual(calls.length, 0, 'inside 24 h nothing runs');
    assert.strictEqual(cached?.at, new Date(NOW).toISOString(), 'the recorded run is returned instead');
    assert.strictEqual(isDue(home, NOW + 23 * HOUR), false);
    assert.strictEqual(isDue(home, NOW + 24 * HOUR), true);
    await runIfDue(deps(NOW + 24 * HOUR));
    assert.deepStrictEqual(calls.map((c) => c.script), ['guards.js', 'friction-file.js']);
    assert.strictEqual(readLastRun(home)?.at, new Date(NOW + 24 * HOUR).toISOString());
  });

  test('a failed run is recorded too, so it is not retried inside the day, and shows no row', async () => {
    const failing: GuardFrictionDeps = { ...deps(NOW), run: async () => ({ code: 2, stdout: '', stderr: 'boom' }) };
    const run = await runIfDue(failing);
    assert.match(run?.error ?? '', /exit 2: boom/);
    assert.strictEqual(isDue(home, NOW + HOUR), false);
    assert.strictEqual(frictionAlert(run), undefined);
  });

  test('a workspace without scripts/metrics never runs and writes nothing', async () => {
    fs.rmSync(path.join(workspace, 'scripts'), { recursive: true, force: true });
    assert.strictEqual(await runIfDue(deps(NOW)), undefined);
    assert.deepStrictEqual(calls, []);
    assert.ok(!fs.existsSync(path.join(home, 'metrics', 'last-run.json')));
  });
});

suite('guardFriction: the Needs you row appears only for a new or regressed class (bw-vzgs.8 AC1)', () => {
  const run = (classes: FrictionClass[]): GuardFrictionRun => ({ at: new Date(NOW).toISOString(), classes, report: '/home/metrics/guard-friction-report.txt' });
  const cls = (key: string, status: string, extra: Partial<FrictionClass> = {}): FrictionClass => ({ key, status, denials: 5, sessions: 3, ...extra });
  const QUIET = [cls('a/open', 'open bead', { bead: 'bw-aaaa' }), cls('a/verifying', 'verifying (2 of 7 days)'), cls('a/verified', 'fixed, verified'), cls('a/pending', 'fix merged, not installed yet')];
  const rowOf = (alert: GuardFrictionAlert | undefined) =>
    activeBeadsNeedsYouRows(model(), [], undefined, alert).find((c) => c.id === GUARD_FRICTION_ROW_ID);

  // The real friction-file.js output for every status, so a format change there breaks this parser here.
  const frictionText = (): string => {
    const { frictionFile } = require(path.resolve(__dirname, '../../../../scripts/metrics/friction-file.js'));
    const DAY = 86400000;
    const now = NOW;
    const rec = (rule: string, ts: number, sessionId = 's1') => ({ verdict: 'false', ts, guard: 'claim', rule, sessionId, kitVersion: 'k1', toolName: 'Bash' });
    const records = [
      ...[1, 2, 3, 4, 5].map((i) => rec('newclass', now - i * 1000, `s${i}`)),
      rec('regress', now - 1000),
      rec('openone', now - 1000),
    ];
    const beads = [
      { id: 'bw-open', status: 'open', metadata: { friction_class: 'claim/openone' } },
      { id: 'bw-fixd', status: 'closed', closed_at: '2026-01-01', metadata: { friction_class: 'claim/regress', merged_commit: 'abc' } },
    ];
    const bd = (argv: string[]) => (argv[0] === 'list' ? JSON.stringify(beads) : '');
    return frictionFile({ records, now, bd, git: { isAncestor: () => true }, installed: { version: 'v2', installedAt: now - 10 * DAY } }).text;
  };

  test("friction-file.js's own text parses into its classes, statuses intact", () => {
    const classes = parseFrictionText(frictionText());
    assert.deepStrictEqual(
      classes.map((c) => [c.key, c.status]),
      [
        ['claim/newclass', 'would file'],
        ['claim/openone', 'open bead'],
        ['claim/regress', 'regressed'],
      ],
    );
    assert.deepStrictEqual(classes.find((c) => c.key === 'claim/regress'), { key: 'claim/regress', status: 'regressed', denials: 1, sessions: 1, sinceInstall: 1, bead: 'bw-fixd' });
    assert.strictEqual(classes.find((c) => c.key === 'claim/openone')?.bead, 'bw-open');
  });

  test('only open beads, verifying, verified and not-installed classes: no alert, no row', () => {
    assert.strictEqual(frictionAlert(run(QUIET)), undefined);
    assert.strictEqual(rowOf(frictionAlert(run(QUIET))), undefined);
    assert.strictEqual(frictionAlert(undefined), undefined);
  });

  test('a new class over threshold shows one guard-friction row', () => {
    const alert = frictionAlert(run([...QUIET, cls('claim/heredoc', 'would file')]));
    assert.deepStrictEqual(alert?.newClasses.map((c) => c.key), ['claim/heredoc']);
    const row = rowOf(alert)!;
    assert.strictEqual(row.contextValue, 'needsyou.guard-friction');
    assert.match(row.label, /1 new guard misfire class/);
    assert.match(row.tooltip, /claim\/heredoc/);
    assert.doesNotMatch(row.tooltip, /a\/open|a\/verified/, 'the quiet classes are not listed');
  });

  test('a regressed class (noted or not) shows the row too', () => {
    const alert = frictionAlert(run([cls('claim/x', 'regressed', { bead: 'bw-fixd', sinceInstall: 2 }), cls('claim/y', 'regressed (already noted)')]));
    assert.deepStrictEqual(alert?.regressed.map((c) => c.key), ['claim/x', 'claim/y']);
    const row = rowOf(alert)!;
    assert.match(row.label, /2 regressed/);
    assert.match(row.tooltip, /claim\/x.*bw-fixd/);
  });

  test('the row carries Open report and File beads, and none of the bead verbs', () => {
    const menus = manifest.contributes.menus['view/item/context'] as { command: string; when: string; group: string }[];
    const matches = (when: string) => when.includes('view == beadweaver.activeBeads') && when.includes('viewItem == needsyou.guard-friction');
    assert.deepStrictEqual([...new Set(menus.filter((e) => matches(e.when)).map((e) => e.command))].sort(), ['beadweaver.fileGuardFrictionBeads', 'beadweaver.showGuardFrictionReport']);
    // bw-cmmw: the bead verbs need the bead facts every bead row carries (`;state=...;`); the friction row carries none
    // (`rowContextValue` leaves its kind bare), so no `viewItem =~` clause of theirs can hold on it.
    for (const generic of ['beadweaver.openBead', 'beadweaver.copyBeadId', 'beadweaver.editBead']) {
      const entry = menus.find((e) => e.command === generic && e.when.includes('view == beadweaver.activeBeads'))!;
      const clauses = [...entry.when.matchAll(/viewItem =~ \/(.+?)\/(?=[\s)]|$)/g)].map((r) => new RegExp(r[1]));
      assert.ok(clauses.length > 0 && clauses.every((re) => !re.test('needsyou.guard-friction')), `${generic} must not offer itself on the friction row: ${entry.when}`);
    }
    const commands = (manifest.contributes.commands as { command: string }[]).map((c) => c.command);
    assert.ok(commands.includes('beadweaver.showGuardFrictionReport') && commands.includes('beadweaver.fileGuardFrictionBeads'));
  });
});

suite('guardFriction: File beads requires confirmation (bw-vzgs.8 AC1)', () => {
  let home: string;
  let workspace: string;
  let calls: (readonly string[])[];
  const OUT = { would: '  would file                     claim/heredoc  6 denials, 2 sessions\n', filed: '  open bead                      claim/heredoc  6 denials, 2 sessions  bw-new\n' };
  const deps = (): GuardFrictionDeps => ({
    home,
    workspace,
    now: () => NOW,
    transcriptDirs: () => [],
    run: async (_script, args) => {
      calls.push(args);
      return { code: 0, stdout: calls.some((a) => a.includes('--apply')) ? OUT.filed : OUT.would, stderr: '' };
    },
  });

  setup(async () => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-guardfriction-home-'));
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-guardfriction-ws-'));
    fs.mkdirSync(path.join(workspace, 'scripts', 'metrics'), { recursive: true });
    fs.writeFileSync(path.join(workspace, 'scripts', 'metrics', 'guards.js'), '');
    fs.writeFileSync(path.join(workspace, 'scripts', 'metrics', 'friction-file.js'), '');
    calls = [];
    await runNow(deps());
    calls = [];
  });
  teardown(() => {
    fs.rmSync(home, { recursive: true, force: true });
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  test('declined: friction-file --apply never runs, and the row stays', async () => {
    let asked: GuardFrictionAlert | undefined;
    const r = await fileBeads(deps(), async (a) => ((asked = a), false));
    assert.strictEqual(r.applied, false);
    assert.deepStrictEqual(asked?.newClasses.map((c) => c.key), ['claim/heredoc'], 'the confirmation is shown what would be filed');
    assert.deepStrictEqual(calls, []);
    assert.ok(frictionAlert(readLastRun(home)));
  });

  test('confirmed: runs friction-file --apply, then re-checks, and the row clears once the bead is open', async () => {
    const r = await fileBeads(deps(), async () => true);
    assert.strictEqual(r.applied, true);
    assert.deepStrictEqual(calls[0], ['--apply', '--home', home]);
    assert.ok(!calls.slice(1).some((a) => a.includes('--apply')), 'the re-check after applying is a dry run');
    assert.strictEqual(frictionAlert(readLastRun(home)), undefined);
  });

  test('no alert: nothing to confirm, nothing runs', async () => {
    fs.rmSync(path.join(home, 'metrics', 'last-run.json'));
    let asked = false;
    const r = await fileBeads(deps(), async () => ((asked = true), true));
    assert.deepStrictEqual([r.applied, asked, calls], [false, false, []]);
  });
});

suite('PRESENTATION.blocked label (AC6): the agent-blocked row is not labelled "Blocked"', () => {
  test('its label differs from the bare word "Blocked", which now names the waiting/"Blocked" Active Beads node', () => {
    assert.notStrictEqual(PRESENTATION.blocked.label, 'Blocked');
  });
});

suite('needsYouNodes: a session billed differently from the probe (bw-stxq.1 AC4)', () => {
  const probe = (isEnabled: boolean): CapacityReading => READING({ extraUsage: { isEnabled, monthlyLimit: undefined, usedCredits: undefined, utilization: undefined, currency: undefined } });
  const withMode = (mode: string | undefined, capacity: CapacityReading | undefined) =>
    deriveDispatch(
      {
        issues: syntheticIssues().map((i) => (i.id === 'bw-run' && mode !== undefined ? { ...i, metadata: { ...i.metadata, billing_mode: mode } } : i)),
        liveSessions: LIVE_SESSIONS,
        now: NOW,
        capacity,
      },
      PREFS,
    );
  const rows = (m: ReturnType<typeof model>) => needsYouNodes(m).flatMap((g) => (g.kind === 'group' && g.needsYouKind === 'billing-mismatch' ? g.children : []));

  test('an API-billed running session on an account with a plan raises exactly one item naming the cause', () => {
    const m = withMode('api', probe(false));
    assert.deepStrictEqual(m.needsYou.filter((e) => e.kind === 'billing-mismatch'), [{ id: 'bw-run', kind: 'billing-mismatch' }]);
    const [row] = rows(m);
    assert.match(row.description ?? '', /api vs plan/);
    assert.match(row.tooltip ?? '', /API billing/);
    assert.strictEqual(row.contextValue, 'needsyou.billing-mismatch');
    assert.strictEqual(NEEDS_YOU_FIRST_MOVE['billing-mismatch'], 'checkOnIt');
  });

  test('extra usage switched on since launch names that cause', () => {
    const [row] = rows(withMode('plan', probe(true)));
    assert.match(row.tooltip ?? '', /switched on/);
  });

  test('a session whose mode agrees with the probe raises nothing; neither does one with no mode or no reading', () => {
    assert.deepStrictEqual(withMode('plan', probe(false)).needsYou.filter((e) => e.kind === 'billing-mismatch'), []);
    assert.deepStrictEqual(withMode(undefined, probe(false)).needsYou.filter((e) => e.kind === 'billing-mismatch'), []);
    assert.deepStrictEqual(withMode('api', undefined).needsYou.filter((e) => e.kind === 'billing-mismatch'), []);
  });

  test('it sits beside the bead\'s own state: the same bead still has its other entries', () => {
    const m = withMode('api', probe(false));
    const run = m.items.find((i) => i.id === 'bw-run');
    assert.ok(run?.billingMismatch);
    assert.strictEqual(run?.state, 'in-session');
  });
});

suite('A session that stopped without a handoff (bw-dxyw)', () => {
  const STARTED = new Date(NOW - 3_600_000).toISOString();
  const running = (meta: Record<string, string> = {}) => bead('bw-s', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_started_at: STARTED, ...meta } });
  const at = (issue: ReturnType<typeof bead>, over: Partial<Parameters<typeof deriveDispatch>[0]> = {}) =>
    deriveDispatch({ issues: [issue], liveSessions: new Set(['bw-s']), terminalSessions: new Set(['bw-s']), now: NOW, ...over }, PREFS);

  test('AC1: lands in Active Beads Needs You and the count, labelled, with Show Session first', () => {
    const m = at(running(), { stoppedSessions: new Set(['bw-s']) });
    assert.strictEqual(m.items[0].sessionStopped, true);
    assert.strictEqual(activeNodeOf(m.items[0]), 'needsYou');
    assert.deepStrictEqual(m.needsYou, [{ id: 'bw-s', kind: 'session-stopped' }]);
    assert.strictEqual(activeBeadsNeedsYouCount(m), 1);
    const rows = activeBeadsNeedsYouRows(m);
    assert.strictEqual(rows.length, 1);
    assert.ok(rows[0].description?.toString().includes('Session stopped, waiting for the user'), String(rows[0].description));
    assert.strictEqual(rows[0].contextValue.startsWith('needsyou.session-waiting'), true, 'the verbs of a waiting session: Show Session inline');
    const raised = newNeedsYou([], m.needsYou, parseNotifyOn(undefined));
    assert.deepStrictEqual(raised, [{ id: 'bw-s', kind: 'session-stopped' }]);
    assert.deepStrictEqual(notificationActions(raised[0]), [SHOW_SESSION_ACTION]);
    assert.strictEqual(notificationText(raised[0], 't'), "bw-s's session stopped and is waiting for the user");
  });

  test('bw-cymg: bw-nqnp as captured (a VS Code chat claimed it, its sign-in expired) is offered Set aside and Relaunch once the grace has passed', () => {
    const session = '511bfc62-611e-4664-bed3-b15def476c5e';
    const claimed = '2026-12-29T01:43:53.802Z';
    const nqnp = bead('bw-nqnp', {
      status: 'in_progress',
      labels: ['dispatch-running'],
      metadata: { claude_session_id: session, dispatch_session: session, dispatch_started_at: claimed, git_branch: 'bead/bw-nqnp', git_worktree_path: 'Z:/beadweaver/.beads/worktrees/bw-nqnp' },
    });
    // Claude's own session file: the chat process is still up, idle since the failed request, in the main checkout.
    const idleSince = Date.parse('2026-12-29T01:44:10.041Z');
    const chat = { pid: 75848, sessionId: session, cwd: 'z:\\beadweaver', status: 'idle' as const, idleSince };
    const at = (now: number) => {
      const seen = attributeSessions([chat], [nqnp], { now });
      return deriveDispatch({ issues: [nqnp], liveSessions: seen.live, stoppedSessions: seen.stopped, terminalSessions: new Set(), now }, PREFS);
    };
    const offered = (m: ReturnType<typeof at>) => ({
      menu: menuForFacts(menuFactsOf(m.items[0])).map((i) => i.command).filter((c) => c === 'beadweaver.setAsideBead' || c === 'beadweaver.relaunchBead').sort(),
      palette: (['setAside', 'relaunch'] as const).map((k) => commandCandidates(m, k).map((n) => n.id)),
    });
    assert.deepStrictEqual(offered(at(idleSince + IDLE_GRACE_MS - 1)), { menu: [], palette: [[], []] }, 'within the grace');
    const after = at(idleSince + IDLE_GRACE_MS);
    assert.strictEqual(after.items[0].state, 'in-session', 'the chat process is alive, so the bead is not session-lost');
    assert.deepStrictEqual(offered(after), { menu: ['beadweaver.relaunchBead', 'beadweaver.setAsideBead'], palette: [['bw-nqnp'], ['bw-nqnp']] });
    assert.deepStrictEqual(verbsOf(after.items[0]).map((a) => a.kind).filter((k) => k === 'setAside' || k === 'relaunch'), ['relaunch', 'setAside']);
    assert.ok(activeBeadsNeedsYouRows(after)[0] !== undefined);
  });

  test('AC2: a busy but quiet (stalled) session stays in Working, flagged stalled', () => {
    const m = at(running(), { workingSessions: new Set(['bw-s']), stalledIds: new Set(['bw-s']) });
    assert.strictEqual(m.items[0].sessionStopped, undefined);
    assert.strictEqual(activeNodeOf(m.items[0]), 'working');
    assert.strictEqual(m.items[0].stalled, true);
  });

  test('a handoff newer than the last start/send means it is not stopped; one older than a later send does not count', () => {
    const stopped = new Set(['bw-s']);
    const after = at(running({ handoff_at: new Date(NOW - 60_000).toISOString() }), { stoppedSessions: stopped });
    assert.strictEqual(after.items[0].sessionStopped, undefined, 'the session handed off after it started');
    const resent = at(running({ handoff_at: new Date(NOW - 2 * 3_600_000).toISOString() }), { stoppedSessions: stopped });
    assert.strictEqual(resent.items[0].sessionStopped, true, 'the queue sent it back later (dispatch_started_at restamped): the old handoff is the previous attempt');
  });

  test('a session not in stoppedSessions, or a bead that is not in-session, is never stopped', () => {
    assert.strictEqual(at(running()).items[0].sessionStopped, undefined);
    const failed = bead('bw-s', { status: 'in_progress', labels: ['dispatch-failed'] });
    assert.strictEqual(at(failed, { stoppedSessions: new Set(['bw-s']) }).items[0].sessionStopped, undefined);
  });
});
