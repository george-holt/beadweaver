import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { DispatchItem } from '../../../dispatch/model/dispatch';
import { bindAsking, bindLabelConflict, bindMergedUnverified } from '../../../views/beadContext';

/**
 * AC1: for each of the seven sidebar verbs the Dispatch panel's webview/context menu gains
 * (bw-eazq.2), a unit test asserts the panel offers it under exactly the condition the sidebar's
 * view/item/context offers it under. Three (confirmAlreadyMergedBead, viewSessionLog,
 * viewVerifyLog) are gated by a plain `DispatchState` set, same as every other shared verb; the
 * other four (answerAsk, denyAsk, resolveLabelConflict, confirmMergedUnverifiedBead) are gated by
 * a live pending ask / a label conflict / a merged-unverified flag -- conditions orthogonal to
 * `state` on the sidebar side too (`needsYouOf` in dispatch.ts pushes them "beside whatever the
 * bead's own state says"), so there is no `states` set for either surface to agree on; the panel
 * reads them through a global context key instead (`bindAsking`/`bindLabelConflict`/
 * `bindMergedUnverified`), and this file proves that key tracks the same condition in every state.
 */

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

type MenuEntry = { command: string; when: string };

function webviewEntry(command: string): MenuEntry {
  const entries = (manifest.contributes.menus['webview/context'] as MenuEntry[]).filter((e) => e.command === command && e.when.includes("webviewSection == 'bead'"));
  assert.strictEqual(entries.length, 1, `${command}: expected exactly one bead-row webview/context entry, found ${entries.length}`);
  return entries[0];
}

function treeEntries(command: string): MenuEntry[] {
  return (manifest.contributes.menus['view/item/context'] as MenuEntry[]).filter((e) => e.command === command);
}

/** The `DispatchState` set a `beadState =~ /^(a|b)$/` clause names, or undefined if the clause carries none. */
function statesOf(when: string): Set<string> | undefined {
  const m = /beadState =~ \/\^\(([^)]*)\)\$\//.exec(when);
  return m ? new Set(m[1].split('|')) : undefined;
}

/** The sidebar's own state set for a command whose tree `when` tests `viewItem` against one or more
 * `needsyou.<kind>`/`session.<kind>` patterns -- `failed`/`blocked` and `yours`/`yours-manual` both
 * name the single DispatchState `failed`/`yours` (needsYouModel.ts's `FAILED_LIKE_KINDS`, bw-fdpq). */
function sidebarStatesOf(command: string): Set<string> {
  const kinds = new Set<string>();
  for (const e of treeEntries(command)) {
    for (const m of e.when.matchAll(/(?:needsyou|session)\.(\(?[\w|-]+\)?)/g)) {
      for (const k of m[1].replace(/[()]/g, '').split('|')) {
        kinds.add(k);
      }
    }
  }
  const STATE_OF: Record<string, string> = { failed: 'failed', blocked: 'failed', yours: 'yours' };
  return new Set([...kinds].map((k) => STATE_OF[k] ?? k));
}

suite('panelVerbs: state-gated sidebar parity (bw-eazq.2) -- confirmAlreadyMergedBead, viewSessionLog, viewVerifyLog', () => {
  for (const command of ['beadweaver.confirmAlreadyMergedBead', 'beadweaver.viewSessionLog', 'beadweaver.viewVerifyLog']) {
    test(`${command}: the panel's beadState set equals the sidebar's`, () => {
      assert.ok(treeEntries(command).length > 0, `premise: the sidebar still offers ${command}`);
      const panelStates = statesOf(webviewEntry(command).when);
      assert.ok(panelStates, `${command}: panel entry carries no beadState clause`);
      assert.deepStrictEqual([...panelStates!].sort(), [...sidebarStatesOf(command)].sort(), command);
    });
  }
});

suite('panelVerbs: condition-gated sidebar parity (bw-eazq.2) -- answerAsk, denyAsk, resolveLabelConflict, confirmMergedUnverifiedBead', () => {
  const CASES: readonly { command: string; key: string }[] = [
    { command: 'beadweaver.answerAsk', key: 'askingIds' },
    { command: 'beadweaver.denyAsk', key: 'askingIds' },
    { command: 'beadweaver.resolveLabelConflict', key: 'labelConflictIds' },
    { command: 'beadweaver.confirmMergedUnverifiedBead', key: 'mergedUnverifiedIds' },
  ];

  for (const { command, key } of CASES) {
    test(`${command}: the panel reads beadweaver.${key}, not a beadState clause`, () => {
      assert.ok(treeEntries(command).length > 0, `premise: the sidebar still offers ${command}`);
      const when = webviewEntry(command).when;
      assert.ok(!/beadState/.test(when), `${command}: should not be gated by state, got ${when}`);
      assert.ok(new RegExp(`id in beadweaver\\.${key}\\b`).test(when), `${command}: expected "id in beadweaver.${key}" in ${when}`);
    });
  }

  test('bindAsking: a bead with a live pending ask is in beadweaver.askingIds; one without is not', () => {
    const source = { pending: () => [{ beadId: 'bw-a' }], onDidChange: () => undefined };
    let ids: readonly string[] = [];
    bindAsking(source, (_key, value) => (ids = value as string[]));
    assert.deepStrictEqual([...ids].sort(), ['bw-a']);
  });

  test('bindLabelConflict: every state, a bead with labelConflict set is in beadweaver.labelConflictIds, one without is not', () => {
    for (const state of ['ready', 'in-session', 'failed', 'yours', 'awaiting-merge'] as const) {
      const items: Pick<DispatchItem, 'id' | 'labelConflict'>[] = [{ id: 'bw-a', labelConflict: ['dispatch-failed', 'dispatch-human'] }, { id: 'bw-b', labelConflict: undefined }];
      let ids: readonly string[] = [];
      bindLabelConflict({ model: { items }, onDidChange: () => undefined }, (_key, value) => (ids = value as string[]));
      assert.deepStrictEqual([...ids], ['bw-a'], state);
    }
  });

  test('bindMergedUnverified: every state, a bead with mergedUnverified true is in beadweaver.mergedUnverifiedIds, one without is not', () => {
    for (const state of ['ready', 'in-session', 'failed', 'yours', 'awaiting-merge'] as const) {
      const items: Pick<DispatchItem, 'id' | 'mergedUnverified'>[] = [{ id: 'bw-a', mergedUnverified: true }, { id: 'bw-b', mergedUnverified: false }];
      let ids: readonly string[] = [];
      bindMergedUnverified({ model: { items }, onDidChange: () => undefined }, (_key, value) => (ids = value as string[]));
      assert.deepStrictEqual([...ids], ['bw-a'], state);
    }
  });
});
