import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { ACTION_CATALOGUE, PARITY_ALLOW_LIST, Surface, catalogueEntryFor } from '../../../views/actionCatalogue';
import { DispatchPrefs, STATES, deriveDispatch } from '../../../dispatch/model/dispatch';
import { LABEL_HOLD } from '../../../dispatch/conventions';
import { BEAD_MENU, GRAPH_ONLY_COMMANDS, MenuFacts, SIDEBAR_BEAD_VIEWS, menuFactsOf, menuForFacts, treeMenuSuffix, treeMenuWhen } from '../../../views/beadContext';
import { allBeadNodes, epicBands, epicBeadNodes, noEpicBeadNodes, workingNode } from '../../../views/dispatchTreeModel';
import { ACTIVE_BEADS_VIEW_ID, EPICS_VIEW_ID, rowContextValue } from '../../../views/dispatchTrees';
import { activeBeadsNeedsYouRows } from '../../../views/needsYouModel';
import { LIVE_SESSIONS, NOW, bead, syntheticIssues } from '../dispatch/model/fixture';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

type MenuEntry = { command: string; when: string; group?: string };

/** Every command package.json's `webview/context` (bead rows only) and `view/item/context` menus offer, deduped. */
function beadRowMenuCommands(menus: { 'webview/context'?: MenuEntry[]; 'view/item/context'?: MenuEntry[] }): string[] {
  const webview = (menus['webview/context'] ?? []).filter((e) => e.when.includes("webviewSection == 'bead'")).map((e) => e.command);
  const tree = (menus['view/item/context'] ?? []).map((e) => e.command);
  return [...new Set([...webview, ...tree])];
}

/** `view`, from a `view/item/context` entry's `when` clause; `webview` entries carry no `view ==` clause. */
function commandsByView(entries: MenuEntry[]): Map<string, Set<string>> {
  const byView = new Map<string, Set<string>>();
  for (const e of entries) {
    const views = [...e.when.matchAll(/view == (beadweaver\.\w+)/g)].map((m) => m[1]);
    for (const v of views.length ? views : ['webview']) {
      if (!byView.has(v)) {
        byView.set(v, new Set());
      }
      byView.get(v)!.add(e.command);
    }
  }
  return byView;
}

/**
 * The inspector's own buttons (`view.selected.actions` in `dispatchPanelModel.ts`, routed through
 * `panelCommandFor`) reach a command from the panel regardless of any webview/context entry: `openDrafts` only ever
 * had the inspector's "Approve in Drafts".
 */
const INSPECTOR_KINDS = new Set(['sling', 'startSession', 'stop', 'relaunch', 'showSession', 'verifyNow', 'setAside', 'merge', 'mergeReview', 'viewDecision', 'viewOutput', 'openDiff', 'openDetails', 'openDrafts']);

/**
 * A handful of commands reach a surface through a mechanism neither of the two row menus nor the inspector
 * covers: `view/title` toolbar buttons (`createIssue`, `toggleRankingMode`) and the sidebar's own Views tree
 * entry for Drafts (`openDrafts`, on top of the inspector's button). Outside this test's two examined menus
 * by construction, so it cannot be read back from package.json the way the rest of parity is -- kept short and
 * explicit, and checked below against the catalogue's own `surfaces` so the two cannot silently drift apart.
 */
const EXTRA_SURFACES: Readonly<Record<string, readonly Surface[]>> = {
  // bw-eazq.3: a header control (Create Issue…), posted to dispatchPanel.ts and routed to the same command the
  // sidebar's `view/title` toolbar runs. Toggle Ranking Mode is the sidebar toolbar's alone again (bw-tzap.1).
  'beadweaver.createIssue': ['sidebar', 'panel'],
  'beadweaver.toggleRankingMode': ['sidebar'],
  'beadweaver.openDrafts': ['sidebar'],
};

/** Ground truth: which surfaces reach `command` today, read from package.json's two menus plus the two
 * exceptions above -- never from the catalogue's own `surfaces`, so a catalogue entry that drifts from reality
 * is itself a finding, not something this computation could paper over. */
