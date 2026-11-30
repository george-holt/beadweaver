/**
 * The explainer film's takes move with the narration's words (bw-zdzd.9): a beat's steps wait for the phrases they
 * illustrate rather than running at the beat's start and holding still. Shared by explainerSections23.demo.ts and
 * explainerSections457.demo.ts; the times come from scripts/demo/explainer/cues.js (BW_EXPLAINER_CUES), the phrases
 * from each take's CUES (BW_EXPLAINER_CUE_PHRASES).
 */

import * as assert from 'assert';
import * as path from 'path';
import { EMPHASIS, CLEAR_EMPHASIS } from './emphasis';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { cueAt } = require(path.join(__dirname, '..', '..', '..', 'scripts', 'demo', 'explainer', 'cues.js')) as {
  cueAt(times: Array<{ w: string; t: number }>, phrase: string): number;
};

/** A cue reached after its words were spoken by more than this: a step that could not keep up with the narration. */
const LATE_MS = 500;

export interface Beat {
  /** Waits, when recording, until the phrase the take's CUES names is spoken; notes it as late if already past. */
  cue(name: string): Promise<void>;
  /** Waits out the rest of the beat's `seconds`. */
  held(seconds: number): Promise<void>;
  /**
   * Restarts the beat's clock now: its cues and hold are timed from here. For a beat whose film opens on the paint of its
   * page (assemble.js REBASED_ON_PAINT, paintCuts; none today): the footage before it is cut, so the narration starts at the
   * paint and a step cued from the mark would land that much early in the film (bw-tuhx).
   */
  rebase(): void;
}

/**
 * The take's beat clock: `beat(mark)` starts a beat, timed from now. `late` collects every cue reached late, for the
 * take's evidence. A dry run (`record` false) does not wait.
 */
export function beatClock(record: boolean): { beat(mark: string): Beat; late: Array<{ mark: string; cue: string; seconds: number }> } {
  const cues = JSON.parse(process.env.BW_EXPLAINER_CUES ?? '{}') as Record<string, Array<{ w: string; t: number }>>;
  const phrases = JSON.parse(process.env.BW_EXPLAINER_CUE_PHRASES ?? '{}') as Record<string, Record<string, string>>;
  const late: Array<{ mark: string; cue: string; seconds: number }> = [];
  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
  const beat = (mark: string): Beat => {
    let start = Date.now();
    return {
      rebase: () => {
        start = Date.now();
      },
      cue: async (name) => {
        const phrase = phrases[mark]?.[name];
        assert.ok(phrase && cues[mark], `no cue ${mark}.${name} (BW_EXPLAINER_CUES, BW_EXPLAINER_CUE_PHRASES)`);
        const at = cueAt(cues[mark], phrase) * 1000;
        const now = Date.now() - start;
        if (record && now - at > LATE_MS) {
          late.push({ mark, cue: name, seconds: Math.round(now - at) / 1000 });
        }
        await sleep(record ? Math.max(0, at - now) : 50);
      },
      held: (seconds) => sleep(record ? Math.max(0, seconds * 1000 - (Date.now() - start)) : 300),
    };
  };
  return { beat, late };
}

/** A page or webview expression: clears every highlight HIGHLIGHT (or OUTLINE_HIGHLIGHT) drew in that document. Returns true. */
export const CLEAR_HIGHLIGHTS = `(() => {
  for (const o of document.querySelectorAll('[data-bw-highlight]')) { o.style.outline = ''; o.style.boxShadow = ''; o.removeAttribute('data-bw-highlight'); }
  return (${CLEAR_EMPHASIS})(document);
})()`;

/**
 * A page or webview expression: a function of one element (and an optional mode, 'block' | 'text' | 'button') that draws
 * the eye to it -- the last highlight in its document cleared, this one scrolled into view and lit as emphasis.ts
 * describes: the rest dimmed and a warm wash for a block, a highlighter swipe for text, a fading ring for a button, chosen
 * by the element unless the mode says. (It was a 3 px gold outline, OUTLINE_HIGHLIGHT below, until the user found that
 * read as an ASCII border, bw-ysqd.) Returns true. A tree reuses its row elements, so a highlight in the sidebar is
 * cleared (CLEAR_HIGHLIGHTS) once its beat ends.
 */
export const HIGHLIGHT = EMPHASIS;

/**
 * The film's old highlight, kept to show beside the new one (emphasisStyles.demo.ts): a 3 px gold outline. The ring is an
 * outline and an inset shadow both: an element inside a clipping box (a state bar's segment, a tree row) loses the outline
 * but keeps the shadow. Not used by any scenario.
 */
export const OUTLINE_HIGHLIGHT = `((el) => {
  for (const o of el.ownerDocument.querySelectorAll('[data-bw-highlight]')) { o.style.outline = ''; o.style.boxShadow = ''; o.removeAttribute('data-bw-highlight'); }
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.style.outline = '3px solid #e5c07b';
  el.style.outlineOffset = '3px';
  el.style.boxShadow = 'inset 0 0 0 3px #e5c07b';
  el.setAttribute('data-bw-highlight', '');
  return true;
})`;
