import * as vscode from 'vscode';

/** A bead the clipboard may name: its id and title. */
export interface ClipboardBead {
  id: string;
  title: string;
}

/** What the picker lists: a QuickPickItem that carries the bead id it opens. */
export interface BeadPickItem extends vscode.QuickPickItem {
  id: string;
}

/**
 * The bead the clipboard text names, if any (bw-reme.10). Only a whole trimmed single-line text that is exactly the id of a
 * bead that exists qualifies; anything else (prose around an id, several lines, an unknown id, empty) returns undefined, so
 * arbitrary clipboard text is never shown.
 */
export function clipboardBead(text: string | undefined, known: readonly ClipboardBead[]): ClipboardBead | undefined {
  const t = text?.trim();
  if (!t || /[\r\n]/.test(t)) {
    return undefined;
  }
  return known.find((b) => b.id === t);
}

/**
 * The picker's items for `query`: the clipboard entry first, then `rest` unchanged. The clipboard entry stays while the query is
 * empty or part of its id (so typing the id keeps it) and goes once the user types something else. `alwaysShow` keeps VS Code's
 * own filter from deciding that, since its label is not the bare id.
 */
export function showBeadItems(rest: readonly BeadPickItem[], clip: ClipboardBead | undefined, query: string): BeadPickItem[] {
  const q = query.trim().toLowerCase();
  if (!clip || (q !== '' && !clip.id.toLowerCase().includes(q))) {
    return [...rest];
  }
  return [{ label: `From clipboard: ${clip.id} - ${clip.title}`, id: clip.id, alwaysShow: true }, ...rest];
}

/**
 * Go to bead's picker. The clipboard is read once, here, when the picker opens. With a bead on it, its entry is first and no
 * item is active until the user presses Down, so Down then Enter opens it and a stray Enter opens nothing.
 */
export async function pickBead(
  rest: readonly BeadPickItem[],
  known: readonly ClipboardBead[],
  readClipboard: () => Thenable<string>,
  placeHolder: string,
): Promise<string | undefined> {
  let text: string | undefined;
  try {
    text = await readClipboard();
  } catch {
    text = undefined; // no clipboard, no extra entry; the error would only restate where the text came from
  }
  const clip = clipboardBead(text, known);
  text = undefined;
  const qp = vscode.window.createQuickPick<BeadPickItem>();
  qp.placeholder = placeHolder;
  qp.matchOnDescription = true;
  qp.items = showBeadItems(rest, clip, '');
  if (clip) {
    // No item active until Down: the entry is first, so Down lands on it and Enter opens it (the first entry would otherwise be active already).
    qp.activeItems = [];
  }
  return new Promise<string | undefined>((resolve) => {
    let shown = clip !== undefined;
    qp.onDidChangeValue((value) => {
      const wants = showBeadItems(rest, clip, value)[0]?.alwaysShow === true;
      if (wants !== shown) {
        shown = wants;
        qp.items = showBeadItems(rest, clip, value);
      }
    });
    qp.onDidAccept(() => {
      resolve(qp.selectedItems[0]?.id ?? qp.activeItems[0]?.id);
      qp.hide();
    });
    qp.onDidHide(() => {
      resolve(undefined);
      qp.dispose();
    });
    qp.show();
  });
}
