/**
 * VS Code refuses modal dialogs while an extension-test run is hosting it, so the one-time "Before Beadweaver
 * starts its first AI session" disclosure (bw-cgns, dispatchCommands.ts `confirmDispatchPolicy`) would otherwise
 * make the very first `sling`/`slingBatch` in a fresh profile decline silently (the refused modal resolves to
 * `undefined`, read as "not agreed"). Answered here instead of in a real dialog -- the same substitution
 * flagship.demo.ts and reviewAtMerge.demo.ts already make for their own modals (bw-vzhd.13).
 */
import * as vscode from 'vscode';

const DISPATCH_POLICY_MESSAGE = 'Before Beadweaver starts its first AI session';

export function autoAcceptDispatchPolicy(): void {
  const win = vscode.window as unknown as { showWarningMessage: (...a: unknown[]) => Thenable<unknown> };
  const original = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: unknown, ...rest: unknown[]) => {
    if (message === DISPATCH_POLICY_MESSAGE) {
      return Promise.resolve('Continue');
    }
    return original(message, ...rest);
  };
}

/**
 * Promo footage must stay on the cockpit, with nothing else drawing attention over it (bw-vzhd.19): a bead's own
 * state-change toasts (e.g. "<id>: dispatch-needs-merge", notify.ts's `info`/`notify` wiring in extension.ts) are
 * real `vscode.window.showInformationMessage` calls, so `notifications.clearAll` at the suite's start
 * (src/test/demo/index.ts, bw-jbdn) never catches one raised later, mid-scenario -- it is swallowed here instead,
 * at the only place every one of them has to pass through.
 */
/** Every toast `suppressNotificationToasts` swallowed, oldest first: off screen, but still evidence when a step fails. */
export const suppressedToasts: string[] = [];

export function suppressNotificationToasts(): void {
  const win = vscode.window as unknown as {
    showInformationMessage: (...a: unknown[]) => Thenable<unknown>;
    showWarningMessage: (...a: unknown[]) => Thenable<unknown>;
  };
  win.showInformationMessage = (message: unknown) => {
    suppressedToasts.push(String(message));
    return Promise.resolve(undefined);
  };
  // Warning toasts too (e.g. mergeWatcher.ts's "merged, acceptance criteria not confirmed", raised by a watcher pass
  // racing the merge queue's own close). Modal dialogs and the dispatch-policy question still go to whatever
  // answered them before (autoAcceptDispatchPolicy, when called first): only a non-modal toast is swallowed.
  const warn = win.showWarningMessage.bind(vscode.window);
  win.showWarningMessage = (message: unknown, ...rest: unknown[]) => {
    const modal = rest.some((r) => typeof r === 'object' && r !== null && (r as { modal?: boolean }).modal === true);
    if (modal || message === DISPATCH_POLICY_MESSAGE) {
      return warn(message, ...rest);
    }
    suppressedToasts.push(String(message));
    return Promise.resolve(undefined);
  };
}
