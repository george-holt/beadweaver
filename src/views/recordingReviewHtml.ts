/**
 * The before and after player at the top of the decision page's For review (bw-czcn.5,
 * docs/design/dispatch-views.md "Review by recording"): both recordings playing in step, a timeline with one chapter
 * per recorded criterion, and those criteria under it. Markup, style and page script only; the page decides what a
 * criterion's card says (decisionHtml.ts). No `vscode` import.
 */

import * as path from 'path';
import { demoDirOf, demoRelDir } from '../dispatch/demoMedia';
import { readRecording, RECORDING_AFTER, RECORDING_BEFORE, RecordingChapter } from '../dispatch/demoRecording';
import { esc } from './html';

/** A recording as the page plays it: each file already a URI the webview may load. */
export interface ReviewRecording {
  width: number;
  height: number;
  after: string;
  before?: string;
  chapters: RecordingChapter[];
}

/**
 * The recording of bead `id` from its media folder, its files turned into URIs by `uriOf`; undefined when there is none
 * or the reader rejects it (its files then show as plain demo media). The only files `uriOf` is asked for are the
 * folder's own `recording/` files.
 */
export function reviewRecordingOf(dir: string, id: string, acceptanceCriteria: string | undefined, uriOf: (file: string) => string): ReviewRecording | undefined {
  const read = readRecording(dir, id, acceptanceCriteria);
  if (read.kind !== 'recording') {
    return undefined;
  }
  const { after, before, ...rest } = read.recording;
  const uri = (rel: string): string => uriOf(path.join(demoDirOf(dir, id), rel));
  return { ...rest, after: uri(after), ...(before ? { before: uri(before) } : {}) };
}

/** Whether a repo-relative media path is one of bead `id`'s recording files, which the player already shows. */
export function isRecordingFile(rel: string, id: string): boolean {
  const slashed = rel.replace(/\\/g, '/');
  return [RECORDING_AFTER, RECORDING_BEFORE].some((file) => slashed === `${demoRelDir(id)}/${file}`);
}

/** A recorded criterion as the list shows it: the page's own card, and the review note as what to look for. */
export interface RecordedCriterion {
  n: number;
  card: string;
  /** Already HTML. */
  lookFor?: string;
}

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** The player, then the recorded criteria in the order of the chapters, each with its play button. */
export function recordingPlayerHtml(rec: ReviewRecording, criteria: readonly RecordedCriterion[]): string {
  const total = Math.max(...rec.chapters.map((c) => c.end));
  const pct = (s: number): string => `${((100 * s) / total).toFixed(3)}%`;
  const pane = (which: 'before' | 'after', uri: string): string =>
    `<figure class="rv-pane" data-which="${which}"><video class="rv-video" src="${esc(uri)}" style="aspect-ratio:${rec.width}/${rec.height}" preload="auto" muted playsinline></video><figcaption class="rv-which">${which}</figcaption>${which === 'before' ? '<p class="rv-unshown" hidden>The before recording does not show this criterion.</p>' : ''}</figure>`;
  const chapters = rec.chapters
    .map(
      (c, i) =>
        `<button type="button" class="rv-chap" data-chapter="${i}" data-start="${c.start}" data-end="${c.end}" data-before="${c.before}" style="left:${pct(c.start)};width:${pct(c.end - c.start)}" title="Criterion ${c.criterion}, ${clock(c.start)} to ${clock(c.end)}">#${c.criterion}</button>`,
    )
    .join('');
  const byNumber = new Map(criteria.map((c) => [c.n, c]));
  const list = rec.chapters
    .map((chapter, i) => {
      const c = byNumber.get(chapter.criterion);
      if (!c) {
        return '';
      }
      return `<div class="rv-item" data-chapter="${i}"><button type="button" class="btn-secondary rv-play" data-chapter="${i}" aria-label="Play criterion ${c.n}" title="Play this criterion">▶</button><div class="rv-crit">${c.card}${c.lookFor ? `<p class="rv-look"><strong>Look for:</strong> ${c.lookFor}</p>` : ''}<p class="rv-time muted">${clock(chapter.start)} to ${clock(chapter.end)}</p></div></div>`;
    })
    .join('\n');
  return `<div class="rv-player" data-width="${rec.width}">
<p class="rv-label muted" aria-live="polite"></p>
${rec.before === undefined ? '<p class="rv-nobefore muted">There is no before recording: this shows the change after it was made.</p>' : ''}
<div class="rv-screen">${rec.before === undefined ? '' : pane('before', rec.before)}${pane('after', rec.after)}</div>
<div class="rv-transport"><button type="button" class="btn-secondary rv-toggle">Play</button><span class="rv-clock muted">0:00 / ${clock(total)}</span><div class="rv-timeline">${chapters}<span class="rv-head"></span></div></div>
</div>
<div class="rv-list">
${list}
</div>`;
}

