import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue } from '../../../backend/types';
import { STATES } from '../../../dispatch/model/dispatch';
import { BEAD_MENU, MenuFacts, VERB_TABLE, beadContext, bindAsking, bindLabelConflict, bindMergedUnverified, bindSessionShown, contextAttr, menuFactsOf, menuFor, treeMenuSuffix } from '../../../views/beadContext';
import { renderBeadPanel } from '../../../views/beadPanelHtml';
import { idOf } from '../../../views/dispatchCommands';
import { actionsOf, verbsOf } from '../../../views/dispatchPanelModel';
import { activeBeadsNodes, allBeadNodes, CONNECT_STATES } from '../../../views/dispatchTreeModel';
import { ISSUE_FILTER_ACTIVE_CONTEXT } from '../../../views/dispatchTrees';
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

  test('VERB_TABLE itself is the whole story: every BEAD_MENU item with states is in it, except the draft-only approveDraft, the bespoke viewOutputBead (bw-eekp), the deferred-only undeferIssue (bw-eazq.3), confirmAlreadyMergedBead/viewSessionLog/viewVerifyLog (bw-eazq.2, not inspector buttons) and Show/Hide session (bw-eptd.2, menu-only)', () => {
    const bespoke = [
      'beadweaver.approveDraft',
      'beadweaver.viewOutputBead',
      'beadweaver.undeferIssue',
      'beadweaver.confirmAlreadyMergedBead',
      'beadweaver.viewSessionLog',
      'beadweaver.viewVerifyLog',
      'beadweaver.showSessionBead',
      'beadweaver.hideSessionBead',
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
    // Hold (bw-eptd.5) trails every holdable state's own verbs (HOLDABLE_STATES: every state but cleanup-pending);
    // `undefined` (closed, or not yet read) stays untouched, since menuFor never matches a state-gated item to it.
    // Show session / Hide session (bw-eptd.2) follow, in every state a session can exist in (SESSION_STATES).
    const S = ['showSessionBead', 'hideSessionBead'];
    assert.deepStrictEqual(verbs('ready'), ['launchBead', 'holdBead']);
    // bw-vddu: a waiting (blocked) bead offers Sling too; the launcher queues it behind its blockers (bw-fuzw).
    assert.deepStrictEqual(verbs('waiting'), ['launchBead', 'holdBead']);
    assert.deepStrictEqual(verbs('in-session'), ['stopBead', 'viewOutputBead', 'holdBead', ...S]);
    assert.deepStrictEqual(verbs('session-lost'), ['relaunchBead', 'viewOutputBead', 'connectBead', 'setAsideBead', 'holdBead', ...S]);
    assert.deepStrictEqual(verbs('awaiting-merge'), ['mergeBead', 'mergeReviewBead', 'diffBead', 'sendBackBead', 'takeOverBead', 'connectBead', 'setAsideBead', 'holdBead', ...S]);
    // bw-rdcs.8: an answered bead no longer offers Relaunch; Input needed… resumes the session itself.
    assert.deepStrictEqual(verbs('needs-input'), ['answerQuestion', 'takeOverBead', 'connectBead', 'setAsideBead', 'holdBead', ...S]);
    assert.deepStrictEqual(verbs('failed'), ['viewDecisionBead', 'answerQuestion', 'takeOverBead', 'connectBead', 'setAsideBead', 'holdBead', ...S, 'confirmAlreadyMergedBead', 'viewSessionLog', 'viewVerifyLog']);
    assert.deepStrictEqual(verbs('yours'), ['handBackToSystemBead', 'takeOverBead', 'setAsideBead', 'holdBead', ...S, 'confirmAlreadyMergedBead']);
    assert.deepStrictEqual(verbs('retrying'), ['viewOutputBead', 'connectBead', 'holdBead', ...S]);
    assert.deepStrictEqual(verbs('verifying'), ['holdBead', ...S]);
    assert.deepStrictEqual(verbs('merging'), ['holdBead', ...S]);
    assert.deepStrictEqual(verbs('draft'), ['holdBead', 'approveDraft']);
    for (const s of ['gated', 'deferred', 'outside']) {
      assert.deepStrictEqual(verbs(s), ['holdBead'], String(s));
    }
    assert.deepStrictEqual(verbs(undefined), []);
  });
});

