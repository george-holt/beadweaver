import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { WAITING_REASONS } from '../../../dispatch/conventions';
import { DispatchState, STATES, waitingFamilyOf } from '../../../dispatch/model/dispatch';
import { BEAD_MENU, MenuFacts, VERB_TABLE, beadContext, bindAsking, bindLabelConflict, bindMergedUnverified, bindSessionShown, contextAttr, menuFactsOf, menuFor, menuForFacts, treeMenuSuffix, verbOffered } from '../../../views/beadContext';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { idOf, NOTHING } from '../../../views/dispatchCommands';
import { actionsOf, verbsOf } from '../../../views/dispatchPanelModel';
import { allBeadNodes, commandCandidates, pickItem } from '../../../views/dispatchTreeModel';
import { ISSUE_FILTER_ACTIVE_CONTEXT, rowContextValue } from '../../../views/dispatchTrees';
import { activeBeadsNeedsYouRows, needsYouNodes } from '../../../views/needsYouModel';
import { deriveDispatch } from '../../../dispatch/model/dispatch';
import type { DispatchItem } from '../../../dispatch/model/dispatch';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function issue(id: string, over: Partial<Issue> = {}): Issue {
  return { id, title: `Title ${id}`, status: 'open', priority: 2, issueType: 'task', dependencies: [], ...over };
}

/** A sidebar bead row as VS Code sees it (bw-cmmw): its own kind, then the facts of a bead in `state` (`over` sets flags). */
const row = (kind: string, state: string, over: Partial<MenuFacts> = {}): string => `${kind}${treeMenuSuffix({ ...menuFactsOf(undefined), state, ...over })}`;

/** A `view/item/context` `when` clause evaluated for one row: its `view`/`viewItem` atoms become JS, the rest is VS Code's own boolean syntax. */
function treeHolds(when: string, view: string, viewItem: string): boolean {
  const expr = when
    .replace(/viewItem =~ \/(.+?)\/(?=[\s)]|$)/g, (_m, re: string) => String(new RegExp(re).test(viewItem)))
    .replace(/viewItem (==|!=) ([\w.-]+)/g, (_m, op: string, v: string) => String((op === '==') === (viewItem === v)))
    .replace(/\bview == ([\w.]+)/g, (_m, v: string) => String(v === view));
  assert.ok(/^[\s()&|!truefals]+$/.test(expr), `unevaluated atoms left in: ${expr}`);
  return Function(`return (${expr})`)() as boolean;
}

/** Whether some `command` entry (inline icons left out unless `inline`) shows on `viewItem` in `view`. */
function treeOffers(command: string, view: string, viewItem: string, inline = false): boolean {
  const entries: { command: string; when: string; group?: string }[] = manifest.contributes.menus['view/item/context'] ?? [];
  return entries.some((e) => e.command === command && (inline || !(e.group ?? '').startsWith('inline')) && treeHolds(e.when, view, viewItem));
}

suite('beadContext: the data-vscode-context a bead row carries', () => {
  test('names the section, the bead and its state, and keeps the editor-style default items off', () => {
    assert.deepStrictEqual(beadContext('bw-abcd', 'ready'), {
      webviewSection: 'bead',
      id: 'bw-abcd',
      beadState: 'ready',
      beadSession: false,
      beadTerminal: false,
      beadManual: false,
      beadEpic: false,
      beadHeld: false,
      beadEnded: false,
      beadStalled: false,
      beadStopped: false,
      beadNeverStarted: false,
      preventDefaultContextMenuItems: true,
    });
  });

  test("a nested bead's context does not inherit its ancestor's flags: VS Code merges ancestors' contexts under the element's own (bw-suxd.1)", () => {
    const outer = beadContext('bw-out', 'in-session', '5e551011-aaaa', true, true, true, true);
    const inner = beadContext('bw-in', 'ready');
    const merged = { ...outer, ...inner };
    assert.deepStrictEqual(
      [merged.id, merged.beadSession, merged.beadTerminal, merged.beadManual, merged.beadEpic, merged.beadHeld],
      ['bw-in', false, false, false, false, false],
    );
  });

  test('contextAttr accepts terminal and manual, so a server-rendered page can pass every flag (bw-suxd.1)', () => {
    const raw = contextAttr('bw-a', 'yours', 'sess', false, false, true, true).slice(' data-vscode-context="'.length, -1).replace(/&quot;/g, '"');
    assert.deepStrictEqual(JSON.parse(raw), beadContext('bw-a', 'yours', 'sess', true, true));
  });

  test('a bead with no dispatch state (closed, or not yet read) carries an empty one, which matches no state item', () => {
    assert.strictEqual(beadContext('bw-abcd', undefined).beadState, '');
  });

  test('the attribute is JSON that survives HTML escaping of a hostile id', () => {
    const attr = contextAttr('x"><script>', 'ready');
    assert.ok(attr.startsWith(' data-vscode-context="') && attr.endsWith('"'));
    assert.ok(!/<script>/.test(attr), 'no raw markup');
    const raw = attr.slice(' data-vscode-context="'.length, -1).replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    assert.strictEqual(JSON.parse(raw).id, 'x"><script>');
  });
});

suite('BEAD_MENU and the inspector agree (bw-vczt.2): both derive from VERB_TABLE', () => {
  const KIND_TO_COMMAND = new Map(VERB_TABLE.map((v) => [v.kind, v.command] as const));
  const verbCommands = new Set(VERB_TABLE.map((v) => v.command));

  test('every state offers exactly the same set of lifecycle commands in the menu and the inspector', () => {
    for (const state of STATES) {
      const menuSide = new Set(menuFor(state).map((m) => m.command).filter((c) => verbCommands.has(c)));
      const inspectorSide = new Set(verbsOf({ state }).map((a) => KIND_TO_COMMAND.get(a.kind)!));
      assert.deepStrictEqual(inspectorSide, menuSide, state);
    }
  });

  test('VERB_TABLE itself is the whole story: every BEAD_MENU item with states is in it, except the bespoke viewOutputBead (bw-eekp), the deferred-only undeferIssue (bw-eazq.3), confirmAlreadyMergedBead/viewSessionLog/viewVerifyLog (bw-eazq.2, not inspector buttons), Hide session (bw-eptd.2, menu-only) and the decision screen and diff (bw-eptd.7: looking, not lifecycle)', () => {
    const bespoke = [
      'beadweaver.viewOutputBead',
      'beadweaver.undeferIssue',
      'beadweaver.confirmAlreadyMergedBead',
      'beadweaver.viewSessionLog',
      'beadweaver.viewVerifyLog',
      'beadweaver.hideSessionBead',
      'beadweaver.mergeReviewBead',
      'beadweaver.viewDecisionBead',
      'beadweaver.diffBead',
    ];
    const stateGated = BEAD_MENU.filter((m) => m.states !== undefined && !bespoke.includes(m.command));
    assert.deepStrictEqual(stateGated.map((m) => m.command).sort(), VERB_TABLE.filter((v) => v.states.length > 0).map((v) => v.command).sort());
  });
});

