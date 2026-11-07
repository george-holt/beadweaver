import * as vscode from 'vscode';
import type { DispatchModel } from '../dispatch/model/dispatch';
import { menuFor } from './beadContext';
import type { ResolvedBead, ResolveStore } from './beadMentions';
import { resolveBead } from './beadMentions';
import { idOf } from './dispatchCommands';
import { commandCandidates, pickItem } from './dispatchTreeModel';
import { pickBead } from './showBeadPicker';
import { describeArg, logVerb, VerbLog } from './verbLog';

/** The command id of Act on Bead… (bw-suxd.2): the verb menu of any bead, from wherever its id was seen. */
export const BEAD_VERBS_COMMAND = 'beadweaver.beadVerbs';

/** What a closed bead offers: nothing the dispatcher could do to it, only a look and its id. */
const CLOSED_VERBS: readonly string[] = ['beadweaver.peekBead', 'beadweaver.openBead', 'beadweaver.copyBeadId'];

/**
 * The verbs a bead offers now, in the webview context menu's order (`menuFor`, beadContext.ts): an open item by its
 * state and flags, an open epic by type, a closed one only Peek/Open/Copy. `asking` is whether it has a live pending
 * ask (the permission broker's, not the store's). An unknown bead offers nothing.
 */
export function verbsFor(bead: ResolvedBead, asking = false): string[] {
  switch (bead.kind) {
    case 'open':
      return menuFor(bead.state, bead.session, bead.terminal, bead.manual, false, bead.held, asking, bead.labelConflict, bead.mergedUnverified).map((m) => m.command);
    case 'epic':
      return menuFor(undefined, false, false, false, true).map((m) => m.command);
    case 'closed':
      return [...CLOSED_VERBS];
    case 'unknown':
      return [];
  }
}

/** A QuickPick row: the verb's palette title, carrying the command it runs. */
export interface VerbPickItem extends vscode.QuickPickItem {
  command: string;
}

/** What `actOnBead` needs; injected so the flow is tested without a real QuickPick or real commands. */
export interface BeadVerbsDeps {
  store: ResolveStore;
  /** Opt-in verb log (bw-estf). Optional; absent is off. */
  verbLog?: VerbLog;
  /** Whether the bead has a live pending ask (`combinedAsks` in extension.ts). */
  asking(id: string): boolean;
  /** No id given (the palette): which bead. */
  pickBead(): Promise<string | undefined>;
  pickVerb(items: VerbPickItem[], placeHolder: string): Thenable<VerbPickItem | undefined>;
  /** The verb's title as the palette shows it (package.json), for its row. */
  titleOf(command: string): string;
  execute(command: string, arg: { id: string; beadState: string }): Thenable<unknown>;
  warn(message: string): void;
}

/**
 * Act on Bead…: resolve the bead now (its state at invocation, not when its id was drawn), offer its verbs, and run the
 * chosen one with `{id, beadState}`, so a command that re-checks state (`pick` in dispatchCommands.ts, `staleReason`)
 * still refuses if the bead moves on while the picker is open. `arg` is a bare id, a bead context, a tree node, or
 * nothing.
 */
export async function actOnBead(deps: BeadVerbsDeps, arg?: Parameters<typeof idOf>[0]): Promise<void> {
  const given = idOf(arg);
  logVerb(deps.verbLog, () => `${BEAD_VERBS_COMMAND} arg=${describeArg(arg)} exit=${given ? 'given' : 'picker-shown'} resolved=${given ?? '-'}`);
  const id = given ?? (await deps.pickBead());
  if (!given) {
    logVerb(deps.verbLog, () => `${BEAD_VERBS_COMMAND} exit=${id ? 'picker-chosen' : 'picker-cancelled'} resolved=${id ?? '-'}`);
  }
  if (!id) {
    return;
  }
  const bead = resolveBead(deps.store, id);
  if (bead.kind === 'unknown') {
    deps.warn(`${id} is not a bead Beadweaver has loaded`);
    return;
  }
  const items = verbsFor(bead, deps.asking(id)).map((command) => ({ label: deps.titleOf(command), command }));
  const chosen = await deps.pickVerb(items, `${id} ${bead.title}`);
  if (chosen) {
    await deps.execute(chosen.command, { id, beadState: bead.kind === 'open' ? bead.state : '' });
  }
}

/** Show Bead…'s picker (the ranked open beads, plus a bead id on the clipboard), for Act on Bead… run with no id. */
export function pickAnyBead(model: DispatchModel | undefined, readClipboard: () => Thenable<string>, warn: (message: string) => void): Promise<string | undefined> {
  if (!model) {
    warn('Beadweaver is still reading the beads; try again in a moment.');
    return Promise.resolve(undefined);
  }
  return pickBead(
    commandCandidates(model, 'show').map(pickItem),
    model.items.map((i) => ({ id: i.id, title: i.title })),
    readClipboard,
    'Act on which bead?',
  );
}

/** Each contributed command's palette title without the `Beadweaver: ` category, from the extension's own manifest. */
export function commandTitles(packageJSON: { contributes?: { commands?: { command: string; title: string }[] } }): (command: string) => string {
  const titles = new Map((packageJSON.contributes?.commands ?? []).map((c) => [c.command, c.title.replace(/^Beadweaver: /, '')]));
  return (command) => titles.get(command) ?? command;
}
