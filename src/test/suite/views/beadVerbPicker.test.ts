import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import type { DispatchItem } from '../../../dispatch/model/dispatch';
import type { ResolveStore } from '../../../views/beadMentions';
import { actOnBead, BEAD_VERBS_COMMAND, BeadVerbsDeps, commandTitles, VerbPickItem, verbsFor } from '../../../views/beadVerbPicker';

/** The repo root, from `out/test/suite/views/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

function item(id: string, over: Partial<DispatchItem> = {}): DispatchItem {
  return { id, title: `Title ${id}`, state: 'ready', terminal: false, manualClaim: false, onHold: false, mergedUnverified: false, ...over } as DispatchItem;
}

function storeWith(...items: DispatchItem[]): ResolveStore {
  return { model: { items, epics: [], closedItems: [{ id: 'bw-done', title: 'Done', issueType: 'task', blocks: [] }] } };
}

/** A run of `actOnBead` with fakes: what the picker was offered, and what was executed. */
function harness(store: ResolveStore, choose: (items: VerbPickItem[]) => VerbPickItem | undefined = () => undefined, picked?: string) {
  const offered: VerbPickItem[][] = [];
  const executed: { command: string; arg: { id: string; beadState: string } }[] = [];
  const warnings: string[] = [];
  const deps: BeadVerbsDeps = {
    store,
    asking: () => false,
    pickBead: async () => picked,
    pickVerb: async (items) => (offered.push(items), choose(items)),
    titleOf: commandTitles(manifest),
    execute: async (command, arg) => void executed.push({ command, arg }),
    warn: (m) => void warnings.push(m),
  };
  return { deps, offered, executed, warnings };
}

suite('beadVerbs: Act on Bead…', () => {
  test('for a ready bead lists beadweaver.launchBead first, titled as in the palette', async () => {
    const h = harness(storeWith(item('bw-rdy')));
    await actOnBead(h.deps, 'bw-rdy');
    assert.strictEqual(h.offered[0][0].command, 'beadweaver.launchBead');
    assert.ok(!h.offered[0][0].label.startsWith('Beadweaver: ') && h.offered[0][0].label !== 'beadweaver.launchBead', h.offered[0][0].label);
  });

  test('for a closed bead lists only Peek, Open and Copy', async () => {
    const h = harness(storeWith());
    await actOnBead(h.deps, 'bw-done');
    assert.deepStrictEqual(
      h.offered[0].map((i) => i.command),
      ['beadweaver.peekBead', 'beadweaver.openBead', 'beadweaver.copyBeadId'],
    );
  });

  test('executes the chosen command with {id, beadState}, the state at invocation', async () => {
    const h = harness(storeWith(item('bw-rdy')), (items) => items[0]);
    await actOnBead(h.deps, { id: 'bw-rdy', beadState: 'queued' });
    assert.deepStrictEqual(h.executed, [{ command: 'beadweaver.launchBead', arg: { id: 'bw-rdy', beadState: 'ready' } }]);
  });

  test('a closed bead runs its verb with an empty beadState; dismissing the picker runs nothing', async () => {
    const run = harness(storeWith(), (items) => items.find((i) => i.command === 'beadweaver.openBead'));
    await actOnBead(run.deps, 'bw-done');
    assert.deepStrictEqual(run.executed, [{ command: 'beadweaver.openBead', arg: { id: 'bw-done', beadState: '' } }]);
    const dismissed = harness(storeWith(item('bw-rdy')));
    await actOnBead(dismissed.deps, 'bw-rdy');
    assert.deepStrictEqual(dismissed.executed, []);
  });

  test('with no id falls back to the bead picker; an unknown id warns and offers nothing', async () => {
    const h = harness(storeWith(item('bw-rdy')), () => undefined, 'bw-rdy');
    await actOnBead(h.deps);
    assert.strictEqual(h.offered[0][0].command, 'beadweaver.launchBead');
    const unknown = harness(storeWith());
    await actOnBead(unknown.deps, 'bw-nope');
    assert.deepStrictEqual([unknown.offered, unknown.executed.length, unknown.warnings.length], [[], 0, 1]);
  });

  test('verbsFor an epic offers Sling Epic, and every listed verb is a contributed command', () => {
    const epicVerbs = verbsFor({ kind: 'epic', id: 'bw-e', title: 'E' });
    assert.ok(epicVerbs.includes('beadweaver.slingEpic'));
    const declared = new Set((manifest.contributes.commands as { command: string }[]).map((c) => c.command));
    for (const command of [...epicVerbs, ...verbsFor({ kind: 'closed', id: 'x', title: 'x' })]) {
      assert.ok(declared.has(command), command);
    }
  });

  test('beadweaver.beadVerbs is contributed as "Beadweaver: Act on Bead…" and registered', async () => {
    const contributed = (manifest.contributes.commands as { command: string; title: string }[]).find((c) => c.command === BEAD_VERBS_COMMAND);
    assert.strictEqual(contributed?.title, 'Beadweaver: Act on Bead…');
    await vscode.extensions.getExtension('george-holt.beadweaver')?.activate();
    assert.ok((await vscode.commands.getCommands(true)).includes(BEAD_VERBS_COMMAND));
  });
});