suite('menuFor: which items a bead in each state is offered', () => {
  const offered = (state?: string) => menuFor(state).map((m) => m.command.replace('beadweaver.', ''));

  /** The groups every bead gets after its state verbs (bw-vczt.7, plus Edit Bead… bw-yzwf.9), less Copy session ID, which needs a session. */
  const ALWAYS = ['peekBead', 'openBead', 'spotlightEpic', 'spotlightState', 'copyBeadId', 'editBead'];
  /** `6_manage` (bw-eazq.3): Close Issue… and Delete Bead… regardless of state, plus Undefer Issue once deferred. */
  const manage = (s?: string) => ['closeIssue', ...(s === 'deferred' ? ['undeferIssue'] : []), 'deleteIssue'];

  test('every bead is offered Peek, Open Bead, both Spotlights, Copy ID and Edit Bead, then Close Issue… and Delete Bead… (also Undefer Issue once deferred), after its state verbs', () => {
    for (const s of [...STATES, undefined]) {
      const tail = [...ALWAYS, ...manage(s)];
      assert.deepStrictEqual(offered(s).slice(-tail.length), tail, String(s));
    }
  });

  test('state items appear only for their state, primary first', () => {
    const verbs = (s?: string) => offered(s).slice(0, -(ALWAYS.length + manage(s).length));
    // Verify now (bw-eptd.11) then Hold (bw-eptd.5) trail every holdable state's own verbs (HOLDABLE_STATES: every state but cleanup-pending);
    // `undefined` (closed, or not yet read) stays untouched, since menuFor never matches a state-gated item to it.
    // Show Session (bw-eptd.2, bw-eptd.7) is a lifecycle verb wherever a session can exist; Hide session follows
    // Hold there. A bead waiting on you gets the five verbs, then Merge…/View decision… and Open diff (bw-eptd.7).
    const FIVE = ['showSessionBead', 'verifyNowBead', 'mergeBead', 'setAsideBead', 'holdBead'];
    const H = 'hideSessionBead';
    // Start session (bw-eptd.6): a sling whose session terminal is shown at once, on an Eligible bead only.
    assert.deepStrictEqual(verbs('ready'), ['launchBead', 'startSessionBead', 'verifyNowBead', 'holdBead']);
    // bw-vddu: a waiting (blocked) bead offers Sling too; the launcher queues it behind its blockers (bw-fuzw).
    assert.deepStrictEqual(verbs('waiting'), ['launchBead', 'verifyNowBead', 'holdBead']);
    assert.deepStrictEqual(verbs('in-session'), ['stopBead', 'viewOutputBead', 'showSessionBead', 'verifyNowBead', 'holdBead', H]);
    assert.deepStrictEqual(verbs('session-lost'), ['relaunchBead', 'viewOutputBead', 'showSessionBead', 'verifyNowBead', 'setAsideBead', 'holdBead', H]);
    assert.deepStrictEqual(verbs('awaiting-merge'), [...FIVE, H, 'mergeReviewBead', 'diffBead', 'viewVerifyLog']);
    assert.deepStrictEqual(verbs('needs-input'), [...FIVE, H]);
    assert.deepStrictEqual(verbs('failed'), [...FIVE, H, 'viewDecisionBead', 'confirmAlreadyMergedBead', 'viewSessionLog', 'viewVerifyLog']);
    // bw-eptd.6: a legacy dispatch-human bead (Yours until the reconciler migrates it) has no Hand back or Take over.
    assert.deepStrictEqual(verbs('yours'), ['showSessionBead', 'verifyNowBead', 'setAsideBead', 'holdBead', H]);
    assert.deepStrictEqual(verbs('retrying'), ['viewOutputBead', 'showSessionBead', 'verifyNowBead', 'holdBead', H]);
    assert.deepStrictEqual(verbs('verifying'), ['showSessionBead', 'verifyNowBead', 'holdBead', H]);
    assert.deepStrictEqual(verbs('merging'), ['showSessionBead', 'verifyNowBead', 'holdBead', H]);
    for (const s of ['gated', 'deferred', 'outside']) {
      assert.deepStrictEqual(verbs(s), ['verifyNowBead', 'holdBead'], String(s));
    }
    assert.deepStrictEqual(verbs(undefined), []);
  });
});

suite('Five verbs for every bead waiting on you (bw-eptd.7 AC5)', () => {
  /** The state a Waiting-on-you reason's bead is in: `ready-to-merge` is `dispatch-needs-merge`, the rest `dispatch-waiting`'s two verb families. */
  const stateOf = (reason: (typeof WAITING_REASONS)[number] | 'ready-to-merge'): DispatchState => (reason === 'ready-to-merge' ? 'awaiting-merge' : waitingFamilyOf(reason));
  const FIVE = ['beadweaver.showSessionBead', 'beadweaver.verifyNowBead', 'beadweaver.mergeBead', 'beadweaver.setAsideBead', 'beadweaver.holdBead'];

  for (const reason of [...WAITING_REASONS, 'ready-to-merge' as const]) {
    test(`${reason}: exactly Show Session, Verify now, Merge, Set aside and Hold, and no other lifecycle verb`, () => {
      const offered = VERB_TABLE.filter((v) => verbOffered(v, stateOf(reason)));
      assert.deepStrictEqual(offered.map((v) => v.command).sort(), [...FIVE].sort());
      assert.deepStrictEqual(offered.map((v) => v.kind).sort(), ['hold', 'merge', 'setAside', 'showSession', 'verifyNow']);
    });
  }

  test('the verb is named Show Session in the UI, never bw-eptd.7\'s rename (reversed by bw-wbkk)', () => {
    const title = (manifest.contributes.commands as { command: string; title: string }[]).find((c) => c.command === 'beadweaver.showSessionBead')?.title;
    assert.strictEqual(title, 'Beadweaver: Show Session');
    assert.doesNotMatch(JSON.stringify(manifest), /\bTalk\b/);
  });
});

suite('Take over and Hand back to system are gone (bw-eptd.6 AC3)', () => {
  test('neither is in VERB_TABLE, the bead menu, or anywhere in package.json', () => {
    for (const command of ['beadweaver.takeOverBead', 'beadweaver.handBackToSystemBead']) {
      assert.ok(!VERB_TABLE.some((v) => v.command === command), `${command} in VERB_TABLE`);
      assert.ok(!BEAD_MENU.some((m) => m.command === command), `${command} in BEAD_MENU`);
    }
    for (const kind of ['attach', 'handBackToSystem']) {
      assert.ok(!VERB_TABLE.some((v) => (v.kind as string) === kind), `kind ${kind} in VERB_TABLE`);
    }
    const everywhere = JSON.stringify(manifest);
    for (const name of ['takeOverBead', 'handBackToSystemBead', 'Take Over', 'Hand Back to System']) {
      assert.ok(!everywhere.includes(name), `${name} is still in package.json`);
    }
  });

  test('Start session replaces them as the way to work an Eligible bead with its session', () => {
    assert.deepStrictEqual(VERB_TABLE.find((v) => v.command === 'beadweaver.startSessionBead')?.states, ['ready']);
    const declared = (manifest.contributes.commands as { command: string }[]).map((c) => c.command);
    assert.ok(declared.includes('beadweaver.startSessionBead'));
  });
});

suite('menuFor and beadContext: a manual claim (bw-vsnu)', () => {
  test('a manual Yours claim offers Set aside and Hold, and nothing certain to refuse', () => {
    const verbs = menuFor('yours', false, false, true).filter((m) => m.group === '1_state').map((m) => m.command.replace('beadweaver.', ''));
    // Show Session (bw-eptd.7) is hidden too: a manual claim records no dispatch_session to resume.
    assert.deepStrictEqual(verbs, ['verifyNowBead', 'setAsideBead', 'holdBead', 'hideSessionBead']);
  });

  test('beadManual is true in the context only for a manual claim', () => {
    assert.strictEqual(beadContext('bw-a', 'yours', undefined, false, true).beadManual, true);
    assert.strictEqual(beadContext('bw-a', 'yours', undefined, false, false).beadManual, false, 'false when not manual');
    assert.strictEqual(beadContext('bw-a', 'yours').beadManual, false, 'defaults to not manual');
  });
});

suite('a failed Beadweaver-made revert bead offers no resume (bw-dagv)', () => {
  const failed = (extra: { sessionless?: boolean }) => ({ state: 'failed' as DispatchState, session: undefined, terminal: false, manualClaim: false, onHold: false, endedNoHandoff: false, stalled: false, labelConflict: undefined, mergedUnverified: false, ...extra });
  const cmds = (items: { command: string }[]) => items.map((m) => m.command.replace('beadweaver.', ''));

  test('the tree/graph menu hides Show Session and keeps Merge', () => {
    const revert = cmds(menuForFacts(menuFactsOf(failed({ sessionless: true }))));
    assert.ok(!revert.includes('showSessionBead'), `offered: ${revert.join(',')}`);
    assert.ok(revert.includes('mergeBead'));
    assert.ok(cmds(menuForFacts(menuFactsOf(failed({})))).includes('showSessionBead'), 'a session bead still gets Show Session');
  });

  test('the inspector offers Merge, not Show Session', () => {
    const kinds = verbsOf({ state: 'failed', sessionless: true }).map((a) => a.kind);
    assert.ok(!kinds.includes('showSession'));
    assert.ok(kinds.includes('merge'));
  });
});

