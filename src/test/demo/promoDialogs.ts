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
