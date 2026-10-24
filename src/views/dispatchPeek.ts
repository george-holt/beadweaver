/**
 * rev-4 §3 card actions on the graph, as pure functions (no DOM, no `vscode`): which key does what to the
 * hovered or focused card, when Peek opens and closes, and where it goes. The page wires events to these.
 */

import { CheckResult, checkSummary } from '../dispatch/verify';
import { CARD_W, GRAPH_SCALE } from './dispatchGraphModel';

/** Peek's width (rev-4 §3) and the card's (§2 card anatomy). */
export const PEEK_W = 340;

/**
 * The one-line verify summary (bw-jmqz.2) Peek shows beneath its reason, once a verify result recorded
 * which checks ran: "Verified: rerun, handoff, evidence, integrity (4 of 4)". Undefined when there is
 * nothing to show, so the caller adds no extra line.
 */
export function peekVerifySummary(checks: CheckResult[] | undefined): string | undefined {
  return checks && checks.length > 0 ? checkSummary(checks) : undefined;
}

export type CardKeyAction = 'sling' | 'togglePeek' | 'open' | 'close';

export interface KeyContext {
  /** Focus is in a text field, textarea, select, checkbox or contenteditable: the keys belong to it. */
  inInput: boolean;
  /** Ctrl, Alt or Meta is held: Ctrl+S is Save, not Sling. */
  mods: boolean;
  /** The hovered card, else the focused one; absent when neither. */
  card?: { state: string };
  peekOpen?: boolean;
}

/** S slings a ready or waiting bead (bw-vddu: queued behind its blockers), Space toggles Peek, Enter opens the bead, Esc closes; none of them inside an input. */
export function cardKeyAction(key: string, ctx: KeyContext): CardKeyAction | undefined {
  if (ctx.inInput || ctx.mods) {
    return undefined;
  }
  switch (key) {
    case 's':
    case 'S':
      return ctx.card?.state === 'ready' || ctx.card?.state === 'waiting' ? 'sling' : undefined;
    case ' ':
      return ctx.card ? 'togglePeek' : ctx.peekOpen ? 'close' : undefined;
    case 'Enter':
      return ctx.card ? 'open' : undefined;
    case 'Escape':
      return 'close';
    default:
      return undefined;
  }
}

export function isInput(el: { tagName: string; isContentEditable: boolean } | null): boolean {
  return el !== null && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName));
}

export type PeekEvent =
  | { type: 'space' | 'select' | 'doubleClick' | 'menu'; id: string }
  | { type: 'escape' | 'closeButton' | 'outsideClick' };

/** The bead Peek shows after `ev`, or undefined when it is closed. Only Space toggles; the other openers never close it. */
export function nextPeek(open: string | undefined, ev: PeekEvent): string | undefined {
  switch (ev.type) {
    case 'space':
      return open === ev.id ? undefined : ev.id;
    case 'select':
    case 'doubleClick':
    case 'menu':
      return ev.id;
    default:
      return undefined;
  }
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), Math.max(lo, hi));

export interface PeekPlacement {
  side: 'left' | 'right';
  /** Canvas px. */
  x: number;
  y: number;
}

/** The canvas-px gap between Peek and its card, and the x left of which it opens to the card's right (rev-4's 8 and 560, at the canvas scale). */
const PEEK_GAP = 8 * GRAPH_SCALE;
const PEEK_RIGHT_BEFORE_X = 560 * GRAPH_SCALE;

/** Beside the card, in canvas px: right of it when card.x < 1120 (left of the Later column), else left; 16 px above its top; clamped to the canvas. */
export function peekPlacement(card: { x: number; y: number }, canvas: { w: number; h: number }, peekH: number): PeekPlacement {
  const side = card.x < PEEK_RIGHT_BEFORE_X ? 'right' : 'left';
  return {
    side,
    x: clamp(side === 'right' ? card.x + CARD_W + PEEK_GAP : card.x - PEEK_W - PEEK_GAP, 0, canvas.w - PEEK_W),
    y: clamp(card.y - PEEK_GAP, 0, canvas.h - peekH),
  };
}

/**
 * Where the placed Peek is drawn in viewport px. It keeps its 340 px at any zoom (legibility, as bw-pqcq's popover
 * did), so only the edge that faces the card goes through the camera: the left edge on the right side, the right
 * edge on the left. At scale 1 with no pan this is `p` itself. Clamped inside the viewport.
 */
export function peekOnScreen(cam: { x: number; y: number; scale: number }, p: PeekPlacement, peekH: number, view: { w: number; h: number }): { x: number; y: number } {
  const x = p.side === 'right' ? cam.x + p.x * cam.scale : cam.x + (p.x + PEEK_W) * cam.scale - PEEK_W;
  return { x: clamp(x, 0, view.w - PEEK_W), y: clamp(cam.y + p.y * cam.scale, 0, view.h - peekH) };
}