suite('Sling Epic in the epic rail\'s right-click menu (bw-acng)', () => {
  test('beadEpic is true in the context only for an epic', () => {
    assert.strictEqual(beadContext('bw-a', undefined, undefined, false, false, true).beadEpic, true);
    assert.strictEqual(beadContext('bw-a', undefined, undefined, false, false, false).beadEpic, false, 'false when not an epic');
    assert.strictEqual(beadContext('bw-a', undefined).beadEpic, false, 'defaults to not an epic');
  });

  test('menuFor offers Sling Epic only for an epic, in any state (an epic row never carries a dispatch state)', () => {
    for (const s of [...STATES, undefined]) {
      assert.ok(menuFor(s, false, false, false, true).some((m) => m.command === 'beadweaver.startEpic'), `${s}: epic`);
      assert.ok(!menuFor(s, false, false, false, false).some((m) => m.command === 'beadweaver.startEpic'), `${s}: not epic`);
    }
    assert.ok(!menuFor(undefined).some((m) => m.command === 'beadweaver.startEpic'), 'epic defaults to false');
  });

  test('Sling Epic sits in the 1_state group, gated by beadEpic rather than by a state', () => {
    const item = BEAD_MENU.find((m) => m.command === 'beadweaver.startEpic');
    assert.ok(item, 'beadweaver.startEpic is in BEAD_MENU');
    assert.strictEqual(item!.group, '1_state');
    assert.strictEqual(item!.epic, true);
    assert.strictEqual(item!.states, undefined);
  });
});

suite("BEAD_MENU in the README's four groups (bw-vczt.7, rev-4 §3), plus 6_manage (bw-eazq.3)", () => {
  const inGroup = (g: string) => BEAD_MENU.filter((m) => m.group === g).map((m) => m.command);
  // Hide session (bw-eptd.2): menu-only, in every state a session can exist in (Show Session, its pair, is in VERB_TABLE, bw-eptd.7).
  const SESSION = ['beadweaver.hideSessionBead'];
  const BESPOKE: Record<string, string[]> = {
    'in-session': ['beadweaver.viewOutputBead', ...SESSION],
    'session-lost': ['beadweaver.viewOutputBead', ...SESSION],
    retrying: ['beadweaver.viewOutputBead', ...SESSION],
    verifying: SESSION,
    'needs-input': SESSION,
    // bw-eptd.7: the decision screen and the diff are looking, not lifecycle verbs.
    'awaiting-merge': [...SESSION, 'beadweaver.mergeReviewBead', 'beadweaver.diffBead', 'beadweaver.viewVerifyLog'],
    merging: SESSION,
    // bw-eazq.2: not inspector buttons (no VERB_TABLE entry), state-gated like the others above.
    failed: ['beadweaver.viewDecisionBead', 'beadweaver.confirmAlreadyMergedBead', 'beadweaver.viewSessionLog', 'beadweaver.viewVerifyLog', ...SESSION],
    yours: SESSION, // bw-eptd.6: Confirm Already Merged… is for a failure only; a legacy dispatch-human bead is not one
  };
  const KIND_TO_COMMAND = new Map<string, string>([...VERB_TABLE.map((v) => [v.kind, v.command] as const), ['viewOutput', 'beadweaver.viewOutputBead']]);
  /** The inspector's buttons for a bead in `state` (its first is primary), as menu commands. */
  const inspector = (state: string): string[] =>
    actionsOf({ state, gates: [], gateLabels: [], unmet: [] } as unknown as DispatchItem).flatMap((a) => (KIND_TO_COMMAND.has(a.kind) ? [KIND_TO_COMMAND.get(a.kind)!] : []));

  test('state verbs, then Peek and Open bead, then Spotlight epic and state, then Copy bead ID and Copy session ID, then Edit Bead…, then Close/Undefer/New Child/Delete (bw-yzwf.9, bw-eazq.3)', () => {
    const groups = BEAD_MENU.map((m) => m.group);
    assert.deepStrictEqual([...new Set(groups)], ['1_state', '2_peek', '3_spotlight', '4_copy', '5_edit', '6_manage']);
    assert.deepStrictEqual(groups, [...groups].sort(), 'each group is contiguous, in order');
    assert.ok(
      BEAD_MENU.filter((m) => m.group === '1_state').every((m) => m.states !== undefined || m.epic === true || m.asking === true || m.labelConflict === true || m.mergedUnverified === true),
      'the state group is only state verbs, the epic-gated Sling Epic, or one of the three condition-gated verbs (bw-eazq.2)',
    );
    assert.deepStrictEqual(inGroup('2_peek'), ['beadweaver.peekBead', 'beadweaver.openBead']);
    assert.deepStrictEqual(inGroup('3_spotlight'), ['beadweaver.spotlightEpic', 'beadweaver.spotlightState']);
    assert.deepStrictEqual(inGroup('4_copy'), ['beadweaver.copyBeadId', 'beadweaver.copySessionId']);
    assert.deepStrictEqual(inGroup('5_edit'), ['beadweaver.editBead']);
    assert.deepStrictEqual(inGroup('6_manage'), ['beadweaver.closeIssue', 'beadweaver.undeferIssue', 'beadweaver.newChildBead', 'beadweaver.moveEpicUp', 'beadweaver.moveEpicDown', 'beadweaver.deleteIssue']);
  });

  test('for every state in the verb table: exactly its verbs (plus the bespoke View output and Approve), first verb primary', () => {
    for (const state of STATES) {
      const offered = menuFor(state, true).filter((m) => m.group === '1_state').map((m) => m.command);
      // held defaults false, same as menuFor's own default: an onlyWhenHeld verb (Release hold) is never offered
      // here, so it is excluded the same way `manual`'s default already excludes nothing for hideWhenManual.
      const expected = [...VERB_TABLE.filter((v) => (v.states as readonly string[]).includes(state) && !v.onlyWhenHeld).map((v) => v.command), ...(BESPOKE[state] ?? [])];
      assert.deepStrictEqual([...offered].sort(), expected.sort(), state);
      const primary = inspector(state).filter((c) => offered.includes(c))[0];
      // retrying: the inspector's pre-existing asymmetry (VERB_TABLE's doc comment) leaves it only Verify now (bw-eptd.11),
      // which is no state's own fix, so the menu keeps leading with View output.
      if (primary !== undefined && state !== 'retrying') {
        assert.strictEqual(offered[0], primary, `${state}: the inspector's primary verb leads the menu`);
      }
    }
  });

  test('Copy session ID appears only when the bead has a session', () => {
    for (const state of [...STATES, undefined]) {
      assert.ok(menuFor(state, true).some((m) => m.command === 'beadweaver.copySessionId'), `${state} with a session`);
      assert.ok(!menuFor(state, false).some((m) => m.command === 'beadweaver.copySessionId'), `${state} without one`);
      assert.ok(!menuFor(state).some((m) => m.command === 'beadweaver.copySessionId'), `${state}, session unknown`);
    }
    assert.strictEqual(beadContext('bw-abcd', 'in-session', '5e551011-aaaa').beadSession, true);
    assert.strictEqual(beadContext('bw-abcd', 'in-session', undefined).beadSession, false, 'false without a session');
    assert.strictEqual(beadContext('bw-abcd', 'in-session', '  ').beadSession, false, 'a blank session is none');
  });
});

