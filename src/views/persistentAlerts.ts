/**
 * Persistent alerts (bw-cbxp, docs/design/notifications.md): a condition the user must not miss is raised as an
 * *error* notification with buttons, because VS Code keeps only those on screen until the user dismisses them (a
 * warning or info notification with buttons still fades; an extension cannot set the sticky flag itself). The API
 * cannot withdraw a `showErrorMessage` notification, so one raised for a condition that then clears stays until
 * dismissed; pressing its button then says the problem is gone and does nothing else.
 *
 * `PersistentAlerts.sync(key, alert)` is called with the condition's current value every time it may have changed:
 * an alert is raised once per occurrence (a dismissed one is not raised again while the condition holds), and again
 * only after the condition has cleared and returned. Capacity running out, Backup paused and the merge queue's
 * target branch failing (bw-ycay) are its consumers.
 *
 * No `vscode` import: the extension passes the real window as `AlertPorts`.
 */

import type { CapacityWarning } from './capacityWarning';

export interface AlertPorts {
  /** `vscode.window.showErrorMessage`: resolves with the button pressed, or undefined when dismissed. */
  showError(message: string, ...buttons: string[]): PromiseLike<string | undefined>;
  /** A plain, passing notice (the "that problem is gone" answer). */
  showInfo(message: string): void;
}

/** One alert while its condition holds. */
export interface Alert {
  message: string;
  buttons: readonly string[];
  /** What a button does. Only called while the condition still holds. */
  act(button: string): void;
}

export const ALERT_GONE_MESSAGE = 'That problem is gone, so nothing was changed.';

export class PersistentAlerts {
  /** Keys whose condition holds and whose alert for this occurrence has been raised. */
  private readonly raised = new Set<string>();

  constructor(private readonly ports: AlertPorts) {}

  /** The condition's current value: `undefined` while it does not hold. */
  sync(key: string, alert: Alert | undefined): void {
    if (!alert) {
      this.raised.delete(key);
      return;
    }
    if (this.raised.has(key)) {
      return;
    }
    this.raised.add(key);
    void Promise.resolve(this.ports.showError(alert.message, ...alert.buttons)).then((button) => {
      if (button === undefined) {
        return;
      }
      if (this.raised.has(key)) {
        alert.act(button);
      } else {
        this.ports.showInfo(ALERT_GONE_MESSAGE);
      }
    });
  }

  /** Whether `key`'s alert has been raised for the occurrence now holding. */
  isRaised(key: string): boolean {
    return this.raised.has(key);
  }
}

export const CAPACITY_ALERT_KEY = 'capacity';
export const CAPACITY_OPEN_BUTTON = 'Open Active Beads';

/**
 * Capacity running out (the same condition as the low-fuel warning, `capacityWarning`): the message names the limit
 * and when it runs out. Undefined while neither period is running low, and in API mode, where there is no plan
 * capacity to run out of.
 */
export function capacityAlert(warning: CapacityWarning | undefined, apiMode: boolean, open: () => void): Alert | undefined {
  if (!warning || apiMode) {
    return undefined;
  }
  return {
    message: `Claude capacity is about to run out. ${warning.text}`,
    buttons: [CAPACITY_OPEN_BUTTON],
    act: () => open(),
  };
}

export const BACKUP_ALERT_KEY = 'backup-paused';
export const BACKUP_CHOOSE_BUTTON = 'Choose another destination';
export const BACKUP_STOP_BUTTON = 'Stop backing up';

/** Backup paused: the notice text for the paused state, or undefined while backup is not paused. */
export function backupAlert(notice: { text: string } | undefined, paused: boolean, act: { choose(): void; stop(): void }): Alert | undefined {
  if (!notice || !paused) {
    return undefined;
  }
  return {
    message: notice.text,
    buttons: [BACKUP_CHOOSE_BUTTON, BACKUP_STOP_BUTTON],
    act: (button) => (button === BACKUP_CHOOSE_BUTTON ? act.choose() : act.stop()),
  };
}
