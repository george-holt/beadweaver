import * as vscode from 'vscode';
import { registerLoggedCommand } from './verbLog';

/**
 * Beadweaver's one status bar item (bw-gtxu, docs/design/status-bar.md). Off by default
 * (`beadweaver.statusBar.show`): nothing Beadweaver shows needs to be on screen at all times.
 * The dispatch, metric-alert and Backup paused readouts are segments of it, not items of their own.
 *
 * The item NEVER sets `backgroundColor` or `color`: urgency lives in a segment's text and tooltip only. There is
 * deliberately no code path in this file that assigns either property, so no segment can introduce one.
 */
export const STATUS_BAR_SECTION = 'beadweaver.statusBar';
export const STATUS_BAR_SHOW_KEY = 'show';
/** The item's click command: a quick pick of the actions of the segments showing. */
export const STATUS_ACTIONS_COMMAND = 'beadweaver.statusBar.actions';

export interface StatusAction {
  label: string;
  run(): unknown;
}

export interface StatusSegment {
  text: string;
  tooltip?: string;
  /** What selecting the item offers while this segment shows. */
  actions?: readonly StatusAction[];
  /**
   * With one action and no other segment offering any, selecting the item runs that action at once, without the quick pick
   * (`main red` opens the Checks view, bw-dtux).
   */
  direct?: boolean;
}

/** Segments show in this order, whatever order they were set in. */
export const SEGMENT_ORDER = ['main', 'dispatch', 'metrics', 'backup'] as const;
export type SegmentKey = (typeof SEGMENT_ORDER)[number];

export interface StatusBarHub extends vscode.Disposable {
  /** Shows, replaces or (with `undefined`) removes one segment; the item follows. */
  set(key: SegmentKey, segment: StatusSegment | undefined): void;
  /** The one item, for tests: the real API has no visibility getter, so tests wrap its show()/hide(). */
  readonly item: vscode.StatusBarItem;
}

export interface StatusBarHubOptions {
  /** Overrides the click command id; a test registers its own beside the extension's. */
  commandId?: string;
  /** Shows the quick pick and returns the chosen label; default `vscode.window.showQuickPick`. */
  pickAction?(labels: readonly string[]): Thenable<string | undefined>;
}

export function registerStatusBarHub(options: StatusBarHubOptions = {}): StatusBarHub {
  const commandId = options.commandId ?? STATUS_ACTIONS_COMMAND;
  const item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
  item.command = commandId;
  const segments = new Map<SegmentKey, StatusSegment>();
  const showing = (): StatusSegment[] => SEGMENT_ORDER.flatMap((k) => (segments.has(k) ? [segments.get(k)!] : []));
  const enabled = (): boolean => vscode.workspace.getConfiguration(STATUS_BAR_SECTION).get<boolean>(STATUS_BAR_SHOW_KEY, false);

  const render = (): void => {
    const list = showing();
    if (!enabled() || list.length === 0) {
      item.hide();
      return;
    }
    item.text = `$(beadweaver-mark) ${list.map((s) => s.text).join(' · ')}`;
    item.tooltip = list.map((s) => s.tooltip).filter((t): t is string => Boolean(t)).join('\n\n');
    item.show();
  };

  const pick = options.pickAction ?? ((labels: readonly string[]) => vscode.window.showQuickPick([...labels], { placeHolder: 'Beadweaver' }));
  const cmd = registerLoggedCommand(commandId, async () => {
    const actions = showing().flatMap((s) => s.actions ?? []);
    if (actions.length === 0) {
      return;
    }
    if (actions.length === 1 && showing().some((s) => s.direct && s.actions?.length === 1)) {
      await actions[0].run();
      return;
    }
    const chosen = await pick(actions.map((a) => a.label));
    await actions.find((a) => a.label === chosen)?.run();
  });
  const configSub = vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration(STATUS_BAR_SECTION)) {
      render();
    }
  });
  render();
  return {
    item,
    set(key, segment) {
      if (segment) {
        segments.set(key, segment);
      } else {
        segments.delete(key);
      }
      render();
    },
    dispose() {
      configSub.dispose();
      cmd.dispose();
      item.dispose();
    },
  };
}