suite('package.json: webview/context mirrors BEAD_MENU', () => {
  // webview/context also carries the beadField entries (bw-yzwf.9, its own suite below); BEAD_MENU only covers
  // the bead-row ('webviewSection == \'bead\'') entries, so every assertion here is scoped to those.
  const entries: { command: string; when: string; group?: string }[] = (manifest.contributes.menus['webview/context'] ?? []).filter((e: { when: string }) =>
    e.when.includes("webviewSection == 'bead'"),
  );

  test('one entry per menu item, each scoped to bead rows of Beadweaver webviews', () => {
    assert.deepStrictEqual(entries.map((e) => e.command).sort(), BEAD_MENU.map((m) => m.command).sort());
    for (const e of entries) {
      assert.ok(e.when.includes("webviewSection == 'bead'"), `${e.command}: ${e.when}`);
    }
  });

  // bw-wnss: VS Code's did-context-menu handler overlays exactly one webview key, `webviewId`, set to
  // the bare viewType of a panel or the view id of a sidebar view. There is no `webview` key, and the
  // mainThreadWebview- prefix exists only on the panel's editor input view type, not here.
  test('every clause tests only webviewId, webviewSection, beadState and beadSession', () => {
    for (const e of entries) {
      const keys = [...e.when.matchAll(/([A-Za-z_.]+)\s*(?:==|!=|=~)/g)].map((m) => m[1]);
      const bare = e.when.replace(/\/[^/]*\//g, '').replace(/'[^']*'/g, '').split(/&&|\|\|/).map((t) => t.replace(/[()]/g, '').trim()).filter((t) => /^!?[A-Za-z_.]+$/.test(t));
      assert.deepStrictEqual(bare.map((k) => k.replace(/[()]/g, '')).filter((k) => !['beadSession', 'beadTerminal', 'beadManual', 'beadEpic', 'beadHeld', 'beadEnded', 'beadStalled', 'beadStopped', 'beadNeverStarted'].includes(k.replace('!', ''))), [], `${e.command}: ${e.when}`);
      assert.deepStrictEqual(keys.filter((k) => !['webviewId', 'webviewSection', 'beadState'].includes(k)), [], `${e.command}: ${e.when}`);
      assert.ok(keys.includes('webviewId'), `${e.command}: no webviewId clause in ${e.when}`);
    }
  });

  test('the webviewId clause matches every Beadweaver webview id and no other extension\'s', () => {
    const ids = ['beadweaver.bead', 'beadweaver.dispatch', 'beadweaver.dispatchStrip', 'beadweaver.issuesList', 'beadweaver.planning'];
    for (const e of entries) {
      const rx = new RegExp(/webviewId =~ \/(.+?)\/ &&/.exec(e.when)![1]);
      for (const id of ids) {
        assert.ok(rx.test(id), `${e.command}: ${rx} does not match ${id}`);
      }
      assert.ok(!rx.test('other.thing') && !rx.test('beadweaverX.thing'), `${e.command}: ${rx} must not match other extensions' webviews`);
    }
  });

  test("each entry's beadState clause lists exactly the states in the table", () => {
    for (const item of BEAD_MENU) {
      const when = entries.find((e) => e.command === item.command)!.when;
      const clause = /beadState =~ \/\^\(([^)]*)\)\$\//.exec(when);
      if (item.states === undefined) {
        assert.strictEqual(clause, null, `${item.command} is for every bead: ${when}`);
      } else {
        assert.ok(clause, `${item.command} needs a beadState clause: ${when}`);
        assert.deepStrictEqual(clause![1].split('|').sort(), [...item.states].sort(), item.command);
      }
    }
  });

  test('entries are in BEAD_MENU order, each in its README group (VS Code sorts by group, then by @order)', () => {
    const name = (e: { group?: string }) => (e.group ?? '').split('@')[0];
    const order = (e: { group?: string }) => Number((e.group ?? '').split('@')[1]);
    const sorted = [...entries].sort((a, b) => (name(a) < name(b) ? -1 : name(a) > name(b) ? 1 : order(a) - order(b)));
    assert.deepStrictEqual(sorted.map((e) => e.command), BEAD_MENU.map((m) => m.command));
    for (const item of BEAD_MENU) {
      const e = entries.find((x) => x.command === item.command)!;
      assert.strictEqual(name(e), item.group, item.command);
      assert.ok(Number.isFinite(order(e)), `${item.command}: ${e.group} has no @order`);
    }
  });

  test('Copy session ID tests beadSession; no other entry does', () => {
    for (const item of BEAD_MENU) {
      const when = entries.find((e) => e.command === item.command)!.when;
      assert.strictEqual(/&& beadSession\b/.test(when), item.session === true, `${item.command}: ${when}`);
    }
  });

  test('Sling Epic tests beadEpic and carries no beadState clause (bw-acng: gated by bead type, not by state)', () => {
    const when = entries.find((e) => e.command === 'beadweaver.startEpic')!.when;
    assert.ok(/&& beadEpic$/.test(when), when);
    assert.ok(!/beadState/.test(when), when);
  });

  test('every command in the menu is declared, and the new ones are visible in the palette', () => {
    const declared = new Set((manifest.contributes.commands as { command: string }[]).map((c) => c.command));
    for (const item of BEAD_MENU) {
      assert.ok(declared.has(item.command), `${item.command} is not in contributes.commands`);
    }
  });
});

suite('package.json: Copy Bead ID in the tree views', () => {
  const offeredOn = (view: string, viewItem: string): boolean => treeOffers('beadweaver.copyBeadId', view, viewItem);

  test('every tree row that is a bead (an epic too) offers it', () => {
    for (const [view, item] of [
      ['beadweaver.activeBeads', row('session.in-session', 'in-session')],
      ['beadweaver.activeBeads', row('needsyou.session-lost', 'session-lost')],
      ['beadweaver.epics', row('epic', '', { epic: true })],
      ['beadweaver.epics', row('bead', 'waiting')],
      ['beadweaver.epics', row('queue.bead', 'ready')],
      ['beadweaver.epics', row('bead.deferred', 'deferred')],
      ['beadweaver.activeBeads', row('bead.landed', '')],
    ]) {
      assert.ok(offeredOn(view, item), `${view} ${item}`);
    }
  });

  test('group rows (epic bands, No epic, status groups, dependency groups) and the guard-friction row do not: they carry no bead facts', () => {
    assert.ok(!offeredOn('beadweaver.epics', 'epicBand'));
    assert.ok(!offeredOn('beadweaver.epics', 'noEpic'));
    assert.ok(!offeredOn('beadweaver.activeBeads', 'statusGroup'), 'a lifecycle or first-move group header (bw-nzzt.2)');
    assert.ok(!offeredOn('beadweaver.epics', 'dependencyGroup'));
    assert.ok(!offeredOn('beadweaver.activeBeads', 'needsyou.guard-friction'));
  });
});

suite('package.json: All Issues filter buttons (bw-nzzt.4 AC3)', () => {
  const titleBar: { command: string; when: string; group?: string }[] = manifest.contributes.menus['view/title'] ?? [];
  const declared = new Set((manifest.contributes.commands as { command: string }[]).map((c) => c.command));

  test('Filter by Status/Type/Text are title-bar buttons on All Issues, declared with an icon', () => {
    for (const command of ['beadweaver.filterIssuesByStatus', 'beadweaver.filterIssuesByType', 'beadweaver.filterIssuesByText']) {
      const entry = titleBar.find((e) => e.command === command);
      assert.ok(entry, `${command} is in view/title`);
      assert.strictEqual(entry!.when, 'view == beadweaver.epics');
      assert.match(entry!.group ?? '', /^navigation@/);
      assert.ok(declared.has(command), `${command} is declared`);
    }
  });

  test('Clear filters is a title-bar button on All Issues, shown while a filter is active', () => {
    const entry = titleBar.find((e) => e.command === 'beadweaver.clearIssueFilters');
    assert.ok(entry, 'beadweaver.clearIssueFilters is in view/title');
    assert.strictEqual(entry!.when, `view == beadweaver.epics && ${ISSUE_FILTER_ACTIVE_CONTEXT}`);
    assert.match(entry!.group ?? '', /^navigation@/);
    const command = (manifest.contributes.commands as { command: string; title: string; icon?: string }[]).find((c) => c.command === 'beadweaver.clearIssueFilters');
    assert.ok(command && command.icon, 'declared with an icon');
    assert.match(command!.title, /Clear Bead Filters/);
  });
});

suite('the bead a command is invoked on', () => {
  test('is read from a bare id, a webview context, a dispatch tree node or an Issues tree node', () => {
    assert.strictEqual(idOf('bw-a'), 'bw-a');
    assert.strictEqual(idOf({ id: 'bw-b', beadState: 'ready' }), 'bw-b');
    assert.strictEqual(idOf({ issue: { id: 'bw-c' } }), 'bw-c');
    assert.strictEqual(idOf({ issue: undefined } as never), undefined);
    assert.strictEqual(idOf(undefined), undefined);
  });
});