suite('menuFor and beadContext: a manual claim offers no verb certain to refuse or do nothing (bw-vsnu)', () => {
  test('Hand back to system and Take over are hidden for a manual claim; Set aside and Hold remain; a taken-over yours bead is unaffected', () => {
    const verbs = (manual: boolean) => menuFor('yours', false, false, manual).filter((m) => m.group === '1_state').map((m) => m.command.replace('beadweaver.', ''));
    assert.deepStrictEqual(verbs(false), ['handBackToSystemBead', 'takeOverBead', 'setAsideBead', 'holdBead', 'showSessionBead', 'hideSessionBead', 'confirmAlreadyMergedBead']);
    assert.deepStrictEqual(verbs(true), ['setAsideBead', 'holdBead', 'showSessionBead', 'hideSessionBead', 'confirmAlreadyMergedBead']);
  });

  test('a manual claim with a terminal still gets no Take over: hideWhenManual overrides every other match', () => {
    assert.deepStrictEqual(menuFor('yours', false, true, true).map((m) => m.command), menuFor('yours', false, false, true).map((m) => m.command));
  });

  test('beadManual is true in the context only for a manual claim', () => {
    assert.strictEqual(beadContext('bw-a', 'yours', undefined, false, true).beadManual, true);
    assert.strictEqual(beadContext('bw-a', 'yours', undefined, false, false).beadManual, false, 'false when not manual');
    assert.strictEqual(beadContext('bw-a', 'yours').beadManual, false, 'defaults to not manual');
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
      assert.ok(menuFor(s, false, false, false, true).some((m) => m.command === 'beadweaver.slingEpic'), `${s}: epic`);
      assert.ok(!menuFor(s, false, false, false, false).some((m) => m.command === 'beadweaver.slingEpic'), `${s}: not epic`);
    }
    assert.ok(!menuFor(undefined).some((m) => m.command === 'beadweaver.slingEpic'), 'epic defaults to false');
  });

  test('Sling Epic sits in the 1_state group, gated by beadEpic rather than by a state', () => {
    const item = BEAD_MENU.find((m) => m.command === 'beadweaver.slingEpic');
    assert.ok(item, 'beadweaver.slingEpic is in BEAD_MENU');
    assert.strictEqual(item!.group, '1_state');
    assert.strictEqual(item!.epic, true);
    assert.strictEqual(item!.states, undefined);
  });
});

