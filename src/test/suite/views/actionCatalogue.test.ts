import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { ACTION_CATALOGUE, PARITY_ALLOW_LIST, Surface, catalogueEntryFor } from '../../../views/actionCatalogue';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

type MenuEntry = { command: string; when: string };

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
 * `panelCommandFor`) reach a command from the panel regardless of any webview/context entry: `verifyNowBead`
 * (bw-eekp) has one but no menu entry, and `openDrafts` only ever had the inspector's "Approve in Drafts".
 */
const INSPECTOR_KINDS = new Set(['sling', 'attach', 'stop', 'relaunch', 'verifyNow', 'handBackToSystem', 'setAside', 'answer', 'sendBack', 'merge', 'mergeReview', 'viewDecision', 'connect', 'viewOutput', 'openDiff', 'openDetails', 'openDrafts']);

/**
 * A handful of commands reach a surface through a mechanism neither of the two row menus nor the inspector
 * covers: `view/title` toolbar buttons (`createIssue`, `toggleRankingMode`) and the sidebar's own Views tree
 * entry for Drafts (`openDrafts`, on top of the inspector's button). Outside this test's two examined menus
 * by construction, so it cannot be read back from package.json the way the rest of parity is -- kept short and
 * explicit, and checked below against the catalogue's own `surfaces` so the two cannot silently drift apart.
 */
const EXTRA_SURFACES: Readonly<Record<string, readonly Surface[]>> = {
  // bw-eazq.3: a header control (Create Issue…) and one beside Reset to suggested (Toggle Ranking Mode),
  // posted to dispatchPanel.ts and routed to the same commands the sidebar's `view/title` toolbar runs.
  'beadweaver.createIssue': ['sidebar', 'panel'],
  'beadweaver.toggleRankingMode': ['sidebar', 'panel'],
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

  test('today\'s known gaps are listed as "gap: <bead id>"; every other entry gives a different, non-empty reason (bw-eazq.1 AC4)', () => {
    const gapFormat = /^gap: bw-[a-z]{4}(\.\d+)?$/;
    const knownGaps = new Set(['beadweaver.approveDraft', 'beadweaver.copySessionId']);
    for (const allowance of PARITY_ALLOW_LIST) {
      if (knownGaps.has(allowance.command)) {
        assert.ok(gapFormat.test(allowance.reason), `${allowance.command}: a known gap must read "gap: <bead id>", got "${allowance.reason}"`);
      } else {
        assert.ok(!allowance.reason.startsWith('gap:'), `${allowance.command}: not a known gap but reads "gap: ..."`);
      }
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
  test('view/item/context: Active Beads and Epics each still offer exactly their pre-change command set', () => {
    const byView = commandsByView(manifest.contributes.menus['view/item/context'] ?? []);
    assert.deepStrictEqual(
      [...(byView.get('beadweaver.activeBeads') ?? [])].sort(),
      ['beadweaver.answerAsk', 'beadweaver.answerQuestion', 'beadweaver.confirmAlreadyMergedBead', 'beadweaver.confirmMergedUnverifiedBead', 'beadweaver.connectBead', 'beadweaver.copyBeadId', 'beadweaver.denyAsk', 'beadweaver.diffBead', 'beadweaver.editBead', 'beadweaver.handBackToSystemBead', 'beadweaver.mergeBead', 'beadweaver.mergeReviewBead', 'beadweaver.openBead', 'beadweaver.relaunchBead', 'beadweaver.resolveLabelConflict', 'beadweaver.sendBackBead', 'beadweaver.setAsideBead', 'beadweaver.stopBead', 'beadweaver.takeOverBead', 'beadweaver.verifyNowBead', 'beadweaver.viewDecisionBead', 'beadweaver.viewOutputBead', 'beadweaver.viewSessionLog', 'beadweaver.viewVerifyLog'],
    );
    assert.deepStrictEqual(
      [...(byView.get('beadweaver.epics') ?? [])].sort(),
      ['beadweaver.closeIssue', 'beadweaver.copyBeadId', 'beadweaver.deleteIssue', 'beadweaver.editBead', 'beadweaver.focusEpic', 'beadweaver.launchBead', 'beadweaver.newChildBead', 'beadweaver.openBead', 'beadweaver.setEpicPriority', 'beadweaver.slingEpic', 'beadweaver.undeferIssue'],
    );
  });

  test('webview/context: the bead-row menu offers exactly this command set (bw-eazq.3 added Close/Undefer/New Child/Delete, bw-eptd.5 added Hold/Release hold, bw-eazq.2 added the asks, label conflict, merge confirmations and logs)', () => {
    assert.deepStrictEqual(
      beadRowMenuCommands({ 'webview/context': manifest.contributes.menus['webview/context'] }).sort(),
      ['beadweaver.answerAsk', 'beadweaver.answerQuestion', 'beadweaver.approveDraft', 'beadweaver.closeIssue', 'beadweaver.confirmAlreadyMergedBead', 'beadweaver.confirmMergedUnverifiedBead', 'beadweaver.connectBead', 'beadweaver.copyBeadId', 'beadweaver.copySessionId', 'beadweaver.deleteIssue', 'beadweaver.denyAsk', 'beadweaver.diffBead', 'beadweaver.editBead', 'beadweaver.handBackToSystemBead', 'beadweaver.holdBead', 'beadweaver.launchBead', 'beadweaver.mergeBead', 'beadweaver.mergeReviewBead', 'beadweaver.newChildBead', 'beadweaver.openBead', 'beadweaver.peekBead', 'beadweaver.relaunchBead', 'beadweaver.releaseHoldBead', 'beadweaver.resolveLabelConflict', 'beadweaver.sendBackBead', 'beadweaver.setAsideBead', 'beadweaver.slingEpic', 'beadweaver.spotlightEpic', 'beadweaver.spotlightState', 'beadweaver.stopBead', 'beadweaver.takeOverBead', 'beadweaver.undeferIssue', 'beadweaver.viewDecisionBead', 'beadweaver.viewOutputBead', 'beadweaver.viewSessionLog', 'beadweaver.viewVerifyLog'],
    );
  });
});