suite('package.json: right-click menus in the tree views (not just inline icons)', () => {
  const entries: { command: string; when: string; group?: string }[] = manifest.contributes.menus['view/item/context'] ?? [];
  const rightClick = (command: string) => entries.filter((e) => e.command === command && !(e.group ?? '').startsWith('inline'));

  test('every bead action a webview menu offers is also on a tree row', () => {
    for (const command of ['beadweaver.openBead', 'beadweaver.launchBead', 'beadweaver.startSessionBead', 'beadweaver.stopBead', 'beadweaver.relaunchBead', 'beadweaver.setAsideBead', 'beadweaver.showSessionBead', 'beadweaver.verifyNowBead', 'beadweaver.mergeBead', 'beadweaver.mergeReviewBead']) {
      assert.ok(rightClick(command).length > 0, `${command} has no right-click entry in view/item/context`);
    }
  });
});

// bw-cmmw: a tree row's verbs follow its bead's facts (state and flags), not its row kind, so the same bead offers the
// same verbs in Active Beads, All Issues and the graph. These are bw-rdcs.8's, bw-xuxj's and bw-wvfh's checks restated
// on rows that carry those facts; the per-state equality itself is actionCatalogue.test.ts's sidebar parity suite.
suite('package.json: the session verbs in the trees (bw-rdcs.8), keyed on the bead\'s facts (bw-cmmw)', () => {
  const offeredOn = (command: string, view: string, viewItem: string): boolean => treeOffers(command, view, viewItem);
  const AB = 'beadweaver.activeBeads';

  test('Sling is on a ready or waiting bead in either tree, never on a gated or deferred one (bw-vddu)', () => {
    for (const view of [AB, 'beadweaver.epics']) {
      assert.ok(offeredOn('beadweaver.launchBead', view, row('bead', 'ready')), `${view} ready`);
      assert.ok(offeredOn('beadweaver.launchBead', view, row('bead', 'waiting')), `${view} waiting`);
      for (const state of ['gated', 'deferred', 'queued', 'in-session']) {
        assert.ok(!offeredOn('beadweaver.launchBead', view, row('bead', state)), `${view} ${state}`);
      }
    }
  });

  test('Show Session is on every bead waiting on you and every bead with a session, in either tree; never on one without (bw-eptd.7)', () => {
    for (const state of ['needs-input', 'failed', 'awaiting-merge', 'in-session', 'session-lost', 'retrying']) {
      assert.ok(offeredOn('beadweaver.showSessionBead', AB, row(`needsyou.${state}`, state)), state);
      assert.ok(offeredOn('beadweaver.showSessionBead', 'beadweaver.epics', row('bead', state)), state);
    }
    for (const state of ['ready', 'waiting', 'outside', 'queued']) {
      assert.ok(!offeredOn('beadweaver.showSessionBead', AB, row('bead', state)), state);
    }
  });

  test('Merge and Verify now are on every bead waiting on you; Merge… (the decision screen) only on an awaiting-merge one (bw-eptd.7)', () => {
    for (const [kind, state] of [['needsyou.awaiting-merge', 'awaiting-merge'], ['needsyou.failed', 'failed'], ['needsyou.needs-input', 'needs-input']]) {
      assert.ok(offeredOn('beadweaver.mergeBead', AB, row(kind, state)), `merge ${state}`);
      assert.ok(offeredOn('beadweaver.verifyNowBead', AB, row(kind, state)), `verify ${state}`);
    }
    assert.ok(offeredOn('beadweaver.mergeReviewBead', AB, row('needsyou.awaiting-merge', 'awaiting-merge')));
    for (const [kind, state] of [['needsyou.failed', 'failed'], ['session.yours', 'yours'], ['session.merging', 'merging'], ['needsyou.needs-input', 'needs-input']]) {
      assert.ok(!offeredOn('beadweaver.mergeReviewBead', AB, row(kind, state)), `Merge… ${kind}`);
    }
    for (const [kind, state] of [['session.yours', 'yours'], ['session.merging', 'merging'], ['queue.bead', 'ready']]) {
      assert.ok(!offeredOn('beadweaver.mergeBead', AB, row(kind, state)), `merge ${kind}`);
    }
  });

  test('Merge, Merge… and Show Session are offered on the row the Active Beads pane actually builds under Ready to merge (bw-wvfh)', () => {
    const m = deriveDispatch({ issues: [issue('bw-rtm', { status: 'in_progress', labels: ['dispatch-needs-merge'] })], liveSessions: new Set(), now: 0 }, { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 });
    const node = activeBeadsNeedsYouRows(m).find((c) => c.id === 'bw-rtm')!;
    const viewItem = `${node.contextValue}${treeMenuSuffix(menuFactsOf(m.items.find((i) => i.id === 'bw-rtm')))}`;
    for (const command of ['beadweaver.mergeBead', 'beadweaver.mergeReviewBead', 'beadweaver.showSessionBead']) {
      assert.ok(offeredOn(command, AB, viewItem), `${command} on ${viewItem}`);
    }
  });

  test('View output (bw-eekp) is on in-session, retrying and session-lost beads, never on one with nothing to watch', () => {
    for (const state of ['in-session', 'retrying', 'session-lost']) {
      assert.ok(offeredOn('beadweaver.viewOutputBead', AB, row('x', state)), state);
    }
    for (const state of ['awaiting-merge', 'outside']) {
      assert.ok(!offeredOn('beadweaver.viewOutputBead', AB, row('x', state)), state);
    }
  });

  test('Relaunch is only for a session-lost bead (bw-xuxj)', () => {
    assert.ok(offeredOn('beadweaver.relaunchBead', AB, row('needsyou.session-lost', 'session-lost')));
    assert.ok(!offeredOn('beadweaver.relaunchBead', AB, row('needsyou.needs-input', 'needs-input')));
    assert.ok(!offeredOn('beadweaver.relaunchBead', AB, row('needsyou.ended-no-handoff-retrying', 'retrying', { ended: true })));
  });

  test('Set aside and Relaunch are on a stopped in-session bead, inline and in the right-click menu, never on a working one (bw-cymg)', () => {
    const stopped = row('needsyou.session-waiting', 'in-session', { stopped: true });
    const working = row('session.in-session', 'in-session');
    const waiting = row('needsyou.session-waiting', 'in-session');
    for (const command of ['beadweaver.setAsideBead', 'beadweaver.relaunchBead']) {
      assert.ok(offeredOn(command, AB, stopped), `${command} right-click`);
      assert.ok(!offeredOn(command, AB, working), `${command} working`);
      assert.ok(!offeredOn(command, AB, waiting), `${command} a session asking a question`);
      const inline: { command: string; when: string; group?: string }[] = manifest.contributes.menus['view/item/context'].filter((e: { command: string; group?: string }) => e.command === command && (e.group ?? '').startsWith('inline'));
      assert.ok(inline.some((e) => treeHolds(e.when, AB, stopped)), `${command} inline`);
      assert.ok(!inline.some((e) => treeHolds(e.when, AB, working)), `${command} inline, working`);
      const graph: { command: string; when: string }[] = manifest.contributes.menus['webview/context'];
      assert.ok(graph.some((e) => e.command === command && e.when.includes('beadStopped')), `${command} webview menu`);
    }
  });

  test('Stop (bw-vbvr) is on every In-session bead (terminal or not, stalled or not), never elsewhere', () => {
    assert.ok(offeredOn('beadweaver.stopBead', AB, row('session.in-session', 'in-session')));
    assert.ok(offeredOn('beadweaver.stopBead', AB, row('session.in-session-terminal', 'in-session', { terminal: true })));
    assert.ok(offeredOn('beadweaver.stopBead', AB, row('needsyou.stalled', 'in-session', { stalled: true })));
    assert.ok(!offeredOn('beadweaver.stopBead', AB, row('needsyou.session-lost', 'session-lost')));
    assert.ok(!offeredOn('beadweaver.stopBead', AB, row('needsyou.failed', 'failed')));
  });
});