function groundTruthSurfaces(command: string, menus: Map<string, Set<string>>): Set<Surface> {
  const s = new Set<Surface>();
  if ((menus.get('webview') ?? new Set()).has(command)) {
    s.add('panel');
  }
  if ([...menus.entries()].some(([v, cmds]) => v !== 'webview' && cmds.has(command))) {
    s.add('sidebar');
  }
  const entry = catalogueEntryFor(command);
  if (entry && INSPECTOR_KINDS.has(entry.kind)) {
    s.add('panel');
  }
  for (const surface of EXTRA_SURFACES[command] ?? []) {
    s.add(surface);
  }
  return s;
}

function allMenuEntries(): MenuEntry[] {
  const webview = (manifest.contributes.menus['webview/context'] as MenuEntry[]).filter((e) => e.when.includes("webviewSection == 'bead'"));
  const tree = manifest.contributes.menus['view/item/context'] as MenuEntry[];
  return [...webview, ...tree];
}

suite('actionCatalogue: every bead-row menu command is a catalogue entry (bw-eazq.1 AC1)', () => {
  test('package.json\'s webview/context and view/item/context menus name only cataloged commands', () => {
    for (const command of beadRowMenuCommands(manifest.contributes.menus)) {
      assert.ok(catalogueEntryFor(command), `${command} is offered by a menu but has no actionCatalogue entry`);
    }
  });

  test('every catalogue entry names a command package.json declares', () => {
    const declared = new Set((manifest.contributes.commands as { command: string }[]).map((c) => c.command));
    for (const entry of ACTION_CATALOGUE) {
      assert.ok(declared.has(entry.command), `${entry.command} (kind ${entry.kind}) is not in contributes.commands`);
    }
  });

  test('no two entries share a kind, and no two share a command', () => {
    assert.deepStrictEqual([...ACTION_CATALOGUE.map((e) => e.kind)].sort(), [...new Set(ACTION_CATALOGUE.map((e) => e.kind))].sort());
    assert.deepStrictEqual([...ACTION_CATALOGUE.map((e) => e.command)].sort(), [...new Set(ACTION_CATALOGUE.map((e) => e.command))].sort());
  });

  test('bw-hyuf AC3: Merge is offered on a failed bead, in the catalogue and in the bead menu (it queues one whose recorded verify passed)', () => {
    assert.ok(catalogueEntryFor('beadweaver.mergeBead')?.states?.includes('failed'));
    const offered = menuForFacts({ ...menuFactsOf(undefined), state: 'failed' }).map((m) => m.command);
    assert.ok(offered.includes('beadweaver.mergeBead'), offered.join());
  });
});

suite('actionCatalogue: parity — the catalogue\'s surfaces match package.json, named per command (bw-eazq.1 AC3)', () => {
  test('every catalogue entry\'s surfaces equal what package.json (plus the inspector and the two view/title exceptions) actually offers', () => {
    const byView = commandsByView(allMenuEntries());
    for (const entry of ACTION_CATALOGUE) {
      const truth = [...groundTruthSurfaces(entry.command, byView)].sort();
      assert.deepStrictEqual([...entry.surfaces].sort(), truth, `${entry.command}: catalogue says [${entry.surfaces.join(', ')}], package.json's menus (plus the inspector) say [${truth.join(', ')}]`);
    }
  });
});

