import * as vscode from 'vscode';
import { findBeadMentions, knownIn, ResolveStore } from './beadMentions';
import { BEAD_VERBS_COMMAND } from './beadVerbPicker';
import { SESSION_OUTPUT_SCHEME } from './sessionOutputView';

/** Act on Bead… for `id`, as a `command:` URI an editor link opens (its arguments are the JSON array `[id]`). */
export function beadVerbsUri(id: string): vscode.Uri {
  return vscode.Uri.parse(`command:${BEAD_VERBS_COMMAND}?${encodeURIComponent(JSON.stringify([id]))}`);
}

/**
 * Links on bead ids in a session's output document (bw-suxd.4, docs/design/bead-mentions.md): each id the store knows
 * now becomes a DocumentLink to that bead's Act on Bead… menu. Any other document gets none. The known set is read per
 * call, so an id that becomes known (or stops being known) is linked or unlinked on the document's next refresh.
 */
export class SessionOutputLinks implements vscode.DocumentLinkProvider {
  constructor(private readonly store: ResolveStore) {}

  provideDocumentLinks(document: Pick<vscode.TextDocument, 'uri' | 'getText' | 'positionAt'>): vscode.DocumentLink[] {
    if (document.uri.scheme !== SESSION_OUTPUT_SCHEME) {
      return [];
    }
    return findBeadMentions(document.getText(), knownIn(this.store)).map((m) => {
      const link = new vscode.DocumentLink(new vscode.Range(document.positionAt(m.start), document.positionAt(m.end)), beadVerbsUri(m.id));
      link.tooltip = `Act on ${m.id}`;
      return link;
    });
  }
}

/** Registers {@link SessionOutputLinks} for the output document's scheme only. */
export function registerSessionOutputLinks(store: ResolveStore): vscode.Disposable {
  return vscode.languages.registerDocumentLinkProvider({ scheme: SESSION_OUTPUT_SCHEME }, new SessionOutputLinks(store));
}