suite("BEAD_MENU in the README's four groups (bw-vczt.7, rev-4 §3), plus 6_manage (bw-eazq.3)", () => {
  const inGroup = (g: string) => BEAD_MENU.filter((m) => m.group === g).map((m) => m.command);
  // Show session / Hide session (bw-eptd.2): menu-only, in every state a session can exist in.
  const SESSION = ['beadweaver.showSessionBead', 'beadweaver.hideSessionBead'];
  const BESPOKE: Record<string, string[]> = {
    'in-session': ['beadweaver.viewOutputBead', ...SESSION],
    'session-lost': ['beadweaver.viewOutputBead', ...SESSION],
    retrying: ['beadweaver.viewOutputBead', ...SESSION],
    verifying: SESSION,
    'needs-input': SESSION,
    'awaiting-merge': SESSION,
    merging: SESSION,
    draft: ['beadweaver.approveDraft'],
    // bw-eazq.2: not inspector buttons (no VERB_TABLE entry), state-gated like the others above.
    failed: ['beadweaver.confirmAlreadyMergedBead', 'beadweaver.viewSessionLog', 'beadweaver.viewVerifyLog', ...SESSION],
    yours: ['beadweaver.confirmAlreadyMergedBead', ...SESSION],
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
    assert.deepStrictEqual(inGroup('6_manage'), ['beadweaver.closeIssue', 'beadweaver.undeferIssue', 'beadweaver.newChildBead', 'beadweaver.deleteIssue']);
  });

  test('for every state in the verb table: exactly its verbs (plus the bespoke View output and Approve), first verb primary', () => {
    for (const state of STATES) {
      const offered = menuFor(state, true).filter((m) => m.group === '1_state').map((m) => m.command);
      // held defaults false, same as menuFor's own default: an onlyWhenHeld verb (Release hold) is never offered
      // here, so it is excluded the same way `manual`'s default already excludes nothing for hideWhenManual.
      const expected = [...VERB_TABLE.filter((v) => (v.states as readonly string[]).includes(state) && !v.onlyWhenHeld).map((v) => v.command), ...(BESPOKE[state] ?? [])];
      assert.deepStrictEqual([...offered].sort(), expected.sort(), state);
      const primary = inspector(state).filter((c) => offered.includes(c))[0];
      if (primary !== undefined) {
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
      assert.deepStrictEqual(bare.map((k) => k.replace(/[()]/g, '')).filter((k) => !['beadSession', 'beadTerminal', 'beadManual', 'beadEpic', 'beadHeld', 'beadEnded', 'beadStalled'].includes(k.replace('!', ''))), [], `${e.command}: ${e.when}`);
      assert.deepStrictEqual(keys.filter((k) => !['webviewId', 'webviewSection', 'beadState'].includes(k)), [], `${e.command}: ${e.when}`);
      assert.ok(keys.includes('webviewId'), `${e.command}: no webviewId clause in ${e.when}`);
    }
  });

  test('the webviewId clause matches every Beadweaver webview id and no other extension\'s', () => {
    const ids = ['beadweaver.bead', 'beadweaver.dispatch', 'beadweaver.dispatchStrip', 'beadweaver.drafts', 'beadweaver.issuesList', 'beadweaver.planning'];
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
    const when = entries.find((e) => e.command === 'beadweaver.slingEpic')!.when;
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
    assert.match(command!.title, /Clear Issue Filters/);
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
    for (const command of ['beadweaver.openBead', 'beadweaver.launchBead', 'beadweaver.takeOverBead', 'beadweaver.stopBead', 'beadweaver.relaunchBead', 'beadweaver.handBackToSystemBead', 'beadweaver.setAsideBead', 'beadweaver.answerQuestion', 'beadweaver.sendBackBead', 'beadweaver.connectBead', 'beadweaver.mergeBead', 'beadweaver.mergeReviewBead']) {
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

  test('Sling is on a ready or waiting bead in either tree, never on a draft, gated or deferred one (bw-vddu)', () => {
    for (const view of [AB, 'beadweaver.epics']) {
      assert.ok(offeredOn('beadweaver.launchBead', view, row('bead', 'ready')), `${view} ready`);
      assert.ok(offeredOn('beadweaver.launchBead', view, row('bead', 'waiting')), `${view} waiting`);
      for (const state of ['draft', 'gated', 'deferred', 'queued', 'in-session']) {
        assert.ok(!offeredOn('beadweaver.launchBead', view, row('bead', state)), `${view} ${state}`);
      }
    }
  });

  test('Input needed… is on needs-input and failed beads, in either tree', () => {
    for (const state of ['needs-input', 'failed']) {
      assert.ok(offeredOn('beadweaver.answerQuestion', AB, row(`needsyou.${state}`, state)), state);
      assert.ok(offeredOn('beadweaver.answerQuestion', 'beadweaver.epics', row('bead', state)), state);
    }
    assert.ok(!offeredOn('beadweaver.answerQuestion', AB, row('session.in-session', 'in-session')));
  });

  test('Merge, Merge… and Send back… are on an awaiting-merge bead only (bw-rdcs.10, bw-xuxj)', () => {
    for (const command of ['beadweaver.mergeBead', 'beadweaver.mergeReviewBead', 'beadweaver.sendBackBead']) {
      assert.ok(offeredOn(command, AB, row('needsyou.awaiting-merge', 'awaiting-merge')), command);
      for (const [kind, state] of [['needsyou.failed', 'failed'], ['session.yours', 'yours'], ['session.merging', 'merging'], ['needsyou.needs-input', 'needs-input']]) {
        assert.ok(!offeredOn(command, AB, row(kind, state)), `${command} ${kind}`);
      }
      assert.ok(!offeredOn(command, 'beadweaver.epics', row('queue.bead', 'ready')), command);
    }
  });

  test('Merge, Merge… and Send back… are offered on the row the Active Beads pane actually builds under Ready to merge (bw-wvfh)', () => {
    const m = deriveDispatch({ issues: [issue('bw-rtm', { status: 'in_progress', labels: ['dispatch-needs-merge'] })], liveSessions: new Set(), now: 0 }, { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 });
    const node = activeBeadsNodes(m).find((g) => g.activeNode === 'readyToMerge')!.children.find((c) => c.id === 'bw-rtm')!;
    const viewItem = `${node.contextValue}${treeMenuSuffix(menuFactsOf(m.items.find((i) => i.id === 'bw-rtm')))}`;
    for (const command of ['beadweaver.mergeBead', 'beadweaver.mergeReviewBead', 'beadweaver.sendBackBead']) {
      assert.ok(offeredOn(command, AB, viewItem), `${command} on ${viewItem}`);
    }
  });

  test('Connect… is on the beads that have a session to connect to, and on a live stalled one; never on a live background one (bw-jnxr) or outside work', () => {
    for (const state of ['retrying', 'session-lost', 'needs-input', 'failed', 'awaiting-merge']) {
      assert.ok(offeredOn('beadweaver.connectBead', AB, row('x', state)), state);
    }
    assert.ok(offeredOn('beadweaver.connectBead', AB, row('needsyou.stalled', 'in-session', { stalled: true })), 'stalled');
    for (const command of ['beadweaver.takeOverBead', 'beadweaver.connectBead']) {
      assert.ok(!offeredOn(command, AB, row('session.in-session', 'in-session')), command);
    }
    assert.ok(!offeredOn('beadweaver.connectBead', AB, row('session.outside', 'outside')));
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

  test('Stop (bw-vbvr) is on every In-session bead (terminal or not, stalled or not), never elsewhere', () => {
    assert.ok(offeredOn('beadweaver.stopBead', AB, row('session.in-session', 'in-session')));
    assert.ok(offeredOn('beadweaver.stopBead', AB, row('session.in-session-terminal', 'in-session', { terminal: true })));
    assert.ok(offeredOn('beadweaver.stopBead', AB, row('needsyou.stalled', 'in-session', { stalled: true })));
    assert.ok(!offeredOn('beadweaver.stopBead', AB, row('needsyou.session-lost', 'session-lost')));
    assert.ok(!offeredOn('beadweaver.stopBead', AB, row('needsyou.failed', 'failed')));
  });
});

suite('package.json: Connect is grayed out, not hidden, while its session is shown (bw-mzcx)', () => {
  const entries: { command: string; when: string }[] = manifest.contributes.menus['view/item/context'] ?? [];
  const holds = treeHolds;
  /** Every row kind `shownSuffix` can put `.shown` on, with its bead's facts after it (bw-cmmw): a Sessions row in a Connect
   * state, and each Needs You row Connect is on. Of `CONNECT_STATES`, only `retrying` still has a Sessions row (bw-xuxj). */
  const SHOWN_KINDS: [string, string, Partial<MenuFacts>][] = [
    ...CONNECT_STATES.filter((s) => s === 'retrying').map((s): [string, string, Partial<MenuFacts>] => [`session.${s}`, s, {}]),
    ['needsyou.session-lost', 'session-lost', {}],
    ['needsyou.ended-no-handoff', 'session-lost', { ended: true }],
    ['needsyou.ended-no-handoff-retrying', 'retrying', { ended: true }],
    ['needsyou.stalled', 'in-session', { stalled: true }],
    ['needsyou.failed', 'failed', {}],
    ['needsyou.needs-input', 'needs-input', {}],
    ['needsyou.awaiting-merge', 'awaiting-merge', {}],
  ];
  const SHOWN_ROWS: [string, string, string][] = SHOWN_KINDS.map(([kind, state, over]) => {
    const suffix = row('', state, over);
    return ['beadweaver.activeBeads', `${kind}${suffix}`, `${kind}.shown${suffix}`];
  });
  const connect = (manifest.contributes.commands as { command: string; enablement?: string }[]).find((c) => c.command === 'beadweaver.connectBead')!;
  /** The enablement for a context: `viewItem` (a tree row), `id` (a webview bead), and the ids the extension lists in `beadweaver.sessionShown`. */
  const enabled = (ctx: { viewItem?: string; webviewSection?: string; id?: string }, shownIds: string[] = []): boolean => {
    const expr = connect
      .enablement!.replace(/viewItem =~ \/(.+?)\/(?=[\s)]|$)/g, (_m, re: string) => String(ctx.viewItem !== undefined && new RegExp(re).test(ctx.viewItem)))
      .replace(/webviewSection == '(\w+)'/g, (_m, v: string) => String(ctx.webviewSection === v))
      .replace(/\bid in beadweaver\.sessionShown\b/g, () => String(ctx.id !== undefined && shownIds.includes(ctx.id)));
    assert.ok(/^[\s()&|truefals!]+$/.test(expr), `unevaluated atoms left in: ${expr}`);
    return Function(`return (${expr})`)() as boolean;
  };

  test('every tree menu item, Connect included, is offered on a .shown row exactly as on the plain row', () => {
    for (const [view, plain, shown] of SHOWN_ROWS) {
      for (const e of entries) {
        assert.strictEqual(holds(e.when, view, shown), holds(e.when, view, plain), `${e.command} on ${view} ${shown}: ${e.when}`);
      }
      assert.ok(entries.some((e) => e.command === 'beadweaver.connectBead' && holds(e.when, view, shown)), `Connect still listed on ${shown}`);
    }
  });

  test('a tree row: Connect is disabled on .shown, enabled on the plain row', () => {
    for (const [, plain, shown] of SHOWN_ROWS) {
      assert.strictEqual(enabled({ viewItem: plain }), true, plain);
      assert.strictEqual(enabled({ viewItem: shown }), false, shown);
    }
  });

  test('a webview bead: Connect is disabled when its id is in beadweaver.sessionShown, enabled otherwise and in the palette', () => {
    assert.strictEqual(enabled({ webviewSection: 'bead', id: 'bw-a' }, ['bw-a']), false);
    assert.strictEqual(enabled({ webviewSection: 'bead', id: 'bw-b' }, ['bw-a']), true);
    assert.strictEqual(enabled({}, ['bw-a']), true, 'the command palette has neither key');
  });
});

suite('package.json: Take over, Hand back to system and Set aside… in the trees (bw-rdcs.9)', () => {
  const AB = 'beadweaver.activeBeads';
  const offeredOn = (command: string, view: string, viewItem: string): boolean => treeOffers(command, view, viewItem);

  test('Take over is on the beads that wait on the human: needs-input, failed, awaiting-merge and a taken-over yours one (bw-xuxj)', () => {
    for (const state of ['needs-input', 'failed', 'awaiting-merge', 'yours']) {
      assert.ok(offeredOn('beadweaver.takeOverBead', AB, row('x', state)), state);
    }
    assert.ok(!offeredOn('beadweaver.takeOverBead', AB, row('needsyou.session-lost', 'session-lost')));
  });

  test('Hand back to system is only on a taken-over (yours) bead', () => {
    assert.ok(offeredOn('beadweaver.handBackToSystemBead', AB, row('session.yours', 'yours')));
    assert.ok(!offeredOn('beadweaver.handBackToSystemBead', AB, row('needsyou.failed', 'failed')));
    assert.ok(!offeredOn('beadweaver.handBackToSystemBead', AB, row('needsyou.awaiting-merge', 'awaiting-merge')));
  });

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

  test('a manual claim (session.yours-manual, bw-vsnu) gets Set aside but neither Hand back to system nor Take over', () => {
    const manual = row('session.yours-manual', 'yours', { manual: true });
    assert.ok(offeredOn('beadweaver.setAsideBead', AB, manual));
    assert.ok(!offeredOn('beadweaver.handBackToSystemBead', AB, manual));
    assert.ok(!offeredOn('beadweaver.takeOverBead', AB, manual));
    assert.ok(offeredOn('beadweaver.setAsideBead', AB, row('needsyou.session-dead', 'yours', { manual: true })), 'a session-dead Needs You row');
  });

  test('Confirm Already Merged… is reachable from a failed (or agent-blocked) bead and a yours one, nowhere else (bw-buqh)', () => {
    for (const kind of ['needsyou.failed', 'needsyou.blocked']) {
      assert.ok(offeredOn('beadweaver.confirmAlreadyMergedBead', AB, row(kind, 'failed')), kind);
    }
    assert.ok(offeredOn('beadweaver.confirmAlreadyMergedBead', AB, row('session.yours', 'yours')));
    assert.ok(offeredOn('beadweaver.confirmAlreadyMergedBead', AB, row('session.yours-manual', 'yours', { manual: true })));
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
  const kindsOf = (item: Pick<DispatchItem, 'state'> & { endedNoHandoff?: boolean }) => verbsOf(item).map((a) => a.kind);

  test('a session-lost bead the reconciler offers gets Verify now first, then Relaunch, Connect and Set aside; one it does not offer gets no Verify now', () => {
    assert.deepStrictEqual(kindsOf({ state: 'session-lost', endedNoHandoff: true }), ['verifyNow', 'relaunch', 'connect', 'setAside', 'hold']);
    assert.deepStrictEqual(kindsOf({ state: 'session-lost' }), ['relaunch', 'connect', 'setAside', 'hold']);
  });

  test('a dead retrying bead gets Verify now, Connect and Set aside but never Relaunch; a retrying bead not offered keeps only Connect', () => {
    assert.deepStrictEqual(kindsOf({ state: 'retrying', endedNoHandoff: true }), ['verifyNow', 'connect', 'setAside', 'hold']);
    assert.deepStrictEqual(kindsOf({ state: 'retrying' }), ['connect', 'hold']);
  });

  test('the verb comes from the one table: Verify now is a VERB_TABLE row, and the webview menu (state-keyed, no ended key) does not list it', () => {
    assert.ok(VERB_TABLE.some((v) => v.kind === 'verifyNow' && v.command === 'beadweaver.verifyNowBead'));
    assert.ok(!BEAD_MENU.some((m) => m.command === 'beadweaver.verifyNowBead'));
    assert.ok(!menuFor('retrying').some((m) => m.command === 'beadweaver.setAsideBead'), 'Set aside on a retrying bead is only for an ended one');
  });

  const item = (over: Partial<DispatchItem>): DispatchItem => ({ id: 'bw-a', title: 't', state: 'retrying', endedNoHandoff: true, gates: [], unmet: [], gateLabels: [], opens: [], ...over }) as unknown as DispatchItem;

  test('the inspector shows the ended verbs plus Hold for a dead retrying bead, and nothing for one that is not ended (Hold included: the pre-existing retrying asymmetry, bw-eptd.5)', () => {
    assert.deepStrictEqual(actionsOf(item({})).map((a) => a.label), ['Verify now', 'Connect…', 'Set aside…', 'Hold']);
    assert.deepStrictEqual(actionsOf(item({ endedNoHandoff: false })), []);
  });

  const on = (command: string, viewItem: string) => treeOffers(command, 'beadweaver.activeBeads', viewItem, true);
  /** The three ended-without-a-handoff Needs You rows, each with the facts of the bead it is (bw-cmmw). */
  const ENDED = row('needsyou.ended-no-handoff', 'session-lost', { ended: true });
  const ENDED_RETRYING = row('needsyou.ended-no-handoff-retrying', 'retrying', { ended: true });
  const ENDED_IN_SESSION = row('needsyou.ended-no-handoff-in-session', 'in-session', { ended: true });

  test('package.json: the Needs You rows offer the verbs, Relaunch only on a running one', () => {
    for (const r of [ENDED, ENDED_RETRYING]) {
      assert.ok(on('beadweaver.verifyNowBead', r), `verify ${r}`);
      assert.ok(on('beadweaver.connectBead', r), `connect ${r}`);
      assert.ok(on('beadweaver.setAsideBead', r), `set aside ${r}`);
    }
    assert.ok(on('beadweaver.relaunchBead', ENDED));
    assert.ok(!on('beadweaver.relaunchBead', ENDED_RETRYING));
    assert.ok(!on('beadweaver.verifyNowBead', row('needsyou.session-lost', 'session-lost')));
    assert.ok(on('beadweaver.openBead', row('needsyou.label-conflict', 'in-session', { labelConflict: true })), 'Open details');
    assert.ok(manifest.contributes.commands.some((c: { command: string }) => c.command === 'beadweaver.verifyNowBead'));
  });

  test('a stalled in-session bead with no live session (bw-zsxw) gets Verify now and keeps Stop; a live in-session bead gets neither Verify now nor the ended row', () => {
    assert.deepStrictEqual(kindsOf({ state: 'in-session', endedNoHandoff: true }), ['verifyNow', 'stop', 'hold']);
    assert.deepStrictEqual(kindsOf({ state: 'in-session' }), ['stop', 'hold']);
  });

  test('the inspector shows Verify now ahead of Stop and View output for a dead in-session bead, and nothing ended for a live one', () => {
    const inSession = (over: Partial<DispatchItem>): DispatchItem =>
      ({ id: 'bw-a', title: 't', state: 'in-session', gates: [], unmet: [], gateLabels: [], opens: [], ...over }) as unknown as DispatchItem;
    assert.deepStrictEqual(actionsOf(inSession({ endedNoHandoff: true })).map((a) => a.label), ['Verify now', 'Stop', 'Hold', 'View output']);
    assert.deepStrictEqual(actionsOf(inSession({ endedNoHandoff: false })).map((a) => a.label), ['Stop', 'Hold', 'View output']);
  });

  test('package.json: a stalled, dead in-session row gets Verify now and keeps Stop and View output, but not Relaunch or Connect (bw-zsxw)', () => {
    const r = ENDED_IN_SESSION;
    assert.ok(on('beadweaver.verifyNowBead', r), 'verify');
    assert.ok(on('beadweaver.stopBead', r), 'stop');
    assert.ok(on('beadweaver.viewOutputBead', r), 'view output');
    assert.ok(!on('beadweaver.relaunchBead', r), 'relaunch');
    assert.ok(!on('beadweaver.connectBead', r), 'connect');
    assert.ok(!on('beadweaver.setAsideBead', r), 'set aside');
  });
});

suite('Take over and Attach for an In-session bead with a session terminal (bw-zfkb.5, absorbs bw-srhs)', () => {
  const kindsOf = (terminal?: boolean) => verbsOf({ state: 'in-session', ...(terminal === undefined ? {} : { terminal }) }).map((a) => a.kind);
  const item = (terminal: boolean): DispatchItem => ({ id: 'bw-a', title: 't', state: 'in-session', terminal, dependencies: [], gates: [], unmet: [], gateLabels: [], opens: [] }) as unknown as DispatchItem;

  test('Attach (takeOverBead) is a verb of an In-session bead only when a terminal is registered; Stop (bw-vbvr) and Hold are offered either way', () => {
    assert.deepStrictEqual(kindsOf(true), ['attach', 'stop', 'hold']);
    assert.deepStrictEqual(kindsOf(false), ['stop', 'hold']);
    assert.deepStrictEqual(kindsOf(), ['stop', 'hold']);
  });

  test('the inspector labels it Attach, Stop, Hold and keeps View output; a background session offers Stop, Hold and View output, no Attach', () => {
    // View output has no `connect` kind ahead of it to be inserted before on an in-session bead (no state offers
    // both), so it lands after every VERB_TABLE verb, Hold included (insertBefore's own "kind not found" case).
    assert.deepStrictEqual(actionsOf(item(true)).map((a) => a.label), ['Attach', 'Stop', 'Hold', 'View output']);
    assert.deepStrictEqual(actionsOf(item(false)).map((a) => a.label), ['Stop', 'Hold', 'View output']);
  });

  test('the webview menu offers takeOverBead on an In-session bead only with beadTerminal', () => {
    assert.ok(menuFor('in-session', false, true).some((m) => m.command === 'beadweaver.takeOverBead'));
    assert.ok(!menuFor('in-session', false, false).some((m) => m.command === 'beadweaver.takeOverBead'));
    assert.ok(!menuFor('in-session').some((m) => m.command === 'beadweaver.takeOverBead'));
    assert.ok(!menuFor('ready', false, true).some((m) => m.command === 'beadweaver.takeOverBead'), 'a terminal does not widen other states');
    assert.strictEqual(beadContext('bw-a', 'in-session', undefined, true).beadTerminal, true);
    assert.strictEqual(beadContext('bw-a', 'in-session', undefined, false).beadTerminal, false, 'false without a terminal');
  });

  test('package.json webview/context: takeOverBead when-clause holds for in-session only with beadTerminal', () => {
    const entries: { command: string; when: string }[] = manifest.contributes.menus['webview/context'] ?? [];
    const when = entries.find((e) => e.command === 'beadweaver.takeOverBead')!.when;
    const holds = (beadState: string, beadTerminal: boolean, beadManual = false): boolean => {
      const expr = when.replace(/(\w+) =~ \/(.+?)\/(?=[\s)]|$)/g, (_m, key: string, re: string) => `new RegExp(${JSON.stringify(re)}).test(${key})`);
      return Function('webviewId', 'webviewSection', 'beadState', 'beadTerminal', 'beadManual', `return (${expr})`)('beadweaver.dispatch', 'bead', beadState, beadTerminal, beadManual) as boolean;
    };
    assert.ok(holds('in-session', true));
    assert.ok(!holds('in-session', false));
    assert.ok(holds('needs-input', false));
    assert.ok(!holds('ready', true));
  });

  test('package.json webview/context: handBackToSystemBead and takeOverBead never hold for a manual claim (bw-vsnu)', () => {
    const entries: { command: string; when: string }[] = manifest.contributes.menus['webview/context'] ?? [];
    const holds = (command: string, beadState: string, beadManual: boolean, beadTerminal = false): boolean => {
      const when = entries.find((e) => e.command === command)!.when;
      const expr = when.replace(/(\w+) =~ \/(.+?)\/(?=[\s)]|$)/g, (_m, key: string, re: string) => `new RegExp(${JSON.stringify(re)}).test(${key})`);
      return Function('webviewId', 'webviewSection', 'beadState', 'beadTerminal', 'beadManual', `return (${expr})`)('beadweaver.dispatch', 'bead', beadState, beadTerminal, beadManual) as boolean;
    };
    assert.ok(holds('beadweaver.handBackToSystemBead', 'yours', false));
    assert.ok(!holds('beadweaver.handBackToSystemBead', 'yours', true), 'hidden on a manual claim');
    assert.ok(holds('beadweaver.takeOverBead', 'yours', false));
    assert.ok(!holds('beadweaver.takeOverBead', 'yours', true), 'hidden on a manual claim');
    assert.ok(holds('beadweaver.takeOverBead', 'needs-input', false), 'other states are unaffected');
  });

  // Ownership-transfer verbs: certain to refuse (Hand back to system has no sling record to verify
  // against on a manual claim) or to do nothing (Take over has no dispatcher terminal to focus) --
  // VerbSpec.hideWhenManual's own doc comment. No naming convention or `kind` pattern sets these two
  // apart from a verb like Set aside (also an "ownership verb" per docs/design/conventions.md, but
  // correctly NOT hideWhenManual: it works the same on a manual claim), so this is an explicit list,
  // kept in sync by hand (bw-tvqe.11). A genuinely new ownership-transfer verb must be added here too.
  const OWNERSHIP_TRANSFER_COMMANDS = ['beadweaver.handBackToSystemBead', 'beadweaver.takeOverBead'];

  test('every ownership-transfer verb in VERB_TABLE carries hideWhenManual: true (bw-vsnu, bw-tvqe.11)', () => {
    for (const command of OWNERSHIP_TRANSFER_COMMANDS) {
      const verb = VERB_TABLE.find((v) => v.command === command);
      assert.ok(verb, `${command} is in VERB_TABLE`);
      assert.strictEqual(verb!.hideWhenManual, true, `${command} must carry hideWhenManual: true`);
    }
  });

  test('the Active Beads row of a bead with a terminal is session.in-session-terminal; the package.json menus offer it Take over and View output but not Set aside', () => {
    const base = { issues: [{ id: 'bw-t', title: 't', status: 'in_progress', priority: 2, issueType: 'task', labels: ['dispatch-running'], dependencies: [] }], now: Date.now() } as never;
    const nodes = (terminalSessions: string[]) => allBeadNodes(deriveDispatch({ ...(base as object), liveSessions: new Set(['bw-t']), terminalSessions: new Set(terminalSessions) } as never, { rankMode: 'epic', cap: 4, gateLabels: [], staleAfterDays: 5 }));
    assert.strictEqual(nodes(['bw-t'])[0].contextValue, 'session.in-session-terminal');
    assert.strictEqual(nodes([])[0].contextValue, 'session.in-session');
    const on = (command: string, viewItem: string) => treeOffers(command, 'beadweaver.activeBeads', viewItem);
    const withTerminal = row('session.in-session-terminal', 'in-session', { terminal: true });
    const background = row('session.in-session', 'in-session');
    assert.ok(on('beadweaver.takeOverBead', withTerminal));
    assert.ok(!on('beadweaver.takeOverBead', background));
    assert.ok(on('beadweaver.viewOutputBead', withTerminal));
    assert.ok(!on('beadweaver.setAsideBead', withTerminal));
    assert.ok(!on('beadweaver.connectBead', withTerminal));
    // Stop (bw-vbvr): unlike Attach, offered on an In-session Sessions-tree row whether or not it has a terminal.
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
