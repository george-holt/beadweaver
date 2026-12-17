/**
 * An epic's story in the Dependencies view (bw-wwfh): the epic's description, read under its header without opening the
 * bead form. Pure and free of preact / elkjs: the layout reserves the story's height above the epic's beads before
 * anything is drawn, so the height is computed here from the text (never measured from the DOM), and the page draws a
 * box of exactly that height.
 *
 * Three states per epic, one chevron and one link: the Story row shows only the title and a chevron (closed); the
 * chevron opens a preview of the first {@link PREVIEW_LINES} lines; "Show more" opens the whole text, which scrolls
 * inside its box past {@link FULL_MAX_LINES} lines so one long story never takes the whole canvas.
 */
import { GRAPH_SCALE, GROUP_HEAD_H } from './dispatchGraphModel';

export type StoryMode = 'closed' | 'preview' | 'full';

/** The Story row's height, directly under the epic's header strip. */
export const STORY_ROW_H = 12 * GRAPH_SCALE;
export const STORY_ROW_Y = GROUP_HEAD_H;
/** One text line's height, and the padding above and below the text. depGraph.css sets the same numbers. */
export const STORY_LINE_H = 20;
export const STORY_BODY_PAD = 8;
/** The text column's width in px and the characters that fit it (13px text, about 7px a character). */
export const STORY_TEXT_W = 760;
export const STORY_CHARS_PER_LINE = 100;
export const PREVIEW_LINES = 4;
export const FULL_MAX_LINES = 20;

/** The saved per-epic modes: only `preview` and `full` are kept, so a missing or corrupt value leaves every story closed. */
export function restoreStoryModes(saved: unknown): Record<string, StoryMode> {
  const out: Record<string, StoryMode> = {};
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    for (const [id, mode] of Object.entries(saved as Record<string, unknown>)) {
      if (mode === 'preview' || mode === 'full') out[id] = mode;
    }
  }
  return out;
}

/** The modes after the chevron is pressed on `id`: closed opens to the preview, anything open closes. */
export function toggleStory(modes: Readonly<Record<string, StoryMode>>, id: string): Record<string, StoryMode> {
  const next = { ...modes };
  if (next[id]) delete next[id];
  else next[id] = 'preview';
  return next;
}

/** The modes after "Show more" / "Show less" on `id`. */
export function setStoryFull(modes: Readonly<Record<string, StoryMode>>, id: string, full: boolean): Record<string, StoryMode> {
  return { ...modes, [id]: full ? 'full' : 'preview' };
}

/** The story's text: the epic's description, trimmed; empty means the epic has no story and gets no Story row. */
export function storyText(description: string | undefined): string {
  return (description ?? '').replace(/\r\n?/g, '\n').trim();
}

/** How many text lines the story takes at {@link STORY_CHARS_PER_LINE}: each source line wraps, a blank line is a half-line gap. */
export function storyLines(text: string): number {
  let lines = 0;
  for (const line of text.split('\n')) {
    lines += line.trim() === '' ? 0.5 : Math.ceil(line.length / STORY_CHARS_PER_LINE);
  }
  return Math.max(1, Math.ceil(lines));
}

/** Whether the preview clips the story, so "Show more" has something to show. */
export function storyClipped(text: string): boolean {
  return storyLines(text) > PREVIEW_LINES;
}

/** The height of the text box in `mode`: 0 closed, else the visible lines (at most the preview's or the full cap) and the padding. */
export function storyBodyH(text: string, mode: StoryMode): number {
  if (mode === 'closed' || text === '') return 0;
  const cap = mode === 'preview' ? PREVIEW_LINES : FULL_MAX_LINES;
  return Math.min(storyLines(text), cap) * STORY_LINE_H + 2 * STORY_BODY_PAD;
}

/** What the layout adds above an epic's beads for its story: the text box's height, 0 when closed or with no story. */
export function storyPadExtra(description: string | undefined, mode: StoryMode | undefined): number {
  return storyBodyH(storyText(description), mode ?? 'closed');
}

/** A run of inline text: plain, or `strong` / `em` / `code`. */
export interface StorySpan {
  kind: 'text' | 'strong' | 'em' | 'code';
  text: string;
}

export type StoryBlock =
  | { kind: 'heading'; spans: StorySpan[] }
  | { kind: 'paragraph'; spans: StorySpan[] }
  | { kind: 'list'; ordered: boolean; items: StorySpan[][] };

const INLINE = /\*\*([^*]+)\*\*|`([^`]+)`|(?<![*\w])\*([^*\s][^*]*)\*(?!\w)|(?<![_\w])_([^_\s][^_]*)_(?!\w)/g;

/** Inline markdown to spans: **bold**, *italic* / _italic_ and `code`. Anything else is text; nothing is ever HTML. */
export function inlineSpans(src: string): StorySpan[] {
  const out: StorySpan[] = [];
  let at = 0;
  for (const m of src.matchAll(INLINE)) {
    if (m.index! > at) out.push({ kind: 'text', text: src.slice(at, m.index) });
    if (m[1] !== undefined) out.push({ kind: 'strong', text: m[1] });
    else if (m[2] !== undefined) out.push({ kind: 'code', text: m[2] });
    else out.push({ kind: 'em', text: m[3] ?? m[4] });
    at = m.index! + m[0].length;
  }
  if (at < src.length) out.push({ kind: 'text', text: src.slice(at) });
  return out;
}

/** The story as blocks: headings (`#`), bullet and numbered lists, and paragraphs (consecutive lines join with a space). */
export function parseStory(text: string): StoryBlock[] {
  const blocks: StoryBlock[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length > 0) blocks.push({ kind: 'paragraph', spans: inlineSpans(para.join(' ')) });
    para = [];
  };
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    const item = /^([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (line === '') flush();
    else if (heading) {
      flush();
      blocks.push({ kind: 'heading', spans: inlineSpans(heading[1]) });
    } else if (item) {
      flush();
      const ordered = /^\d/.test(item[1]);
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'list' && last.ordered === ordered) last.items.push(inlineSpans(item[2]));
      else blocks.push({ kind: 'list', ordered, items: [inlineSpans(item[2])] });
    } else para.push(line);
  }
  flush();
  return blocks;
}