suite('package.json: Set aside… in the trees (bw-rdcs.9; Take over and Hand back to system gone, bw-eptd.6)', () => {
  const AB = 'beadweaver.activeBeads';
  const offeredOn = (command: string, view: string, viewItem: string): boolean => treeOffers(command, view, viewItem);

  test('Set aside… replaces Hand Back: on the beads waiting on the human, never on a live session, and no handBackBead command remains', () => {
    for (const state of ['session-lost', 'needs-input', 'failed', 'awaiting-merge', 'yours', 'runner-offline']) {
      assert.ok(offeredOn('beadweaver.setAsideBead', AB, row('x', state)), state);
    }
    assert.ok(!offeredOn('beadweaver.setAsideBead', AB, row('session.in-session', 'in-session')));
    assert.ok(!offeredOn('beadweaver.setAsideBead', AB, row('session.outside', 'outside')));
    assert.ok(!offeredOn('beadweaver.setAsideBead', AB, row('needsyou.gate-label', 'gated')));
    const everywhere = JSON.stringify(manifest.contributes);
    assert.ok(!everywhere.includes('handBackBead'), 'the old Hand Back command is gone from the manifest');
  });

  test('a manual claim (session.yours-manual, bw-vsnu) gets Set aside', () => {
    const manual = row('session.yours-manual', 'yours', { manual: true });
    assert.ok(offeredOn('beadweaver.setAsideBead', AB, manual));
    assert.ok(offeredOn('beadweaver.setAsideBead', AB, row('needsyou.session-dead', 'yours', { manual: true })), 'a session-dead Needs You row');
  });

  test('Confirm Already Merged… is reachable from a failed (or agent-blocked) bead, nowhere else (bw-buqh; no dispatch-human since bw-eptd.6)', () => {
    for (const kind of ['needsyou.failed', 'needsyou.blocked']) {
      assert.ok(offeredOn('beadweaver.confirmAlreadyMergedBead', AB, row(kind, 'failed')), kind);
    }
    assert.ok(!offeredOn('beadweaver.confirmAlreadyMergedBead', AB, row('session.yours', 'yours')));
    assert.ok(!offeredOn('beadweaver.confirmAlreadyMergedBead', AB, row('needsyou.awaiting-merge', 'awaiting-merge')));
  });

  test('Confirm Merged… is reachable only from a merged-unverified bead (bw-jvwf)', () => {
    assert.ok(offeredOn('beadweaver.confirmMergedUnverifiedBead', AB, row('needsyou.merged-unverified', '', { mergedUnverified: true })));
    for (const state of ['failed', 'awaiting-merge', 'needs-input', 'yours']) {
      assert.ok(!offeredOn('beadweaver.confirmMergedUnverifiedBead', AB, row('x', state)), state);
    }
  });
});

suite('Verify now and the ended-without-a-handoff verbs (bw-rzuv.3)', () => {
  const on = (command: string, viewItem: string) => treeOffers(command, 'beadweaver.activeBeads', viewItem, true);
  const kindsOf =(item: Pick<DispatchItem, 'state'> & { endedNoHandoff?: boolean }) => verbsOf(item).map((a) => a.kind);

  test('a session-lost bead gets Relaunch, Show Session, Verify now and Set aside, offered by the reconciler or not (bw-eptd.11)', () => {
    assert.deepStrictEqual(kindsOf({ state: 'session-lost', endedNoHandoff: true }), ['relaunch', 'showSession', 'verifyNow', 'setAside', 'hold']);
    assert.deepStrictEqual(kindsOf({ state: 'session-lost' }), ['relaunch', 'showSession', 'verifyNow', 'setAside', 'hold']);
  });

  test('a dead retrying bead gets Show Session, Verify now and Set aside but never Relaunch; a retrying bead not offered keeps Show Session and Verify now', () => {
    assert.deepStrictEqual(kindsOf({ state: 'retrying', endedNoHandoff: true }), ['showSession', 'verifyNow', 'setAside', 'hold']);
    assert.deepStrictEqual(kindsOf({ state: 'retrying' }), ['showSession', 'verifyNow', 'hold']);
  });

  test('AC1 (bw-eptd.11): Verify now is one VERB_TABLE row on every open state, so the webview menu, every sidebar row and the inspector offer it whatever the label', () => {
    assert.ok(VERB_TABLE.some((v) => v.kind === 'verifyNow' && v.command === 'beadweaver.verifyNowBead'));
    for (const state of STATES.filter((s) => s !== 'cleanup-pending')) {
      assert.ok(menuFor(state).some((m) => m.command === 'beadweaver.verifyNowBead'), `graph menu: ${state}`);
      assert.ok(on('beadweaver.verifyNowBead', `bead${treeMenuSuffix({ ...menuFactsOf(undefined), state })}`), `sidebar row: ${state}`);
      const inspector = actionsOf({ id: 'bw-a', title: 't', state, gates: [], unmet: [], gateLabels: [], opens: [] } as unknown as DispatchItem);
      assert.ok(inspector.some((a) => a.kind === 'verifyNow'), `inspector: ${state}`);
    }
    assert.ok(!menuFor('cleanup-pending').some((m) => m.command === 'beadweaver.verifyNowBead'), 'a closed bead is not offered it');
    assert.ok(!menuFor('retrying').some((m) => m.command === 'beadweaver.setAsideBead'), 'Set aside on a retrying bead is only for an ended one');
  });

  const item = (over: Partial<DispatchItem>): DispatchItem => ({ id: 'bw-a', title: 't', state: 'retrying', endedNoHandoff: true, gates: [], unmet: [], gateLabels: [], opens: [], ...over }) as unknown as DispatchItem;

  test('the inspector shows the ended verbs plus Hold for a dead retrying bead, and only Verify now for one that is not ended (Hold left out: the pre-existing retrying asymmetry, bw-eptd.5)', () => {
    assert.deepStrictEqual(actionsOf(item({})).map((a) => a.label), ['Show Session', 'Verify now', 'Set aside…', 'Hold']);
    assert.deepStrictEqual(actionsOf(item({ endedNoHandoff: false })).map((a) => a.label), ['Verify now']);
  });
  /** The three ended-without-a-handoff Needs You rows, each with the facts of the bead it is (bw-cmmw). */
  const ENDED = row('needsyou.ended-no-handoff', 'session-lost', { ended: true });
  const ENDED_RETRYING = row('needsyou.ended-no-handoff-retrying', 'retrying', { ended: true });
  const ENDED_IN_SESSION = row('needsyou.ended-no-handoff-in-session', 'in-session', { ended: true });

  test('package.json: the Needs You rows offer the verbs, Relaunch only on a running one', () => {
    for (const r of [ENDED, ENDED_RETRYING]) {
      assert.ok(on('beadweaver.verifyNowBead', r), `verify ${r}`);
      assert.ok(on('beadweaver.showSessionBead', r), `show session ${r}`);
      assert.ok(on('beadweaver.setAsideBead', r), `set aside ${r}`);
    }
    assert.ok(on('beadweaver.relaunchBead', ENDED));
    assert.ok(!on('beadweaver.relaunchBead', ENDED_RETRYING));
    assert.ok(on('beadweaver.verifyNowBead', row('needsyou.session-lost', 'session-lost')), 'bw-eptd.11: every open bead');
    assert.ok(on('beadweaver.openBead', row('needsyou.label-conflict', 'in-session', { labelConflict: true })), 'Open details');
    assert.ok(manifest.contributes.commands.some((c: { command: string }) => c.command === 'beadweaver.verifyNowBead'));
  });

  test('an in-session bead gets Verify now beside Stop and Show Session, stalled with no live session (bw-zsxw) or live (bw-eptd.11: it then says the session is working)', () => {
    assert.deepStrictEqual(kindsOf({ state: 'in-session', endedNoHandoff: true }), ['stop', 'showSession', 'verifyNow', 'hold']);
    assert.deepStrictEqual(kindsOf({ state: 'in-session' }), ['stop', 'showSession', 'verifyNow', 'hold']);
  });

  test('the inspector shows Verify now for an in-session bead beside Stop, View output and Show Session, dead or live', () => {
    const inSession = (over: Partial<DispatchItem>): DispatchItem =>
      ({ id: 'bw-a', title: 't', state: 'in-session', gates: [], unmet: [], gateLabels: [], opens: [], ...over }) as unknown as DispatchItem;
    assert.deepStrictEqual(actionsOf(inSession({ endedNoHandoff: true })).map((a) => a.label), ['Stop', 'View output', 'Show Session', 'Verify now', 'Hold']);
    assert.deepStrictEqual(actionsOf(inSession({ endedNoHandoff: false })).map((a) => a.label), ['Stop', 'View output', 'Show Session', 'Verify now', 'Hold']);
  });

  test('package.json: a stalled, dead in-session row gets Verify now and keeps Stop, View output and Show Session, but not Relaunch (bw-zsxw)', () => {
    const r = ENDED_IN_SESSION;
    assert.ok(on('beadweaver.verifyNowBead', r), 'verify');
    assert.ok(on('beadweaver.stopBead', r), 'stop');
    assert.ok(on('beadweaver.viewOutputBead', r), 'view output');
    assert.ok(on('beadweaver.showSessionBead', r), 'show session');
    assert.ok(!on('beadweaver.relaunchBead', r), 'relaunch');
    assert.ok(!on('beadweaver.setAsideBead', r), 'set aside');
  });

  // bw-bzdf: a fresh handoff since the last verify is owed a verify (`verifyOwed`, reconcile.ts) whatever its label. A bead
  // waiting on you is offered Verify now with or without one since bw-eptd.7: it re-checks the handoff as it stands.
  const waiting = (handoffAt: string): Issue =>
    issue('bw-w', {
      status: 'in_progress',
      labels: ['dispatch-waiting'],
      metadata: { git_worktree_path: '/w/bw-w', waiting_reason: 'conflict', handoff_at: handoffAt, verify: JSON.stringify({ ok: false, at: '2026-10-24T20:18:35Z' }) },
    });
  const AB = 'beadweaver.activeBeads';
  const derived = (i: Issue) => deriveDispatch({ issues: [i], liveSessions: new Set(), now: Date.parse('2026-10-24T21:00:00Z') }, { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 });
  const sidebarRow = (i: Issue): string => {
    const m = derived(i);
    const node = needsYouNodes(m).flatMap((n) => (n.kind === 'group' ? n.children : [])).find((n) => n.id === i.id)!;
    return `${node.contextValue}${treeMenuSuffix(menuFactsOf(m.items.find((x) => x.id === i.id)))}`;
  };

  test('a dispatch-waiting bead gets Verify now in the inspector and the sidebar, its handoff fresh or not (bw-bzdf, bw-eptd.7)', () => {
    for (const i of [waiting('2026-10-24T20:27:49Z'), waiting('2026-10-24T20:00:00Z')]) {
      const labels = actionsOf(derived(i).items[0]).map((a) => a.label);
      assert.ok(labels.includes('Verify now'), labels.join());
      assert.ok(treeOffers('beadweaver.verifyNowBead', AB, sidebarRow(i)), sidebarRow(i));
    }
  });

  test('a dead retrying bead owed a verify (a fresh handoff) is offered Verify now in the inspector though the reconciler does not flag it ended (bw-bzdf)', () => {
    assert.ok(actionsOf(item({ endedNoHandoff: false, verifyOwed: true })).map((a) => a.label).includes('Verify now'));
  });

  test('AC1: the row tooltip and the palette picker say what Verify now would do, in the words its notification uses (bw-eptd.11)', () => {
    const m = derived(issue('bw-n', {}));
    const hint = m.items[0].verifyNowHint ?? '';
    assert.match(hint, /^Verify now: bw-n was never dispatched/);
    assert.deepStrictEqual(commandCandidates(m, 'verifyNow').map(pickItem).map((p) => [p.id, p.detail]), [['bw-n', hint]]);
    assert.match(derived(waiting('2026-10-24T20:00:00Z')).items[0].verifyNowHint ?? '', /re-checks its current handoff and branch, with no session/);
  });

  test('Verify now with nothing to pick says there is no open bead (bw-eptd.11: every open bead is a candidate)', () => {
    assert.strictEqual(NOTHING.verifyNow, 'No open bead to verify.');
  });
});

