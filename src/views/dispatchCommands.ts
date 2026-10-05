import * as vscode from 'vscode';
import { DispatchActions } from '../dispatch/actions';
import { DispatchStore } from '../dispatch/store';
import { BeadNode, CandidateKind, commandCandidates } from './dispatchTreeModel';

export interface CommandDeps {
  store: DispatchStore;
  actions: DispatchActions;
  openBead(id: string): void;
  /** Select `id` in whichever tree shows it; false when neither does. */
  reveal(id: string): Promise<boolean>;
  refresh(): void;
}

/** A command's bead argument: a tree node, a bare id, or nothing (palette), in which case a ranked QuickPick asks. */
type BeadArg = string | { id: string } | undefined;

const idOf = (arg: BeadArg): string | undefined => (typeof arg === 'string' ? arg : arg && typeof arg.id === 'string' ? arg.id : undefined);

const NOTHING: Record<CandidateKind, string> = {
  sling: 'No eligible beads to sling.',
  attach: 'No bead has a live session to attach to.',
  relaunch: 'No bead is session-lost or waiting on an answer.',
  handBack: 'No bead is held by the dispatcher.',
  show: 'No beads.',
};

/**
 * The cockpit's commands. Each takes its bead from a tree click or, from the palette, a QuickPick
 * over the model's ranked candidates, so every one works with no webview open. Writes go through
 * `DispatchActions`; this file only asks, and reports what came back.
 */
export function registerDispatchCommands(deps: CommandDeps): vscode.Disposable[] {
  const { store, actions } = deps;

  const pick = async (arg: BeadArg, kind: CandidateKind, placeHolder: string): Promise<string | undefined> => {
    const given = idOf(arg);
    if (given) {
      return given;
    }
    const model = store.model;
    if (!model) {
      void vscode.window.showWarningMessage('Beadweaver is still reading the beads; try again in a moment.');
      return undefined;
    }
    const candidates = commandCandidates(model, kind);
    if (candidates.length === 0) {
      void vscode.window.showInformationMessage(NOTHING[kind]);
      return undefined;
    }
    const chosen = await vscode.window.showQuickPick(
      candidates.map((n: BeadNode) => ({ label: n.label, description: n.description, detail: n.tooltip.split('\n')[1], id: n.id })),
      { placeHolder, matchOnDescription: true },
    );
    return chosen?.id;
  };

  /** Run an action, tell the user what was refused or failed, and always re-read afterwards. */
  const run = async (what: string, id: string, act: () => Promise<{ ok: boolean; message?: string }>): Promise<void> => {
    try {
      const r = await act();
      if (!r.ok) {
        void vscode.window.showWarningMessage(`${what} ${id}: ${r.message}`);
      }
    } catch (err) {
      void vscode.window.showErrorMessage(`${what} ${id} failed: ${(err as Error).message}`);
    } finally {
      deps.refresh();
    }
  };

  const slingResult = (r: Awaited<ReturnType<DispatchActions['slingNext']>>) => {
    if (!r.launched) {
      return { ok: false, message: r.message };
    }
    if ('recordError' in r && r.recordError) {
      void vscode.window.showWarningMessage(`Slung, but ${r.recordError}`);
    }
    return { ok: true };
  };

  const reg = (id: string, fn: (...args: any[]) => unknown) => vscode.commands.registerCommand(`beadweaver.${id}`, fn);
  return [
    reg('slingNext', async () => {
      const r = await actions.slingNext();
      if (!r.launched) {
        void vscode.window.showWarningMessage(`Not slung: ${r.message}`);
      } else {
        slingResult(r);
      }
      deps.refresh();
    }),
    reg('launchBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'sling', 'Sling which bead? (ranked)');
      if (id) {
        await run('Not slung:', id, async () => slingResult(await actions.sling(id)));
      }
    }),
    reg('takeOverBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'attach', 'Attach to which session?');
      if (id) {
        await run('Not attached:', id, async () => {
          const r = await actions.attach(id);
          return r.tookOver ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('relaunchBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'relaunch', 'Relaunch which bead?');
      if (id) {
        await run('Not relaunched:', id, async () => {
          const r = await actions.relaunch(id);
          return r.launched ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('handBackBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'handBack', 'Hand back which bead?');
      if (id) {
        await run('Not handed back:', id, async () => {
          const r = await actions.handBack(id);
          if (r.handedBack) {
            void vscode.window.showInformationMessage(`${id} handed back; it no longer carries a dispatch-* label.`);
            return { ok: true };
          }
          return r.reason === 'cancelled' ? { ok: true } : { ok: false, message: r.message };
        });
      }
    }),
    reg('showBead', async (arg?: BeadArg) => {
      const id = await pick(arg, 'show', 'Show which bead?');
      if (id) {
        store.select(id);
        await deps.reveal(id);
        deps.openBead(id);
      }
    }),
    reg('refreshDispatch', () => deps.refresh()),
  ];
}

/** The two prompts Hand Back needs, as VS Code dialogs. */
export const vscodeActionsUi = {
  async confirm(message: string): Promise<boolean> {
    return (await vscode.window.showWarningMessage(message, { modal: true }, 'Hand Back')) === 'Hand Back';
  },
  askNote(beadId: string): Promise<string | undefined> {
    return Promise.resolve(vscode.window.showInputBox({ prompt: `Optional note for ${beadId} (kept in its notes); Enter with nothing to skip`, ignoreFocusOut: true }));
  },
};
