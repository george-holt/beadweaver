/**
 * The before and after player at the top of the decision page's For review (bw-czcn.5,
 * docs/design/dispatch-views.md "Review by recording"): both recordings playing in step, a timeline with one chapter
 * per recorded criterion, and those criteria under it. Markup, style and page script only; the page decides what a
 * criterion's card says (decisionHtml.ts). No `vscode` import.
 */

import * as path from 'path';
import { demoDirOf, demoRelDir } from '../dispatch/demoMedia';
import { readRecording, RECORDING_AFTER, RECORDING_BEFORE, RecordingChapter } from '../dispatch/demoRecording';
import { RecordingSide, SeenMap } from '../dispatch/recordingWatch';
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
  /** Looks right and Not right (bw-rabb), last under the criterion; HTML. */
  controls?: string;
}

const clock = (s: number): string => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** A recorded criterion's "seen" marks (bw-czcn.7): one for each recording that shows it. The page script updates them. */
function seenMarks(chapter: RecordingChapter, seen: SeenMap): string {
  const sides: RecordingSide[] = chapter.before ? ['before', 'after'] : ['after'];
  const marks = sides.map((which) => {
    const on = seen[chapter.criterion]?.[which] === true;
    return `<span class="seen" data-seen="${which}" data-on="${on}">${on ? `✓ ${which} seen` : `○ ${which} not seen yet`}</span>`;
  });
  return `<p class="rv-seen muted">${marks.join(' ')}</p>`;
}

/**
 * The player, then the recorded criteria in the order of the chapters, each with its play button. `seen` (bw-czcn.7) adds
 * each one's marks; without it nothing is kept and none is shown.
 */
