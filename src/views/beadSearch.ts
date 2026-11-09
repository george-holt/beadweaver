/**
 * The sidebar search box (bw-fffn): paste an id or a piece of a title, press Search, get the bead. Matching is on id and title
 * only, because the model keeps no whole description (the human chose this over an excerpt or a bd call per search).
 * Nothing here imports `vscode`, so the matching and the action are testable with plain fakes.
 */

/** The slice of the dispatch model the search reads: open beads, open epics and closed beads. */
export interface SearchModel {
  items: readonly { id: string; title: string; issueType: string }[];
  epics: readonly { id: string; title: string }[];
  closedItems: readonly { id: string; title: string; issueType: string }[];
}

export type SearchKind = 'open' | 'epic' | 'closed';

export interface SearchMatch {
  id: string;
  title: string;
  kind: SearchKind;
}

/**
 * Beads whose id or title contains every word of `text` (case-insensitive): open beads first, then open epics, then
 * closed beads (ranking orders, nothing filters). Blank text matches nothing.
 */
export function searchBeads(model: SearchModel, text: string): SearchMatch[] {
  const words = text.toLowerCase().split(/\s+/).filter((w) => w !== '');
  if (words.length === 0) {
    return [];
  }
  const hit = (b: { id: string; title: string }): boolean => {
    const hay = `${b.id} ${b.title}`.toLowerCase();
    return words.every((w) => hay.includes(w));
  };
  const seen = new Set<string>();
  const out: SearchMatch[] = [];
  const add = (list: readonly { id: string; title: string }[], kind: SearchKind): void => {
    for (const b of list) {
      if (!seen.has(b.id) && hit(b)) {
        seen.add(b.id);
        out.push({ id: b.id, title: b.title, kind });
      }
    }
  };
  add(model.items, 'open');
  add(model.epics, 'epic');
  add(model.closedItems, 'closed');
  return out;
}

export interface SearchDeps {
  model(): SearchModel | undefined;
  /** Open the bead the way Show Bead… does. */
  show(id: string): Promise<void>;
  /** The pick list for several matches; the chosen id, or undefined when cancelled. */
  pick(matches: readonly SearchMatch[]): Thenable<string | undefined> | Promise<string | undefined>;
  inform(message: string): void;
}

/** The Search action: blank does nothing, one match opens, several ask, none says so naming the text. */
export async function runBeadSearch(text: string, deps: SearchDeps): Promise<void> {
  const q = text.trim();
  if (q === '') {
    return;
  }
  const model = deps.model();
  if (!model) {
    deps.inform('Beadweaver is still reading the beads; try again in a moment.');
    return;
  }
  const matches = searchBeads(model, q);
  if (matches.length === 0) {
    deps.inform(`No bead matches "${q}".`);
    return;
  }
  const id = matches.length === 1 ? matches[0].id : await deps.pick(matches);
  if (id) {
    await deps.show(id);
  }
}
