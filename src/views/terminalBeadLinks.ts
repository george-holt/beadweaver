import * as vscode from 'vscode';
import type { ResolvedBead, ResolveStore } from './beadMentions';
import { findBeadMentions, knownIn, resolveBead } from './beadMentions';
import { BEAD_VERBS_COMMAND } from './beadVerbPicker';

/** A link on one bead id in a terminal line, carrying the id it opens the verbs of. */
export interface BeadTerminalLink extends vscode.TerminalLink {
  id: string;
}

/** The hover text of a terminal link: `id - state - title`, the state a dispatch state for an open item, else `epic`/`closed`. */
export function linkTooltip(bead: Exclude<ResolvedBead, { kind: 'unknown' }>): string {
  return `${bead.id} - ${bead.kind === 'open' ? bead.state : bead.kind} - ${bead.title}`;
}

/**
 * Terminal links (bw-suxd.3, docs/design/bead-mentions.md): every known bead id in a terminal line is a Ctrl+click
 * link to Act on Bead…. An extension cannot style terminal text or add to its context menu, so this is VS Code's
 * underline-on-hover link plus the verb picker. Ids are found and resolved per line as the terminal asks, against the
 * store's model as it is then; the verbs themselves are computed at click time by Act on Bead….
 */
export class BeadTerminalLinkProvider implements vscode.TerminalLinkProvider<BeadTerminalLink> {
  constructor(
    private readonly store: ResolveStore,
    private readonly execute: (command: string, id: string) => Thenable<unknown> = (command, id) => vscode.commands.executeCommand(command, id),
  ) {}

  provideTerminalLinks(context: Pick<vscode.TerminalLinkContext, 'line'>): BeadTerminalLink[] {
    return findBeadMentions(context.line, knownIn(this.store)).flatMap((m) => {
      const bead = resolveBead(this.store, m.id);
      return bead.kind === 'unknown' ? [] : [{ startIndex: m.start, length: m.end - m.start, tooltip: linkTooltip(bead), id: m.id }];
    });
  }

  async handleTerminalLink(link: BeadTerminalLink): Promise<void> {
    await this.execute(BEAD_VERBS_COMMAND, link.id);
  }
}