export function recordingPlayerHtml(rec: ReviewRecording, criteria: readonly RecordedCriterion[], seen?: SeenMap): string {
  const total = Math.max(...rec.chapters.map((c) => c.end));
  const pct = (s: number): string => `${((100 * s) / total).toFixed(3)}%`;
  const pane = (which: 'before' | 'after', uri: string): string =>
    `<figure class="rv-pane" data-which="${which}"><video class="rv-video" src="${esc(uri)}" style="aspect-ratio:${rec.width}/${rec.height}" preload="auto" muted playsinline></video><figcaption class="rv-which">${which}</figcaption>${which === 'before' ? '<p class="rv-unshown" hidden>The before recording does not show this criterion.</p>' : ''}</figure>`;
  const chapters = rec.chapters
    .map(
      (c, i) =>
        `<button type="button" class="rv-chap" data-chapter="${i}" data-criterion="${c.criterion}" data-start="${c.start}" data-end="${c.end}"data-before="${c.before}" style="left:${pct(c.start)};width:${pct(c.end - c.start)}" title="Criterion ${c.criterion}, ${clock(c.start)} to ${clock(c.end)}">#${c.criterion}</button>`,
    )
    .join('');
  const byNumber = new Map(criteria.map((c) => [c.n, c]));
  const list = rec.chapters
    .map((chapter, i) => {
      const c = byNumber.get(chapter.criterion);
      if (!c) {
        return '';
      }
      return `<div class="rv-item" data-chapter="${i}"><button type="button" class="btn-secondary rv-play" data-chapter="${i}" aria-label="Play criterion ${c.n}" title="Play this criterion">▶</button><div class="rv-crit">${c.card}${c.lookFor ? `<p class="rv-look"><strong>Look for:</strong> ${c.lookFor}</p>` : ''}<p class="rv-time muted">${clock(chapter.start)} to ${clock(chapter.end)}</p>${seen ? seenMarks(chapter, seen) : ''}${c.controls ?? ''}</div></div>`;
    })
    .join('\n');
  const none = rec.before === undefined ? ' disabled title="There is no before recording to compare with."' : '';
  const which = (value: 'before' | 'after', text: string): string =>
    `<button type="button" class="btn-secondary rv-${value}" aria-pressed="false"${none}>${text}</button>`;
  return `<div class="rv-player" data-width="${rec.width}" data-height="${rec.height}">
<div class="rv-toolbar"><span class="rv-seg" role="group" aria-label="Which recording">${which('before', 'Before')}${which('after', 'After')}</span><label class="muted">Compare <select class="rv-mode"${none}><option value="side">Both at once</option><option value="switch">Switch between them</option><option value="sequence">Play before, then after</option></select></label><span class="rv-label muted" aria-live="polite"></span><button type="button" class="btn-secondary rv-fill-button" title="Fill the editor (F)">Fill the editor</button></div>
${rec.before === undefined ? '<p class="rv-nobefore muted">There is no before recording: this shows the change after it was made.</p>' : ''}
<div class="rv-screen">${rec.before === undefined ? '' : pane('before', rec.before)}${pane('after', rec.after)}</div>
<div class="rv-transport"><button type="button" class="btn-secondary rv-toggle">Play</button><span class="rv-clock muted">0:00 / ${clock(total)}</span><div class="rv-timeline">${chapters}<span class="rv-head"></span></div></div>
<p class="rv-hint muted"><kbd>Space</kbd> play or pause <kbd>B</kbd> switch before and after at the same moment <kbd>←</kbd> <kbd>→</kbd> previous or next criterion <kbd>F</kbd> fill the editor <kbd>Esc</kbd> back to the page</p>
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
  .rv-nobefore { margin: 0; padding: 6px 12px; }
  .rv-toolbar { display: flex; flex-wrap: wrap; gap: 12px; align-items: center; padding: 8px 12px; }
  .rv-toolbar button { margin: 0; }
  .rv-seg { display: inline-flex; gap: 2px; }
  .rv-seg button[aria-pressed="true"] { background: var(--vscode-button-background); color: var(--vscode-button-foreground); outline: 1px solid var(--vscode-contrastActiveBorder, transparent); }
  .rv-mode { font: inherit; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-input-border, transparent); }
  .rv-label { flex: 1; text-align: right; }
  .rv-hint { margin: 0; padding: 0 12px 8px; font-size: var(--fs-meta); }
  .rv-hint kbd { border: 1px solid var(--vscode-widget-border, currentColor); border-radius: 3px; padding: 0 4px; margin-left: 8px; }
  .rv-pane[hidden] { display: none; }
  /* Fill the editor (bw-czcn.6): the recording, the timeline and the criterion being watched; the script sizes the panes. */
  .review-block.rv-fill { position: fixed; inset: 0; z-index: 20; margin: 0; border: 0; border-radius: 0; display: flex; flex-direction: column; background: var(--vscode-editor-background); }
  .rv-fill .rv-player { flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .rv-fill .rv-screen { flex: 1 1 0; min-height: 0; overflow: hidden; flex-wrap: nowrap; align-items: center; }
  .rv-fill .rv-list { flex: none; max-height: 35%; max-width: none; overflow-y: auto; }
  .rv-fill .rv-item:not(.current), .rv-fill .rv-others, .rv-fill .rv-hint { display: none; }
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
  .rv-look, .rv-time, .rv-seen { margin: 2px 0 2px 28px; }
  .rv-seen .seen { margin-right: 12px; white-space: nowrap; }
  .rv-seen .seen[data-on="true"] { color: var(--vscode-testing-iconPassed, inherit); }
  .rv-others { border-top: 1px solid var(--bw-hair); padding: 8px 14px 10px 34px; }
  .rv-others h3 { margin: 0 0 4px; }
`;
}