suite('actionCatalogue: an action reachable from only one surface needs an allow-list reason (bw-eazq, "Two complete surfaces")', () => {
  test('every entry missing a surface is on the allow-list; every entry on both surfaces is not', () => {
    const allowed = new Set(PARITY_ALLOW_LIST.map((a) => a.command));
    for (const entry of ACTION_CATALOGUE) {
      const bothSurfaces = entry.surfaces.includes('sidebar') && entry.surfaces.includes('panel');
      if (bothSurfaces) {
        assert.ok(!allowed.has(entry.command), `${entry.command}: reachable from both surfaces but still has an allow-list entry`);
      } else {
        assert.ok(allowed.has(entry.command), `${entry.command}: reachable from only [${entry.surfaces.join(', ')}] but has no allow-list entry`);
      }
    }
  });

  test('every allow-list entry names a real, one-surface catalogue entry (no stale entries)', () => {
    for (const allowance of PARITY_ALLOW_LIST) {
      const entry = catalogueEntryFor(allowance.command);
      assert.ok(entry, `${allowance.command}: allow-listed but not in the catalogue`);
      assert.ok(!(entry!.surfaces.includes('sidebar') && entry!.surfaces.includes('panel')), `${allowance.command}: allow-listed but already reachable from both surfaces`);
    }
  });

  test('every allow-list entry has a non-empty reason (bw-eazq.1 AC4)', () => {
    for (const allowance of PARITY_ALLOW_LIST) {
      assert.ok(allowance.reason.trim().length > 0, `${allowance.command} has an empty reason`);
    }
  });

  test('a reason that is not a "gap: <bead id>" names no bead at all, so none can cite a closed bead as a pending fix (bw-cmmw AC4)', () => {
    for (const allowance of PARITY_ALLOW_LIST.filter((a) => !a.reason.startsWith('gap:'))) {
      assert.ok(!/\bbw-[a-z0-9]{3,4}(\.\d+)*\b/.test(allowance.reason), `${allowance.command}: its reason names a bead: "${allowance.reason}"`);
    }
  });

  test('today\'s known gaps are listed as "gap: <bead id>"; every other entry gives a different, non-empty reason (bw-eazq.1 AC4)', () => {
    const gapFormat = /^gap: bw-[a-z]{4}(\.\d+)?$/;
    const knownGaps = new Set<string>([]);
    for (const allowance of PARITY_ALLOW_LIST) {
      if (knownGaps.has(allowance.command)) {
        assert.ok(gapFormat.test(allowance.reason), `${allowance.command}: a known gap must read "gap: <bead id>", got "${allowance.reason}"`);
      } else {
        assert.ok(!allowance.reason.startsWith('gap:'), `${allowance.command}: not a known gap but reads "gap: ..."`);
      }
    }
  });
});

suite('actionCatalogue: parity — Toggle Ranking Mode is sidebar-only, allow-listed with a reason (bw-tzap.1)', () => {
  const COMMAND = 'beadweaver.toggleRankingMode';

  test('surfaces [\'sidebar\'], package.json agrees, and the allow-list gives a reason naming no bead', () => {
    assert.deepStrictEqual(catalogueEntryFor(COMMAND)?.surfaces, ['sidebar']);
    assert.deepStrictEqual([...groundTruthSurfaces(COMMAND, commandsByView(allMenuEntries()))], ['sidebar']);
    const allowance = PARITY_ALLOW_LIST.find((a) => a.command === COMMAND);
    assert.ok(allowance, `${COMMAND} is not allow-listed`);
    assert.ok(allowance!.reason.trim().length > 0 && !allowance!.reason.startsWith('gap:'), allowance!.reason);
    assert.doesNotMatch(allowance!.reason, /\bbw-[a-z0-9]{3,4}(\.\d+)*\b/);
  });
});