suite('an In-session bead: Stop, Show Session, Hold and View output, and no Attach (bw-eptd.6; Show Session, bw-eptd.7)', () => {
  const kindsOf = (terminal?: boolean) => verbsOf({ state: 'in-session', ...(terminal === undefined ? {} : { terminal }) }).map((a) => a.kind);
  const item = (terminal: boolean): DispatchItem => ({ id: 'bw-a', title: 't', state: 'in-session', terminal, dependencies: [], gates: [], unmet: [], gateLabels: [], opens: [] }) as unknown as DispatchItem;

  test('Stop (bw-vbvr), Show Session and Hold are offered whether or not a terminal is registered (Verify now too, bw-eptd.11)', () => {
    assert.deepStrictEqual(kindsOf(true), ['stop', 'showSession', 'verifyNow', 'hold']);
    assert.deepStrictEqual(kindsOf(false), ['stop', 'showSession', 'verifyNow', 'hold']);
    assert.deepStrictEqual(kindsOf(), ['stop', 'showSession', 'verifyNow', 'hold']);
  });

  test('the inspector shows Stop, View output, Show Session and Hold with or without a terminal (Verify now too, bw-eptd.11)', () => {
    assert.deepStrictEqual(actionsOf(item(true)).map((a) => a.label), ['Stop', 'View output', 'Show Session', 'Verify now', 'Hold']);
    assert.deepStrictEqual(actionsOf(item(false)).map((a) => a.label), ['Stop', 'View output', 'Show Session', 'Verify now', 'Hold']);
    assert.strictEqual(beadContext('bw-a', 'in-session', undefined, true).beadTerminal, true);
  });

  test('the Active Beads row of a bead with a terminal is session.in-session-terminal; the package.json menus offer it Stop, Show Session and View output but not Set aside', () => {
    const base = { issues: [{ id: 'bw-t', title: 't', status: 'in_progress', priority: 2, issueType: 'task', labels: ['dispatch-running'], dependencies: [] }], now: Date.now() } as never;
    const nodes = (terminalSessions: string[]) => allBeadNodes(deriveDispatch({ ...(base as object), liveSessions: new Set(['bw-t']), terminalSessions: new Set(terminalSessions) } as never, { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 }));
    assert.strictEqual(nodes(['bw-t'])[0].contextValue, 'session.in-session-terminal');
    assert.strictEqual(nodes([])[0].contextValue, 'session.in-session');
    const on = (command: string, viewItem: string) => treeOffers(command, 'beadweaver.activeBeads', viewItem);
    const withTerminal = row('session.in-session-terminal', 'in-session', { terminal: true });
    const background = row('session.in-session', 'in-session');
    assert.ok(on('beadweaver.viewOutputBead', withTerminal));
    assert.ok(!on('beadweaver.setAsideBead', withTerminal));
    assert.ok(on('beadweaver.showSessionBead', withTerminal));
    assert.ok(on('beadweaver.stopBead', withTerminal));
    assert.ok(on('beadweaver.stopBead', background));
  });
});

suite('bindSessionShown (bw-mzcx): the webview menus read beadweaver.sessionShown', () => {
  test('sets the key to the shown bead ids now and on every model change, and to none with no model', () => {
    const calls: [string, unknown][] = [];
    const listeners: (() => void)[] = [];
    const store: { model: { items: Pick<DispatchItem, 'id' | 'sessionShown'>[] } | undefined; onDidChange(cb: () => void): void } = {
      model: { items: [{ id: 'bw-a', sessionShown: true }, { id: 'bw-b', sessionShown: false }] },
      onDidChange: (cb) => void listeners.push(cb),
    };
    bindSessionShown(store, (key, value) => void calls.push([key, value]));
    assert.deepStrictEqual(calls, [['beadweaver.sessionShown', ['bw-a']]]);
    store.model = { items: [{ id: 'bw-a', sessionShown: false }, { id: 'bw-b', sessionShown: true }] };
    listeners.forEach((cb) => cb());
    store.model = undefined;
    listeners.forEach((cb) => cb());
    assert.deepStrictEqual(calls.slice(1), [['beadweaver.sessionShown', ['bw-b']], ['beadweaver.sessionShown', []]]);
  });
});

