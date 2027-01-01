import * as assert from 'assert';
import * as vscode from 'vscode';
import type { DispatchActions } from '../../../dispatch/actions';
import { PendingActions } from '../../../dispatch/pendingActions';
import { CommandDeps, registerDispatchCommands } from '../../../views/dispatchCommands';

/** bw-czcn.7: the sidebar's Merge, for a bead the setting holds for its recording. */
suite('merge waits: the sidebar command (bw-czcn.7)', () => {
  async function runMerge(holds: boolean, result: object = { queued: true }): Promise<{ calls: string[]; pending: PendingActions }> {
    const calls: string[] = [];
    const pending = new PendingActions();
    const handlers = new Map<string, (...args: unknown[]) => unknown>();
    const original = vscode.commands.registerCommand;
    (vscode.commands as any).registerCommand = (id: string, fn: (...args: unknown[]) => unknown) => {
      handlers.set(id, fn);
      return { dispose: () => handlers.delete(id) };
    };
    const actions = {
      mergeOpensDecision: async () => holds,
      overridableChecks: async () => (calls.push('override checks'), []),
      merge: async (id: string) => (calls.push(`merge ${id}`), result),
    } as unknown as DispatchActions;
    const deps = {
      store: { model: undefined, refresh: async () => undefined, onDidChange: () => ({ dispose: () => undefined }) },
      actions,
      openDecision: (id: string) => void calls.push(`open ${id}`),
      refresh: () => undefined,
      pending,
    } as unknown as CommandDeps;
    try {
      registerDispatchCommands(deps);
    } finally {
      (vscode.commands as any).registerCommand = original;
    }
    await handlers.get('beadweaver.mergeBead')!('bw-rec');
    return { calls, pending };
  }

  test('a held bead opens its decision page, merges nothing and is not left pending', async () => {
    const got = await runMerge(true);
    assert.deepStrictEqual(got.calls, ['open bw-rec']);
    assert.strictEqual(got.pending.start('bw-rec', 'merge'), true, 'nothing was left running');
  });

  test("the user's Cancel at Merge anyway is not a failed Merge", async () => {
    const got = await runMerge(false, { queued: false, reason: 'cancelled', message: 'not queued' });
    assert.strictEqual(got.pending.failedAction('bw-rec'), undefined);
    assert.strictEqual(got.pending.start('bw-rec', 'merge'), true, 'nothing was left running');
  });

  test('a bead that is not held merges as before', async () => {
    const got = await runMerge(false);
    assert.deepStrictEqual(got.calls, ['override checks', 'merge bw-rec']);
  });
});