suite('action catalogue: Close-out review… is offered on an epic row only, from the sidebar and the panel (bw-msxj.2)', () => {
  const COMMAND = 'beadweaver.closeoutReview';

  test('cataloged with the epic id as its argument, on both surfaces, and package.json agrees (parity)', () => {
    const entry = catalogueEntryFor(COMMAND);
    assert.ok(entry, `${COMMAND} has no catalogue entry`);
    assert.strictEqual(entry!.withId, true);
    assert.deepStrictEqual([...entry!.surfaces].sort(), ['panel', 'sidebar']);
    assert.deepStrictEqual([...groundTruthSurfaces(COMMAND, commandsByView(allMenuEntries()))].sort(), ['panel', 'sidebar']);
    assert.ok(!PARITY_ALLOW_LIST.some((a) => a.command === COMMAND), 'on both surfaces, so not allow-listed');
  });

  test('the panel menu offers it for an epic in any state, never for a plain bead', () => {
    const item = BEAD_MENU.find((m) => m.command === COMMAND);
    assert.ok(item, `${COMMAND} is not in BEAD_MENU`);
    assert.strictEqual(item!.epic, true);
    assert.strictEqual(item!.states, undefined, 'gated by bead type, not by a dispatch state');
    for (const state of ['', ...STATES]) {
      const facts = (epic: boolean): MenuFacts => ({ ...menuFactsOf(undefined, { epic }), state });
      assert.ok(menuForFacts(facts(true)).some((m) => m.command === COMMAND), `${state}: epic`);
      assert.ok(!menuForFacts(facts(false)).some((m) => m.command === COMMAND), `${state}: not an epic`);
    }
  });

  test('the sidebar offers it on an epic row of All Issues, never on a bead row', () => {
    const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
    const m = deriveDispatch(
      { issues: [bead('bw-ep1', { issueType: 'epic', title: 'Epic' }), bead('bw-kid', { parent: 'bw-ep1' }), bead('bw-solo', {})], liveSessions: new Set(), now: Date.parse('2026-10-26T00:00:00Z') },
      PREFS,
    );
    const tree = (manifest.contributes.menus['view/item/context'] as MenuEntry[]).filter((e) => e.command === COMMAND && !(e.group ?? '').startsWith('inline'));
    assert.strictEqual(tree.length, 1, 'one right-click tree entry');
    const offered = (row: { id: string; contextValue: string }, epic = false): boolean => evalWhen(tree[0].when, EPICS_VIEW_ID, rowContextValue(m, row, new Set(), epic));
    const epics = epicBands(m).flatMap((b) => b.epics);
    assert.ok(epics.length > 0, 'the fixture has an epic row');
    for (const e of epics) {
      assert.ok(offered(e, true), `epic row ${e.id}`);
    }
    for (const row of [...epicBeadNodes(m, 'bw-ep1'), ...noEpicBeadNodes(m)]) {
      assert.ok(!offered(row), `bead row ${row.id}`);
    }
  });
});

suite('dispatchPanel.ts routes inspector actions through the catalogue, not a local table (bw-eazq.1 AC2)', () => {
  const dispatchPanelSource = fs.readFileSync(path.join(ROOT, 'src', 'views', 'dispatchPanel.ts'), 'utf8');

  test('no local COMMAND table remains', () => {
    assert.ok(!/const COMMAND/.test(dispatchPanelSource), 'dispatchPanel.ts still declares its own COMMAND table');
  });

  test('every inspector ActionKind other than select is in the catalogue, with withId true', () => {
    for (const kind of [...INSPECTOR_KINDS].filter((k) => k !== 'openDrafts')) {
      const entry = ACTION_CATALOGUE.find((e) => e.kind === kind);
      assert.ok(entry, `no catalogue entry for inspector kind ${kind}`);
      assert.strictEqual(entry!.withId, true, kind);
    }
    const drafts = ACTION_CATALOGUE.find((e) => e.kind === 'openDrafts');
    assert.ok(drafts, 'no catalogue entry for openDrafts');
    assert.strictEqual(drafts!.withId, false);
  });
});

