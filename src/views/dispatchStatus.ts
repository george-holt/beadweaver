import * as vscode from 'vscode';
import { DispatchModel, NeedsYouEntry } from '../dispatch/model/dispatch';
import { DispatchStore } from '../dispatch/store';
import { ToolVersionGap, toolVersionText, toolVersionTooltip } from '../dispatch/toolVersion';
import { AskSource } from './dispatchTrees';
import type { GuardFrictionAlert } from '../metrics/guardFriction';
import { activeBeadsNeedsYouCount, newNeedsYou, notificationText, parseNotifyOn, statusBarState } from './needsYouModel';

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
  /** The tool's gap to `origin/main` (bw-jhhv.4), read fresh at each render; absent or `undefined` means never promoted. */
  toolVersion?(): ToolVersionGap | undefined;
}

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
    const s = statusBarState(model, asking);
    const gap = deps.toolVersion?.();
    const toolText = toolVersionText(gap);
    const text = `$(beadweaver-mark) ${s.text}`;
    item.text = toolText ? `${text} · ${toolText}` : text;
    item.tooltip = `${s.tooltip} ${toolVersionTooltip(gap)}`;
    item.backgroundColor = s.warning || (gap?.guardrailCount ?? 0) > 0 ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    item.show();
    // The Active Beads pane's own badge (bw-hbeg AC8): exactly the rows under its Needs You group -- pending asks, the
    // beads, the guard-friction row -- not `needsYouBadge`'s status-bar formula.
    const n = activeBeadsNeedsYouCount(model, deps.asks?.pending() ?? [], deps.friction?.());
    deps.setBadge(n > 0 ? { value: n, tooltip: `${n} need${n === 1 ? 's' : ''} you` } : undefined);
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
  render();
  return new vscode.Disposable(() => {
    sub.dispose();
    asksSub?.();
    item.dispose();
  });
}