/**
 * The player's wiring: the two recordings are driven from the after one, the criterion being played is highlighted, and
 * the label says how large the recording is drawn and how the two are arranged. Both always play in step, so showing one
 * at a time (the switch, or before then after) only hides the other and the moment is kept by itself. The moment, the way
 * of comparing and Fill the editor are kept in the webview's state, so a redraw of the page does not lose them.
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
  const height = Number(player.getAttribute('data-height'));
  const block = document.querySelector('.review-block');
  const screen = player.querySelector('.rv-screen');
  const select = player.querySelector('.rv-mode');
  const fillButton = player.querySelector('.rv-fill-button');
  const buttons = { before: player.querySelector('.rv-before'), after: player.querySelector('.rv-after') };
  const startOf = (i) => Number(chapters[i].getAttribute('data-start'));
  const endOf = (i) => Number(chapters[i].getAttribute('data-end'));
  const chapterAt = (t) => chapters.reduce((found, c, i) => (t + 0.05 >= startOf(i) ? i : found), 0);
  const saved = vscode.getState() || {};
  const two = panes.length > 1;
  let mode = two && ['switch', 'sequence'].includes(saved.recordingMode) ? saved.recordingMode : 'side';
  // The recording shown when only one is: the user's choice, or the half of the sequence being played.
  let side = two && saved.recordingShown === 'before' ? 'before' : 'after';
  let fill = false;
  let clip = chapterAt(saved.recordingAt || 0);
  let running = false;
  let pageScroll = 0;
  const keep = (more) => vscode.setState(Object.assign({}, vscode.getState(), more));
  const visible = () => (mode === 'side' ? panes : panes.filter((p) => p.getAttribute('data-which') === side));
  const label = () => {
    const shown = visible();
    const drawn = shown[shown.length - 1].clientWidth;
    if (!drawn) { return; }
    const size = Math.abs(drawn - width) < 1.5 ? 'Shown at the size it was recorded' : 'Shown at ' + Math.floor(100 * drawn / width) + '% of the size it was recorded';
    const arrangement = shown.length < 2 ? '' : shown[1].offsetTop > shown[0].offsetTop ? ', before above after' : ', side by side';
    player.querySelector('.rv-label').textContent = size + arrangement;
  };
  // On the page the stylesheet sizes the panes, never above the recorded size; filling the editor may draw them at twice it.
  const layout = () => {
    const shown = visible();
    panes.forEach((p) => { p.style.width = ''; p.style.flex = ''; p.style.maxWidth = ''; });
    screen.style.flexDirection = '';
    if (fill) {
      const n = shown.length;
      const w = screen.clientWidth;
      const h = screen.clientHeight;
      const fit = (cols, rows) => Math.min(2, (w - 2 * (cols - 1)) / (cols * width), (h - 2 * (rows - 1)) / (rows * height));
      const stacked = n === 2 && fit(1, 2) > fit(2, 1);
      const scale = Math.max(0.2, n === 1 ? fit(1, 1) : stacked ? fit(1, 2) : fit(2, 1));
      screen.style.flexDirection = stacked ? 'column' : 'row';
      shown.forEach((p) => { p.style.flex = 'none'; p.style.maxWidth = 'none'; p.style.width = Math.floor(width * scale) + 'px'; });
    }
    label();
  };
  // What was watched (bw-czcn.7): for each pane, the moment from which it has been on screen without a jump. A clip is
  // seen in a recording once that moment is at or before its start and playback has reached its end.
  const since = panes.map(() => null);
  const line = document.querySelector('#watch-line');
  // The Wait setting: Merge and Accept and defer stay disabled while anything is unwatched; Reject never is.
  const tally = () => {
    if (!line) { return; }
    const left = items.filter((item) => Array.from(item.querySelectorAll('.seen')).some((m) => m.getAttribute('data-on') !== 'true')).length;
    const waits = left > 0 && line.getAttribute('data-wait') === 'true';
    line.textContent = left > 0 ? line.getAttribute('data-text').replace('{n}', String(left)) : '';
    line.hidden = left === 0;
    ['#btn-merge', '#btn-defer'].forEach((id) => {
      const button = document.querySelector(id);
      if (button) { button.disabled = waits; if (!waits) { button.title = ''; } }
    });
  };
  const mark = (i, which) => {
    const item = items.find((el) => Number(el.getAttribute('data-chapter')) === i);
    const chip = item && item.querySelector('.seen[data-seen="' + which + '"]');
    if (!chip || chip.getAttribute('data-on') === 'true') { return; }
    chip.setAttribute('data-on', 'true');
    chip.textContent = '✓ ' + which + ' seen';
    vscode.postMessage({ type: 'watched', criterion: Number(chapters[i].getAttribute('data-criterion')), which });
    tally();
  };
  const watched = () => {
    if ((after.paused && !after.ended) || document.hidden) { return; }
    const t = after.ended ? total : after.currentTime;
    panes.forEach((p, k) => {
      if (since[k] === null) { return; }
      const which = p.getAttribute('data-which');
      chapters.forEach((c, i) => {
        if (since[k] <= startOf(i) + 0.5 && t >= endOf(i) - 0.3 && (which === 'after' || c.getAttribute('data-before') === 'true')) { mark(i, which); }
      });
    });
  };
  const arrange = () => {
    const shown = visible();
    panes.forEach((p, k) => {
      p.hidden = !shown.includes(p);
      since[k] = p.hidden ? null : since[k] ?? after.currentTime;
    });
    Object.keys(buttons).forEach((which) => buttons[which].setAttribute('aria-pressed', String(mode !== 'side' && side === which)));
    select.value = mode;
    keep({ recordingMode: mode, recordingShown: side });
    layout();
  };
  const startPass = (i) => {
    clip = i;
    side = two && chapters[i].getAttribute('data-before') === 'true' ? 'before' : 'after';
    arrange();
  };
  const draw = () => {
    const t = after.currentTime;
    const current = mode === 'sequence' && running ? clip : chapterAt(t);
    chapters.forEach((c, i) => c.classList.toggle('current', i === current));
    items.forEach((el) => el.classList.toggle('current', Number(el.getAttribute('data-chapter')) === current));
    if (unshown) { unshown.hidden = chapters[current].getAttribute('data-before') === 'true'; }
    head.style.left = Math.min(100, 100 * t / total) + '%';
    player.querySelector('.rv-clock').textContent = clock(t) + ' / ' + clock(total);
    toggle.textContent = after.paused ? 'Play' : 'Pause';
  };
  const moveTo = (t) => {
    videos.forEach((v) => { v.currentTime = t; });
    panes.forEach((p, k) => { since[k] = p.hidden ? null : t; });
  };
  // The user choosing a moment: in the sequence that starts the clip holding it again, from before.
  const seek = (t) => {
    moveTo(t);
    if (mode === 'sequence') { startPass(chapterAt(t)); }
    draw();
  };
  const play = () => { running = true; videos.forEach((v) => { v.play().catch(() => {}); }); };
  const pause = () => { running = false; videos.forEach((v) => v.pause()); };
  const togglePlay = () => {
    if (!after.paused) { pause(); return; }
    if (after.ended || after.currentTime >= total - 0.05) { seek(0); }
    play();
  };
  // Before then after: at the end of a clip, the same clip from the after recording, then the next criterion's.
  const advance = () => {
    if (mode !== 'sequence' || !running || (!after.ended && after.currentTime < endOf(clip) - 0.05)) { return; }
    if (side === 'before') {
      side = 'after';
      arrange();
    } else if (clip < chapters.length - 1) {
      startPass(clip + 1);
    } else {
      pause();
      return;
    }
    moveTo(startOf(clip));
    play();
  };
  const frame = () => {
    watched();
    advance();
    videos.forEach((v) => { if (v !== after && !v.ended && Math.abs(v.currentTime - after.currentTime) > 0.1) { v.currentTime = after.currentTime; } });
    draw();
    if (!after.paused) { requestAnimationFrame(frame); }
  };
  const choose = (next) => {
    mode = next;
    if (mode === 'sequence') {
      const i = chapterAt(after.currentTime);
      moveTo(startOf(i));
      startPass(i);
    } else {
      arrange();
    }
    draw();
  };
  const show = (which) => {
    if (!two) { return; }
    mode = 'switch';
    side = which;
    videos.forEach((v) => { if (v !== after) { v.currentTime = after.currentTime; } });
    arrange();
  };
  const setFill = (on) => {
    if (on === fill) { return; }
    fill = on;
    if (on) { pageScroll = window.scrollY; }
    block.classList.toggle('rv-fill', on);
    document.body.style.overflow = on ? 'hidden' : '';
    fillButton.textContent = on ? 'Back to the page' : 'Fill the editor';
    keep({ recordingFill: on });
    layout();
    if (!on) { window.scrollTo(0, pageScroll); }
  };
  // Not right on a recorded criterion (bw-rabb): pause, and say the moment and the recording on screen. The moment is
  // the one shown when the criterion's clip is, else the clip's start.
  window.bwMoment = (criterion) => {
    const i = chapters.findIndex((c) => Number(c.getAttribute('data-criterion')) === criterion);
    if (i < 0) { return undefined; }
    const shown = visible();
    const which = shown[shown.length - 1].getAttribute('data-which');
    const t = chapterAt(after.currentTime) === i ? after.currentTime : startOf(i);
    pause();
    return { t, which: chapters[i].getAttribute('data-before') === 'true' ? which : 'after' };
  };
  after.addEventListener('play', () => requestAnimationFrame(frame));
  // A hidden page gets no animation frames, and a clip that ends the recording stops it: both still move the sequence on.
  ['timeupdate', 'ended'].forEach((type) => after.addEventListener(type, () => { watched(); advance(); }));
  ['pause', 'seeked', 'ended'].forEach((type) => after.addEventListener(type, draw));
  after.addEventListener('pause', () => { videos.forEach((v) => v.pause()); keep({ recordingAt: after.currentTime }); });
  toggle.addEventListener('click', togglePlay);
  buttons.before.addEventListener('click', () => show('before'));
  buttons.after.addEventListener('click', () => show('after'));
  select.addEventListener('change', () => choose(select.value));
  fillButton.addEventListener('click', () => setFill(!fill));
  document.querySelectorAll('.rv-play').forEach((b) => b.addEventListener('click', () => {
    seek(startOf(Number(b.getAttribute('data-chapter'))));
    play();
  }));
  chapters.forEach((c, i) => c.addEventListener('click', (e) => {
    const box = c.getBoundingClientRect();
    const share = e.detail === 0 ? 0 : Math.max(0, Math.min(1, (e.clientX - box.left) / box.width));
    seek(startOf(i) + share * (endOf(i) - startOf(i)));
  }));
  document.addEventListener('keydown', (e) => {
    const on = e.target || {};
    if (e.ctrlKey || e.metaKey || e.altKey || on.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(on.tagName)) { return; }
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const t = after.currentTime;
    const i = chapterAt(t);
    if (key === ' ') {
      // A button, link or section heading outside the player keeps its own Space, and so do Looks right and Not right.
      if (on.closest && on.closest('button, a, summary') && (!on.closest('.review-block') || on.closest('.vd'))) { return; }
      togglePlay();
    } else if (key === 'b') {
      show(visible().length === 1 && side === 'before' ? 'after' : 'before');
    } else if (key === 'f') {
      setFill(!fill);
    } else if (key === 'Escape' && fill) {
      setFill(false);
    } else if (key === 'ArrowRight') {
      if (i < chapters.length - 1) { seek(startOf(i + 1)); }
    } else if (key === 'ArrowLeft') {
      seek(startOf(t - startOf(i) > 1 ? i : Math.max(0, i - 1)));
    } else {
      return;
    }
    e.preventDefault();
  });
  const watch = new ResizeObserver(layout);
  watch.observe(player);
  watch.observe(screen);
  if (saved.recordingAt > 0) { after.addEventListener('loadedmetadata', () => seek(saved.recordingAt), { once: true }); }
  arrange();
  setFill(saved.recordingFill === true);
  draw();
})();
`;