suite('actionCatalogue: menu content pinned for regression (bw-eazq.1 AC5, extended by bw-eazq.3 and bw-eazq.2)', () => {
  test('view/item/context: Active Beads and All Issues each offer the graph menu minus its canvas verbs, plus their own sidebar-only verbs (bw-cmmw)', () => {
    const byView = commandsByView(manifest.contributes.menus['view/item/context'] ?? []);
    const shared = BEAD_MENU.map((m) => m.command).filter((c) => !GRAPH_ONLY_COMMANDS.includes(c));
    assert.deepStrictEqual(
      [...(byView.get('beadweaver.activeBeads') ?? [])].sort(),
      [...new Set([...shared, 'beadweaver.dismissRunawayBead', 'beadweaver.fileGuardFrictionBeads', 'beadweaver.retryCleanup', 'beadweaver.revertBead', 'beadweaver.showGuardFrictionReport', 'beadweaver.verifyNowBead'])].sort(),
    );
    assert.deepStrictEqual([...(byView.get('beadweaver.epics') ?? [])].sort(), [...new Set([...shared, 'beadweaver.focusEpic', 'beadweaver.setEpicPriority'])].sort());
  });

  test('webview/context: the bead-row menu offers exactly this command set (bw-eazq.3 added Close/Undefer/New Child/Delete, bw-eptd.5 added Hold/Release hold, bw-eazq.2 added the asks, label conflict, merge confirmations and logs, bw-eptd.2 added Show/Hide session, bw-eptd.7 removed Input needed…/Send back…/Connect… and added Verify now)', () => {
    assert.deepStrictEqual(
      beadRowMenuCommands({ 'webview/context': manifest.contributes.menus['webview/context'] }).sort(),
      ['beadweaver.answerAsk', 'beadweaver.approveDraft', 'beadweaver.closeIssue', 'beadweaver.closeoutReview', 'beadweaver.confirmAlreadyMergedBead', 'beadweaver.confirmMergedUnverifiedBead', 'beadweaver.copyBeadId', 'beadweaver.copySessionId', 'beadweaver.deleteIssue', 'beadweaver.denyAsk', 'beadweaver.diffBead', 'beadweaver.editBead', 'beadweaver.hideSessionBead', 'beadweaver.holdBead', 'beadweaver.launchBead', 'beadweaver.mergeBead', 'beadweaver.mergeReviewBead', 'beadweaver.newChildBead', 'beadweaver.openBead', 'beadweaver.peekBead', 'beadweaver.relaunchBead', 'beadweaver.releaseHoldBead', 'beadweaver.resolveLabelConflict', 'beadweaver.setAsideBead', 'beadweaver.showSessionBead', 'beadweaver.spotlightEpic', 'beadweaver.spotlightState', 'beadweaver.startEpic', 'beadweaver.startSessionBead', 'beadweaver.stopBead', 'beadweaver.undeferIssue', 'beadweaver.verifyNowBead', 'beadweaver.viewDecisionBead', 'beadweaver.viewOutputBead', 'beadweaver.viewSessionLog', 'beadweaver.viewVerifyLog'],
    );
  });
});

suite('actionCatalogue: sidebarVerbs — approveDraft and copySessionId reach the sidebar tree too (bw-eazq.5 AC1)', () => {
  const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 3, gateLabels: [], staleAfterDays: 5 };
  const issues = [
    bead('bw-se1', { issueType: 'epic', title: 'Epic' }),
    bead('bw-draft', { labels: ['draft'], parent: 'bw-se1' }),
    bead('bw-sess', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: 'sid-1' } }),
    bead('bw-out', { status: 'in_progress' }),
    bead('bw-ready', {}),
  ];
  const m = deriveDispatch({ issues, liveSessions: new Set(['bw-sess']), now: Date.parse('2026-10-10T00:00:00Z') }, PREFS);
  const treeEntries = manifest.contributes.menus['view/item/context'] as MenuEntry[];

  /** Whether some right-click `command` entry would show on `node`'s row in `view`, as the tree renders it (bw-cmmw: its kind plus the graph menu's facts). */
  function offeredOn(command: string, view: string, node: { id: string; contextValue: string }): boolean {
    const viewItem = rowContextValue(m, node, new Set());
    return treeEntries.some((e) => e.command === command && !(e.group ?? '').startsWith('inline') && evalWhen(e.when, view, viewItem));
  }

  test('approveDraft: offered on the draft bead\'s own row in All Issues, not on a plain one', () => {
    const draftRow = epicBeadNodes(m, 'bw-se1').find((n) => n.id === 'bw-draft')!;
    const plainRow = noEpicBeadNodes(m).find((n) => n.id === 'bw-out')!;
    assert.ok(offeredOn('beadweaver.approveDraft', 'beadweaver.epics', draftRow), draftRow.contextValue);
    assert.ok(!offeredOn('beadweaver.approveDraft', 'beadweaver.epics', plainRow), plainRow.contextValue);
  });

  test('copySessionId: offered on a sessioned bead\'s own row in All Issues, not on a session-less one', () => {
    const sessionRow = noEpicBeadNodes(m).find((n) => n.id === 'bw-sess')!;
    const noSessionRow = noEpicBeadNodes(m).find((n) => n.id === 'bw-out')!;
    assert.ok(offeredOn('beadweaver.copySessionId', 'beadweaver.epics', sessionRow), sessionRow.contextValue);
    assert.ok(!offeredOn('beadweaver.copySessionId', 'beadweaver.epics', noSessionRow), noSessionRow.contextValue);
  });

  test('copySessionId: offered on the same sessioned bead\'s row in Active Beads too, not on a session-less working row', () => {
    const sessionRow = allBeadNodes(m).find((n) => n.id === 'bw-sess')!;
    const noSessionRow = allBeadNodes(m).find((n) => n.id === 'bw-out')!;
    assert.ok(offeredOn('beadweaver.copySessionId', 'beadweaver.activeBeads', sessionRow), sessionRow.contextValue);
    assert.ok(!offeredOn('beadweaver.copySessionId', 'beadweaver.activeBeads', noSessionRow), noSessionRow.contextValue);
  });

  test('a ready bead (no session, not a draft) is offered neither verb in All Issues', () => {
    const readyRow = noEpicBeadNodes(m).find((n) => n.id === 'bw-ready')!;
    assert.ok(!offeredOn('beadweaver.approveDraft', 'beadweaver.epics', readyRow));
    assert.ok(!offeredOn('beadweaver.copySessionId', 'beadweaver.epics', readyRow));
  });
});