suite('bindLabelConflict (bw-eazq.2): the webview menus read beadweaver.labelConflictIds', () => {
  test('sets the key to the ids with a labelConflict now and on every model change, and to none with no model', () => {
    const calls: [string, unknown][] = [];
    const listeners: (() => void)[] = [];
    const store: { model: { items: Pick<DispatchItem, 'id' | 'labelConflict'>[] } | undefined; onDidChange(cb: () => void): void } = {
      model: { items: [{ id: 'bw-a', labelConflict: ['dispatch-failed', 'dispatch-human'] }, { id: 'bw-b', labelConflict: undefined }] },
      onDidChange: (cb) => void listeners.push(cb),
    };
    bindLabelConflict(store, (key, value) => void calls.push([key, value]));
    assert.deepStrictEqual(calls, [['beadweaver.labelConflictIds', ['bw-a']]]);
    store.model = { items: [{ id: 'bw-a', labelConflict: undefined }, { id: 'bw-b', labelConflict: ['x', 'y'] }] };
    listeners.forEach((cb) => cb());
    store.model = undefined;
    listeners.forEach((cb) => cb());
    assert.deepStrictEqual(calls.slice(1), [['beadweaver.labelConflictIds', ['bw-b']], ['beadweaver.labelConflictIds', []]]);
  });
});

suite('bindMergedUnverified (bw-eazq.2): the webview menus read beadweaver.mergedUnverifiedIds', () => {
  test('sets the key to the mergedUnverified ids now and on every model change, and to none with no model', () => {
    const calls: [string, unknown][] = [];
    const listeners: (() => void)[] = [];
    const store: { model: { items: Pick<DispatchItem, 'id' | 'mergedUnverified'>[] } | undefined; onDidChange(cb: () => void): void } = {
      model: { items: [{ id: 'bw-a', mergedUnverified: true }, { id: 'bw-b', mergedUnverified: false }] },
      onDidChange: (cb) => void listeners.push(cb),
    };
    bindMergedUnverified(store, (key, value) => void calls.push([key, value]));
    assert.deepStrictEqual(calls, [['beadweaver.mergedUnverifiedIds', ['bw-a']]]);
    store.model = { items: [{ id: 'bw-a', mergedUnverified: false }, { id: 'bw-b', mergedUnverified: true }] };
    listeners.forEach((cb) => cb());
    store.model = undefined;
    listeners.forEach((cb) => cb());
    assert.deepStrictEqual(calls.slice(1), [['beadweaver.mergedUnverifiedIds', ['bw-b']], ['beadweaver.mergedUnverifiedIds', []]]);
  });
});

suite('bindAsking (bw-eazq.2): the webview menus read beadweaver.askingIds', () => {
  test('sets the key to the deduped asking bead ids now and on every change, and to none with no pending asks', () => {
    const calls: [string, unknown][] = [];
    const listeners: (() => void)[] = [];
    let pending: { beadId: string }[] = [{ beadId: 'bw-a', toolUseId: 't1' } as { beadId: string }, { beadId: 'bw-a', toolUseId: 't2' } as { beadId: string }];
    const source = { pending: () => pending, onDidChange: (cb: () => void) => void listeners.push(cb) };
    bindAsking(source, (key, value) => void calls.push([key, value]));
    assert.deepStrictEqual(calls, [['beadweaver.askingIds', ['bw-a']]]);
    pending = [];
    listeners.forEach((cb) => cb());
    assert.deepStrictEqual(calls.slice(1), [['beadweaver.askingIds', []]]);
  });
});

suite('All Issues closed rows: context value (bw-vrtg)', () => {
  const view = 'beadweaver.epics';
  const model = deriveDispatch({ issues: [issue('bw-open')], now: new Date('2026-10-01T00:00:00Z').getTime() } as never, { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 });

  test('a closed row\'s context value offers Reopen and not Close, and an open row the reverse', () => {
    const closed = rowContextValue(model, { id: 'bw-gone', contextValue: 'bead.closed' }, new Set());
    const open = rowContextValue(model, { id: 'bw-open', contextValue: 'bead' }, new Set());
    assert.ok(treeOffers('beadweaver.reopenIssue', view, closed), `reopen on ${closed}`);
    assert.ok(!treeOffers('beadweaver.closeIssue', view, closed), `no close on ${closed}`);
    assert.ok(treeOffers('beadweaver.closeIssue', view, open), `close on ${open}`);
    assert.ok(!treeOffers('beadweaver.reopenIssue', view, open), `no reopen on ${open}`);
  });

  test('an epic row\'s context value (no dispatch item either) is not a closed one: Close, not Reopen', () => {
    const epic = rowContextValue(model, { id: 'bw-epic', contextValue: 'epic' }, new Set(), true);
    assert.ok(treeOffers('beadweaver.closeIssue', view, epic) && !treeOffers('beadweaver.reopenIssue', view, epic), epic);
  });
});

suite('Relaunch on a waiting bead whose recorded session never started (bw-jrmm AC3)', () => {
  const AB = 'beadweaver.activeBeads';
  const RELAUNCH = 'beadweaver.relaunchBead';
  const waitingFailed = (): Issue =>
    issue('bw-w', {
      status: 'in_progress',
      labels: ['dispatch-waiting'],
      metadata: { dispatch_sling: '2026-11-17T23:43:46Z', dispatch_session: 'd152ec25-81e5-4c98-ac70-e5f65a6abc3a', git_worktree_path: '/w/bw-w', waiting_reason: 'checks-failed' },
    });
  const derive = (neverStarted: string[]) =>
    deriveDispatch({ issues: [waitingFailed()], liveSessions: new Set(), neverStarted: new Set(neverStarted), now: Date.parse('2026-11-17T21:00:00Z') }, { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 });

  test('the model flags it only when the snapshot says its session never started', () => {
    assert.strictEqual(derive(['bw-w']).items[0].state, 'failed');
    assert.strictEqual(derive(['bw-w']).items[0].neverStarted, true);
    assert.strictEqual(derive([]).items[0].neverStarted, false);
  });

  test('the inspector, the webview menu, the sidebar menu and the command picker all offer Relaunch for it, and none for a waiting bead whose session started', () => {
    for (const [flagged, offered] of [[true, true], [false, false]] as const) {
      const m = derive(flagged ? ['bw-w'] : []);
      const item = m.items[0];
      assert.strictEqual(actionsOf(item).some((a) => a.kind === 'relaunch'), offered, `inspector, flagged=${flagged}`);
      assert.strictEqual(menuFor(item.state, true, false, false, false, false, false, false, false, false, false, false, item.neverStarted).some((m2) => m2.command === RELAUNCH), offered, `webview menu, flagged=${flagged}`);
      const facts = menuFactsOf(item);
      assert.strictEqual(facts.neverStarted, flagged);
      assert.strictEqual(treeOffers(RELAUNCH, AB, `needsyou.failed${treeMenuSuffix(facts)}`), offered, `sidebar menu, flagged=${flagged}`);
      assert.strictEqual(treeOffers(RELAUNCH, AB, `needsyou.failed${treeMenuSuffix(facts)}`, true), offered, `sidebar inline, flagged=${flagged}`);
      assert.strictEqual(commandCandidates(m, 'relaunch').some((n) => n.id === 'bw-w'), offered, `command picker, flagged=${flagged}`);
    }
  });

  test('the webview menu clause in package.json holds for the waiting states with beadNeverStarted, and not without it', () => {
    const entries: { command: string; when: string }[] = manifest.contributes.menus['webview/context'];
    const when = entries.find((e) => e.command === RELAUNCH)!.when;
    const holds = (state: string, neverStarted: boolean): boolean => {
      const expr = when
        .replace(/webviewId =~ \/.*?\/(?= &&)/, 'true')
        .replace(/webviewSection == 'bead'/, 'true')
        .replace(/beadState =~ \/(.+?)\/(?=[\s)]|$)/g, (_m, re: string) => String(new RegExp(re).test(state)))
        .replace(/\bbeadNeverStarted\b/g, String(neverStarted))
        .replace(/\bbeadStopped\b/g, 'false');
      return Function(`return (${expr})`)() as boolean;
    };
    for (const state of ['needs-input', 'failed']) {
      assert.ok(holds(state, true), `${state} with a session that never started`);
      assert.ok(!holds(state, false), `${state} otherwise`);
    }
    assert.ok(holds('session-lost', false));
    assert.ok(!holds('in-session', true) && !holds('ready', true) && !holds('awaiting-merge', true), 'a Ready to merge bead has a handoff, so its session started');
  });
});