/** The narrowest the decision card goes beside the review. */
const CARD = 400;
/** The page's side padding, the webview's scrollbar, and the gap between the card and the review. */
const PAGE_EDGE = 48;
const GAP = 20;

/**
 * The page layout and the player, for a recording `width` pixels wide. The review may grow to hold two recordings side
 * by side. The decision card stays beside it only where that costs the recording nothing: otherwise it goes above, so
 * a recording is never drawn smaller, or stacked, for the card's sake.
 */
export function recordingStyle(width: number): string {
  const one = width + 2;
  const two = 2 * width + 4;
  const widest = Math.max(900, two);
  const beside = (query: string): string =>
    `@media ${query} {
    .decision-page { grid-template-columns: minmax(340px, ${CARD}px) minmax(0, ${widest}px); }
    .decision-card { position: sticky; max-height: calc(100vh - 28px); overflow-y: auto; }
  }`;
  const fitsOne = Math.max(1240, PAGE_EDGE + CARD + GAP + one);
  const fitsTwo = Math.max(1240, PAGE_EDGE + CARD + GAP + two);
  // Between these two widths a single column shows both side by side and two columns would not.
  const oneOnly = fitsOne < PAGE_EDGE + two ? beside(`(min-width: ${fitsOne}px) and (max-width: ${PAGE_EDGE + two - 1}px)`) : '';
  return `
  .decision-page { grid-template-columns: minmax(0, ${widest}px); }
  .decision-card { position: static; max-height: none; max-width: 900px; }
  .group > .group-title, .group > .rows, .rv-list, .rv-others { max-width: 900px; }
  ${oneOnly}
  ${beside(`(min-width: ${fitsTwo}px)`)}
  .review-block { border: 1px solid var(--bw-line); border-radius: var(--r-box, 6px); background: var(--vscode-sideBar-background, transparent); margin-bottom: 8px; overflow: hidden; }
  .rv-label, .rv-nobefore { margin: 0; padding: 6px 12px; }
  /* The footage keeps its own dark surround whatever the theme. Two panes of the recorded width: side by side when both fit, else one above the other. */
  .rv-screen { display: flex; flex-wrap: wrap; justify-content: center; align-items: flex-start; gap: 2px; background: #0d0d0d; }
  .rv-pane { position: relative; flex: 0 1 ${width}px; max-width: ${width}px; min-width: 0; margin: 0; }
  .rv-video { width: 100%; display: block; margin: 0; }
  .rv-which { position: absolute; left: 8px; bottom: 8px; padding: 1px 8px; border: 1px solid #fff5; border-radius: 3px; background: #000a; color: #fff; font-size: var(--fs-meta); font-weight: var(--fw-semibold); text-transform: uppercase; letter-spacing: 0.06em; }
  .rv-unshown { position: absolute; inset: 0; margin: 0; display: flex; align-items: center; justify-content: center; background: #0d0d0de6; color: #fff; }
  .rv-unshown[hidden] { display: none; }
  .rv-transport { display: flex; gap: 10px; align-items: center; padding: 8px 12px; }
  .rv-clock { white-space: nowrap; }
  .rv-timeline { position: relative; flex: 1; height: 28px; }
  .rv-chap { position: absolute; top: 0; bottom: 0; margin: 0; padding: 0 4px; overflow: hidden; text-align: left; border: 1px solid var(--vscode-panel-border, var(--vscode-contrastBorder, currentColor)); border-radius: 3px; background: var(--vscode-editor-background); color: var(--vscode-foreground); cursor: pointer; }
  .rv-chap.current { background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground, var(--vscode-foreground)); border-color: var(--vscode-focusBorder); }
  .rv-head { position: absolute; left: 0; top: -3px; bottom: -3px; width: 2px; background: var(--vscode-foreground); pointer-events: none; }
  .rv-item { display: flex; gap: 8px; align-items: flex-start; padding: 8px 14px; border-top: 1px solid var(--bw-hair); border-left: 3px solid transparent; }
  .rv-item.current { border-left-color: var(--vscode-focusBorder); background: var(--vscode-list-inactiveSelectionBackground, var(--vscode-list-hoverBackground)); }
  .rv-play { margin: 4px 0 0; padding: 2px 8px; }
  .rv-crit { flex: 1; min-width: 0; }
  .rv-crit .ac-card { margin: 0; }
  .rv-look, .rv-time { margin: 2px 0 2px 28px; }
  .rv-others { border-top: 1px solid var(--bw-hair); padding: 8px 14px 10px 34px; }
  .rv-others h3 { margin: 0 0 4px; }
`;
}

