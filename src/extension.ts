import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext): void {
  context.subscriptions.push(
    vscode.commands.registerCommand('beadweaver.ping', () => {
      void vscode.window.showInformationMessage('Beadweaver is active.');
    }),
  );
}

export function deactivate(): void {}