/**
 * A `view/item/context` `when` clause as a function of the clicked row (bw-cmmw): the atoms package.json's tree entries
 * use (`view ==`, `viewItem ==`/`!=`/`=~`) become JS over `v`/`vi`, the rest is VS Code's own `!`/`&&`/`||`/parentheses,
 * which JS reads with the same precedence. Compiled once per clause.
 */
const compiled = new Map<string, (v: string, vi: string) => boolean>();
function evalWhen(when: string, view: string, viewItem: string): boolean {
  let fn = compiled.get(when);
  if (!fn) {
    const res: RegExp[] = [];
    const expr = when
      .replace(/viewItem =~ \/(.+?)\/(?=[\s)]|$)/g, (_m, re: string) => `R[${res.push(new RegExp(re)) - 1}].test(vi)`)
      .replace(/viewItem (==|!=) ([\w.-]+)/g, (_m, op: string, v: string) => `(vi ${op}= ${JSON.stringify(v)})`)
      .replace(/\bview == ([\w.]+)/g, (_m, v: string) => `(v === ${JSON.stringify(v)})`);
    assert.ok(!/\b(viewItem|view)\b/.test(expr.replace(/R\[\d+\]\.test\(vi\)/g, '')), `unevaluated atoms left in: ${expr}`);
    const raw = Function('R', 'v', 'vi', `return (${expr});`) as (r: RegExp[], v: string, vi: string) => boolean;
    fn = (v, vi) => raw(res, v, vi);
    compiled.set(when, fn);
  }
  return fn(view, viewItem);
}

