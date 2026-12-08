import * as vscode from 'vscode';
import { DispatchModel, NeedsYouEntry } from '../dispatch/model/dispatch';
import { DispatchStore } from '../dispatch/store';
import { stateToken } from '../dispatch/model/stateColours';
import { LocalMainBehind, localMainBehindText, localMainBehindTooltip } from '../dispatch/localMainBehind';
import { ToolVersionGap, toolVersionText, toolVersionTooltip } from '../dispatch/toolVersion';
import { AskSource } from './dispatchTrees';
import type { GuardFrictionAlert } from '../metrics/guardFriction';
import type { CapacityAsk } from '../dispatch/capacityGate';
import { activeBeadsNeedsYouCount, type NeedsYouChild, newNeedsYou, notificationText, parseNotifyOn, statusBarState } from './needsYouModel';

/** Until the Dispatch panel exists (bw-bhmc.7), a click on the status bar item opens the Active Beads pane. */
export const STATUS_CLICK_COMMAND = 'beadweaver.activeBeads.focus';

export interface StatusDeps {
  store: DispatchStore;
  /** Gives the Active Beads pane's badge, which VS Code folds into the activity-bar icon. */
  setBadge(badge: { value: number; tooltip: string } | undefined): void;
  /** `beadweaver.notifications.notifyOn`, read at each change. */
  notifyOn(): unknown;
  notify(message: string, entry: NeedsYouEntry): void;
  /** Pending asks of dispatched sessions: counted in the badge and the status bar (bw-qjxw.2). */
  asks?: AskSource;
  /** The guard-friction alert (bw-vzgs.8): its Needs You row counts in the badge too (bw-hbeg). */
  friction?: () => GuardFrictionAlert | undefined;
  /** The wait queue's capacity ask (bw-yjdk.4): counted in the badge and the bar like any Needs You row. */
  capacityAsk?: () => CapacityAsk | undefined;
  /** Beads held at the Launch gate (bw-uvke.12), counted as Needs You rows. */
  launchRows?: () => readonly NeedsYouChild[];
  /** The tool's gap to `origin/main` (bw-jhhv.4), read fresh at each render; absent or `undefined` means never promoted. */
  toolVersion?(): ToolVersionGap | undefined;
  /** Local main's lag behind origin/main and what blocks the fast-forward (bw-dkue); `undefined` while level. */
  localMainBehind?(): LocalMainBehind | undefined;
}

/** The status bar's pending-push count (bw-mjzh.2): how many merged beads are not on origin yet. */
export const pushPendingText = (n: number): string => `${n} push pending`;
export const pushPendingTooltip = (n: number): string =>
  `${n} merged bead${n === 1 ? '' : 's'} landed here but ${n === 1 ? 'is' : 'are'} not on origin yet (it could not be reached); the next land pushes ${n === 1 ? 'it' : 'them'}.`;

/** The status bar item, the badge and the notifications, all re-derived from the store's model on each change. */
export function registerDispatchStatus(deps: StatusDeps): vscode.Disposable {
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  item.command = STATUS_CLICK_COMMAND;
  let previous: readonly NeedsYouEntry[] | undefined;

  const render = (): void => {
    const model = deps.store.model;
    if (!model) {
      item.hide();
      deps.setBadge(undefined);
      previous = undefined;
      return;
    }
    const asking = deps.asks?.pending().length ?? 0;
    // One count for the bar, the badge and the sidebar group (bw-hfze.3): the Needs You rows.
    const n = activeBeadsNeedsYouCount(model, deps.asks?.pending() ?? [], deps.friction?.(), deps.capacityAsk?.(), deps.launchRows?.());
    const s = statusBarState(model, asking, Date.now(), n);
    // bw-gzbe: a hidden segment contributes no text, no tooltip line and no warning colour.
    const settings = vscode.workspace.getConfiguration('beadweaver.statusBar');
    const gap = settings.get<boolean>('showToolVersion', true) ? deps.toolVersion?.() : undefined;
    const toolText = toolVersionText(gap);
    const stuck = settings.get<boolean>('showMainBehind', true) ? deps.localMainBehind?.() : undefined;
    const stuckText = localMainBehindText(stuck);
    const toolTip = settings.get<boolean>('showToolVersion', true) ? ` ${toolVersionTooltip(gap)}` : '';
    const text = `$(beadweaver-mark) ${s.text}`;
    const withTool = toolText ? `${text} · ${toolText}` : text;
    const withStuck = stuckText ? `${withTool} · ${stuckText}` : withTool;
    // Lands that stand locally but could not be pushed (bw-mjzh.2): a count, so the human knows origin is behind.
    const pending = model.pushPending ?? 0;
    item.text = pending > 0 ? `${withStuck} · ${pushPendingText(pending)}` : withStuck;
    item.tooltip = `${s.tooltip}${toolTip}${stuck ? ` ${localMainBehindTooltip(stuck)}` : ''}${pending > 0 ? ` ${pushPendingTooltip(pending)}` : ''}`;
    // bw-hfze.7: the count of beads that need the user is the Needs the user colour on its text; the background is the
    // Engine alert row's alone (capacity, tool version, main behind, push pending), so the two are never one hue.
    const engineAlert = s.warning || (gap?.guardrailCount ?? 0) > 0 || Boolean(stuck) || pending > 0;
    item.backgroundColor = engineAlert ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    // On the warning background the item keeps its own foreground (orange text on yellow would not read).
    item.color = n > 0 && !engineAlert ? new vscode.ThemeColor(stateToken('needs-user')) : undefined;
    // bw-jaqb: showDispatchItem hides the whole item; the badge and notifications below are unchanged.
    if (settings.get<boolean>('showDispatchItem', true)) {
      item.show();
    } else {
      item.hide();
    }
    // The Active Beads pane's badge (bw-hbeg AC8): the same number.
    deps.setBadge(n > 0 ? { value: n, tooltip: `${n} need${n === 1 ? 's' : ''} the user` } : undefined);
    raise(model);
  };

  const raise = (model: DispatchModel): void => {
    const titles = new Map(model.items.map((i) => [i.id, i.title]));
    for (const entry of newNeedsYou(previous, model.needsYou, parseNotifyOn(deps.notifyOn()))) {
      deps.notify(notificationText(entry, titles.get(entry.id) ?? ''), entry);
    }
    previous = model.needsYou;
  };

  const sub = deps.store.onDidChange(render);
  const asksSub = deps.asks?.onDidChange(render);
  const configSub = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('beadweaver.statusBar')) {
      render();
    }
  });
  render();
  return new vscode.Disposable(() => {
    sub.dispose();
    configSub.dispose();
    asksSub?.();
    item.dispose();
  });
}

