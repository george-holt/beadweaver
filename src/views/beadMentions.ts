import type { DispatchModel } from '../dispatch/model/dispatch';
import { beadContext, BeadContext } from './beadContext';
import { esc } from './html';

/**
 * Bead mentions (bw-suxd, docs/design/bead-mentions.md): a bead id seen in free text -- a terminal, a session's
 * output, a webview's prose -- becomes something to act on. This file is the shared core: where the ids are, and
 * what the cockpit knows about each one now.
 */

/** One id found in a text: `text.slice(start, end) === id`. */
export interface BeadMention {
  start: number;
  end: number;
  id: string;
}

/**
 * The generic id shape (scripts/metrics/transcripts.js's `ID`): a prefix, a dash, a lowercase/digit body, and any
 * `.n` child suffixes. No prefix is configured; `isKnown` is what keeps a non-bead (`utf-8`, `x-ray`) out. Word-bounded:
 * no id character, `_` or `.` directly before it, and no id character, `_` or `.`+id character directly after, so
 * `bw-kdnqx` is never read as `bw-kdnq` and a sentence's closing period is not part of the id.
 */
const MENTION = /(?<![A-Za-z0-9_.-])[A-Za-z][A-Za-z0-9]*-[a-z0-9]+(?:\.\d+)*(?![A-Za-z0-9_-]|\.[A-Za-z0-9_])/g;

/** Every bead id in `text` that `isKnown` accepts, in order. Ids that resolve nowhere are left alone (the resolve-only rule). */
export function findBeadMentions(text: string, isKnown: (id: string) => boolean): BeadMention[] {
  const found: BeadMention[] = [];
  for (const m of text.matchAll(MENTION)) {
    if (isKnown(m[0])) {
      found.push({ start: m.index, end: m.index + m[0].length, id: m[0] });
    }
  }
  return found;
}

/**
 * What the cockpit knows about a bead now, enough to compute its verbs (`menuFor` in beadContext.ts): an open work
 * item with its dispatch state and the flags its menu reads, an open epic, a closed work item, or nothing at all.
 */
export type ResolvedBead =
  | {
      kind: 'open';
      id: string;
      title: string;
      state: string;
      session: boolean;
      terminal: boolean;
      manual: boolean;
      held: boolean;
      labelConflict: boolean;
      mergedUnverified: boolean;
    }
  | { kind: 'epic'; id: string; title: string }
  | { kind: 'closed'; id: string; title: string }
  | { kind: 'unknown'; id: string };

/** What `resolveBead` needs of the store: its current model, if one has been derived. */
export interface ResolveStore {
  model: Pick<DispatchModel, 'items' | 'closedItems' | 'epics'> | undefined;
}

/** `id` as the store's model has it now: open items first, then open epics, then closed items; unknown otherwise, or with no model yet. */
export function resolveBead(store: ResolveStore, id: string): ResolvedBead {
  const model = store.model;
  const item = model?.items.find((i) => i.id === id);
  if (item) {
    return {
      kind: 'open',
      id,
      title: item.title,
      state: item.state,
      session: Boolean(item.session?.trim()),
      terminal: item.terminal,
      manual: item.manualClaim,
      held: item.onHold,
      labelConflict: item.labelConflict !== undefined,
      mergedUnverified: item.mergedUnverified,
    };
  }
  const epic = model?.epics.find((e) => e.id === id);
  if (epic) {
    return { kind: 'epic', id, title: epic.title };
  }
  const closed = model?.closedItems.find((c) => c.id === id);
  if (closed) {
    return { kind: 'closed', id, title: closed.title };
  }
  return { kind: 'unknown', id };
}

/** What a webview renderer is given to pill ids with: `resolveBead` bound to the store. The default resolves nothing. */
export type MentionResolver = (id: string) => ResolvedBead;
export const RESOLVE_NONE: MentionResolver = (id) => ({ kind: 'unknown', id });

/** The `webview/context` argument for a resolved bead: every flag explicit (bw-suxd.1), so a pill nested in another bead's element inherits none of that bead's. */
function mentionContext(r: Exclude<ResolvedBead, { kind: 'unknown' }>): BeadContext {
  return r.kind === 'open'
    ? beadContext(r.id, r.state, r.session ? r.id : undefined, r.terminal, r.manual, false, r.held)
    : beadContext(r.id, undefined, undefined, false, false, r.kind === 'epic', false);
}

/**
 * `text` as HTML for a webview (bw-suxd.5): escaped throughout, with each id that `resolve` knows wrapped in a focusable
 * `span.bead-pill` carrying its bead's `data-vscode-context`, so right-click (or the context-menu key) gives its verbs.
 * `selfId`, the bead the page is about, stays plain text (never your own id).
 */
export function linkifyBeadIds(text: string, resolve: MentionResolver, selfId?: string): string {
  const resolved = new Map<string, ResolvedBead>();
  const lookup = (id: string): ResolvedBead => resolved.get(id) ?? resolved.set(id, resolve(id)).get(id)!;
  let html = '';
  let at = 0;
  for (const m of findBeadMentions(text, (id) => id !== selfId && lookup(id).kind !== 'unknown')) {
    const r = lookup(m.id) as Exclude<ResolvedBead, { kind: 'unknown' }>;
    html += esc(text.slice(at, m.start));
    html += `<span class="bead-pill" tabindex="0" title="${esc(`${r.title} -- right-click for its verbs`)}" data-vscode-context="${esc(JSON.stringify(mentionContext(r)))}">${esc(m.id)}</span>`;
    at = m.end;
  }
  return html + esc(text.slice(at));
}

/** Whether an id resolves to anything in the store's model as it is now: the `isKnown` for `findBeadMentions`, indexed once per call. */
export function knownIn(store: ResolveStore): (id: string) => boolean {
  const model = store.model;
  const ids = new Set([...(model?.items ?? []), ...(model?.epics ?? []), ...(model?.closedItems ?? [])].map((b) => b.id));
  return (id) => ids.has(id);
}