/**
 * The player's wiring: the two recordings are driven from the after one, the criterion being played is highlighted, and
 * the label says how large the recording is drawn and how the two are arranged. The moment is kept in the webview's
 * state, so a redraw of the page does not send the user back to the start.
 */
export const RECORDING_SCRIPT = `
(() => {
  const player = document.querySelector('.rv-player');
  if (!player) { return; }
  const width = Number(player.getAttribute('data-width'));
  const panes = Array.from(player.querySelectorAll('.rv-pane'));
  const videos = panes.map((p) => p.querySelector('video'));
  const after = videos[videos.length - 1];
  const chapters = Array.from(player.querySelectorAll('.rv-chap'));
  const items = Array.from(document.querySelectorAll('.rv-item'));
  const unshown = player.querySelector('.rv-unshown');
  const toggle = player.querySelector('.rv-toggle');
  const head = player.querySelector('.rv-head');
  const total = Math.max(...chapters.map((c) => Number(c.getAttribute('data-end'))));
  const clock = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  const draw = () => {
    const t = after.currentTime;
    let current = 0;
    chapters.forEach((c, i) => { if (t + 0.05 >= Number(c.getAttribute('data-start'))) { current = i; } });
    chapters.forEach((c, i) => c.classList.toggle('current', i === current));
    items.forEach((el) => el.classList.toggle('current', Number(el.getAttribute('data-chapter')) === current));
    if (unshown) { unshown.hidden = chapters[current].getAttribute('data-before') === 'true'; }
    head.style.left = Math.min(100, 100 * t / total) + '%';
    player.querySelector('.rv-clock').textContent = clock(t) + ' / ' + clock(total);
    toggle.textContent = after.paused ? 'Play' : 'Pause';
  };
  const seek = (t) => { videos.forEach((v) => { v.currentTime = t; }); };
  const play = () => { videos.forEach((v) => { v.play().catch(() => {}); }); };
  const pause = () => { videos.forEach((v) => v.pause()); };
  const frame = () => {
    videos.forEach((v) => { if (v !== after && !v.ended && Math.abs(v.currentTime - after.currentTime) > 0.1) { v.currentTime = after.currentTime; } });
    draw();
    if (!after.paused) { requestAnimationFrame(frame); }
  };
  after.addEventListener('play', () => requestAnimationFrame(frame));
  ['pause', 'seeked', 'ended'].forEach((type) => after.addEventListener(type, draw));
  after.addEventListener('pause', () => { videos.forEach((v) => v.pause()); vscode.setState(Object.assign({}, vscode.getState(), { recordingAt: after.currentTime })); });
  toggle.addEventListener('click', () => {
    if (!after.paused) { pause(); return; }
    if (after.ended || after.currentTime >= total) { seek(0); }
    play();
  });
  document.querySelectorAll('.rv-play').forEach((b) => b.addEventListener('click', () => {
    seek(Number(chapters[Number(b.getAttribute('data-chapter'))].getAttribute('data-start')));
    play();
  }));
  chapters.forEach((c) => c.addEventListener('click', (e) => {
    const box = c.getBoundingClientRect();
    const share = e.detail === 0 ? 0 : Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    const start = Number(c.getAttribute('data-start'));
    seek(start + share * (Number(c.getAttribute('data-end')) - start));
  }));
  const label = () => {
    const shown = panes[panes.length - 1].clientWidth;
    if (!shown) { return; }
    const size = shown >= width - 0.5 ? 'Shown at the size it was recorded' : 'Shown at ' + Math.floor(100 * shown / width) + '% of the size it was recorded';
    const arrangement = panes.length < 2 ? '' : panes[1].offsetTop > panes[0].offsetTop ? ', before above after' : ', side by side';
    player.querySelector('.rv-label').textContent = size + arrangement;
  };
  new ResizeObserver(label).observe(player);
  const held = (vscode.getState() || {}).recordingAt;
  if (held > 0) { after.addEventListener('loadedmetadata', () => seek(held), { once: true }); }
  label();
  draw();
})();
`;