suite('sidebar parity: every sidebar bead row offers the graph\'s verbs for its state (bw-cmmw)', () => {
  const treeEntries = (manifest.contributes.menus['view/item/context'] as (MenuEntry & { group?: string })[]).filter((e) => !(e.group ?? '').startsWith('inline'));
  const graphEntries = (manifest.contributes.menus['webview/context'] as (MenuEntry & { group?: string })[]).filter((e) => e.when.includes("webviewSection == 'bead'"));
  const SHARED = BEAD_MENU.filter((m) => !GRAPH_ONLY_COMMANDS.includes(m.command));
  const SHARED_COMMANDS = new Set(SHARED.map((m) => m.command));

  /** The `BEAD_MENU` commands a sidebar row in `view` is offered on right-click. */
  const sidebarOffered = (view: string, viewItem: string): string[] =>
    [...new Set(treeEntries.filter((e) => SHARED_COMMANDS.has(e.command) && evalWhen(e.when, view, viewItem)).map((e) => e.command))].sort();
  const graphOffered = (f: MenuFacts): string[] => menuForFacts(f).map((m) => m.command).filter((c) => SHARED_COMMANDS.has(c)).sort();

  const FLAGS = ['session', 'terminal', 'manual', 'epic', 'held', 'ended', 'stalled', 'asking', 'labelConflict', 'mergedUnverified'] as const;
  /** Every combination of the ten flags, for one state. */
  function* allFacts(state: string): Generator<MenuFacts> {
    for (let bits = 0; bits < 1 << FLAGS.length; bits++) {
      const f = { state } as MenuFacts;
      FLAGS.forEach((k, n) => (f[k] = (bits & (1 << n)) !== 0));
      yield f;
    }
  }

  test('AC3: for each sidebar tree, each bead state (closed included) and each combination of the graph menu\'s flags, the verbs offered equal the graph\'s BEAD_MENU, minus only Peek and the two Spotlights', () => {
    for (const view of SIDEBAR_BEAD_VIEWS) {
      for (const state of ['', ...STATES]) {
        for (const f of allFacts(state)) {
          const viewItem = `bead${treeMenuSuffix(f)}`;
          const got = sidebarOffered(view, viewItem);
          const want = graphOffered(f);
          if (got.join() !== want.join()) {
            assert.deepStrictEqual(got, want, `${view} ${viewItem}`);
          }
        }
      }
    }
  });

  test('AC3: each shared verb\'s tree entry is treeMenuWhen of its BEAD_MENU item verbatim, in the same menu group and order as its graph entry, so no row kind can widen or narrow it', () => {
    for (const item of SHARED) {
      const tree = treeEntries.filter((e) => e.command === item.command);
      assert.strictEqual(tree.length, 1, `${item.command}: ${tree.length} right-click tree entries`);
      assert.strictEqual(tree[0].when, treeMenuWhen(item), item.command);
      assert.strictEqual(tree[0].group, graphEntries.find((e) => e.command === item.command)!.group, `${item.command}: group`);
    }
  });

  test('the graph-canvas verbs (Peek, Spotlight epic, Spotlight state) are the only BEAD_MENU items with no sidebar entry, and each is allow-listed', () => {
    const allowed = new Set(PARITY_ALLOW_LIST.map((a) => a.command));
    for (const command of GRAPH_ONLY_COMMANDS) {
      assert.ok(!treeEntries.some((e) => e.command === command), command);
      assert.ok(allowed.has(command), command);
    }
  });

  // Rows as the two trees build them, from a store with the states and flags the menu gates on.
  const PREFS: DispatchPrefs = { rankMode: 'epic', cap: 9, gateLabels: ['needs-design'], staleAfterDays: 5 };
  const extra = [
    bead('bw-held', { labels: [LABEL_HOLD] }),
    bead('bw-wait', { status: 'in_progress', labels: ['dispatch-running'], parent: 'bw-e1', metadata: { dispatch_session: 'd-wait' } }),
    bead('bw-stall', { status: 'in_progress', labels: ['dispatch-running'], parent: 'bw-e1', metadata: { dispatch_session: 'd-stall' } }),
    bead('bw-term', { status: 'in_progress', labels: ['dispatch-running'], metadata: { dispatch_session: 'd-term' } }),
    bead('bw-retry', { status: 'in_progress', labels: ['dispatch-retrying'], metadata: { dispatch_session: 'd-retry' } }),
    bead('bw-lc', { status: 'in_progress', labels: ['dispatch-running', 'dispatch-failed'] }),
  ];
  const model = deriveDispatch(
    {
      issues: [...syntheticIssues(), ...extra],
      liveSessions: new Set([...LIVE_SESSIONS, 'bw-wait', 'bw-stall', 'bw-term']),
      waitingSessions: new Set(['bw-wait']),
      stalledIds: new Set(['bw-stall']),
      terminalSessions: new Set(['bw-term']),
      reconcileOffers: new Set(['bw-retry', 'bw-lost']),
      now: NOW,
    },
    PREFS,
  );
  const asking = new Set(['bw-input']);
  const activeRows = (): { id: string; contextValue: string }[] => [...workingNode(model, undefined, true).children, ...activeBeadsNeedsYouRows(model)];
  const issueRows = (): { id: string; contextValue: string }[] => [
    ...noEpicBeadNodes(model),
    ...model.epics.flatMap((e) => epicBeadNodes(model, e.id)),
  ];

  test('every row the two trees build carries its own bead\'s facts, so the parity above is what a right-click on it shows', () => {
    const rows: [string, { id: string; contextValue: string }][] = [...activeRows().map((r): [string, typeof r] => [ACTIVE_BEADS_VIEW_ID, r]), ...issueRows().map((r): [string, typeof r] => [EPICS_VIEW_ID, r])];
    assert.ok(rows.length > 20, `${rows.length} rows`);
    for (const [view, row] of rows) {
      const item = model.items.find((i) => i.id === row.id);
      const facts = menuFactsOf(item, { asking: asking.has(row.id) });
      const viewItem = rowContextValue(model, row, asking);
      assert.strictEqual(viewItem, `${row.contextValue}${treeMenuSuffix(facts)}`, row.id);
      assert.deepStrictEqual(sidebarOffered(view, viewItem), graphOffered(facts), `${view} ${row.id} ${viewItem}`);
    }
    // An epic row is offered what a graph epic (state '', beadEpic) is: Sling Epic and New Child Bead among them.
    for (const e of epicBands(model).flatMap((b) => b.epics)) {
      const viewItem = rowContextValue(model, e, asking, true);
      const got = sidebarOffered(EPICS_VIEW_ID, viewItem);
      assert.deepStrictEqual(got, graphOffered(menuFactsOf(undefined, { epic: true })), e.id);
      assert.ok(got.includes('beadweaver.startEpic') && got.includes('beadweaver.newChildBead'), e.id);
    }
  });

  test('the four verbs this bead added reach the sidebar where the graph offers them: Hold/Release hold by the hold overlay, Show Session/Hide session by state', () => {
    const row = (id: string) => issueRows().find((r) => r.id === id)!;
    const on = (id: string) => sidebarOffered(EPICS_VIEW_ID, rowContextValue(model, row(id), asking));
    assert.ok(on('bw-held').includes('beadweaver.releaseHoldBead') && !on('bw-held').includes('beadweaver.holdBead'), on('bw-held').join());
    assert.ok(on('bw-r1').includes('beadweaver.holdBead') && !on('bw-r1').includes('beadweaver.releaseHoldBead'), on('bw-r1').join());
    assert.ok(on('bw-run').includes('beadweaver.showSessionBead') && on('bw-run').includes('beadweaver.hideSessionBead'));
    assert.ok(!on('bw-r1').includes('beadweaver.showSessionBead'), 'a ready bead has no session to show');
  });

  test('AC5 (bw-jpbr): the Waiting on you row in Active Beads offers Show session and Hide session', () => {
    const waiting = activeRows().find((r) => r.id === 'bw-wait' && r.contextValue.startsWith('needsyou.session-waiting'));
    assert.ok(waiting, `no session-waiting row: ${activeRows().map((r) => `${r.id}=${r.contextValue}`).join(', ')}`);
    const got = sidebarOffered(ACTIVE_BEADS_VIEW_ID, rowContextValue(model, waiting!, asking));
    assert.ok(got.includes('beadweaver.showSessionBead') && got.includes('beadweaver.hideSessionBead'), got.join());
  });

  test('the graph offers what only the sidebar once did: Set aside on a dead retrying bead, and Show Session on a live stalled one (Connect\'s place, bw-eptd.7)', () => {
    const facts = (id: string) => menuFactsOf(model.items.find((i) => i.id === id), {});
    assert.ok(graphOffered(facts('bw-retry')).includes('beadweaver.setAsideBead'), JSON.stringify(facts('bw-retry')));
    assert.ok(graphOffered(facts('bw-stall')).includes('beadweaver.showSessionBead'), JSON.stringify(facts('bw-stall')));
    const setAside = graphEntries.find((e) => e.command === 'beadweaver.setAsideBead')!.when;
    assert.ok(setAside.includes("beadState == 'retrying' && beadEnded"), setAside);
  });
});
