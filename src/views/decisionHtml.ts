import { Issue } from '../backend/types';
import { mergeConfirmText } from './mergeReview';
import { META_AI_REVIEW, readAiReview } from '../dispatch/aiReview';
import { billOf, whyOf } from '../dispatch/bill';
import { META_SESSION_BOUNDARY, META_VERIFY, META_VERIFY_OVERRIDE, verifyOverrideOf } from '../dispatch/conventions';
import type { CapacityReading } from '../dispatch/capacity';
import { CapacityCost, isPlanOnly, PLAN_PRICE_LABEL, PLAN_PRICE_NOTE, planShareRows, storedPlanShareOf, usesPlanCapacity } from '../dispatch/capacityCost';
import { ExtraUsageCost, extraUsageOfIssue, extraUsageText } from '../dispatch/extraUsage';
import { CostTimelineResult } from '../dispatch/costTimeline';
import { afterMergeCriteriaOf, CheckResult, checkSummary, CommandRun, criteriaOf, Decision, OUTSIDE_CHECK, reviewCriteriaOf, verifiedTreeOf } from '../dispatch/verify';
import { formatTimelineDuration, readHandoff } from './beadPanelModel';
import type { RunRecord } from '../dispatch/runRecord';
import { collapseCommand, dateTime, MergeCheckRow, mergeChecksOf, verdictOf } from './mergeChecksModel';
import { agentRunsOf, agentRunsSummary, foldAgentRuns, isAgentRun, normalizedCommand, SESSION_GROUP_TITLE } from '../dispatch/sessionRuns';
import { kindLabel } from './backgroundRunsModel';
import { EXPLAIN_SCRIPT, explainButton, explanationBlock, ExplanationView } from './costExplanationHtml';
import { costExplanationOf } from '../dispatch/costExplanation';
import { formatDuration } from './dispatchGraphModel';
import { PATH_ACTIONS_SCRIPT, PATH_ACTIONS_STYLE, pathActions } from './evidencePathHtml';
import { ChangedFile, FilesChanged } from '../dispatch/filesChanged';
import { esc, TOKEN_STYLE, ZOOM_SOURCE } from './html';
import { mediaGoneHtml, mediaPathsIn } from './mediaGone';
import { usd } from './money';
import { shortTimesIn } from './shortTime';
import { CHANGED_BANNER, PAGE_STATE_SCRIPT, PAGE_STATE_STYLE, PageState, pageStateBlock } from './pageState';
import { isRecordingFile, RECORDING_SCRIPT, recordingPlayerHtml, recordingStyle, ReviewRecording } from './recordingReviewHtml';
import { recordedCount, unwatchedCriteria, WatchState } from '../dispatch/recordingWatch';

/** One piece of demo media, already resolved to a webview-servable URI by the panel (fs access stays out of this pure module). */
export interface DecisionDemoItem {
  rel: string;
  uri: string;
  kind: 'image' | 'video';
  /** The repo-relative folder `rel` is under, as shown: `.beads/bw-media/<id>` (default `docs/demos/<id>` for a demo committed before bw-vbsy.1). */
  dir?: string;
}

export type DecisionKind = 'ready' | 'failed';

export interface DecisionData {
  kind: DecisionKind;
  issue: Issue;
  /** The bead's epic, when it has one; its `customerValueOf` is the fallback for the bead's own. */
  epic?: Issue;
  demoMedia: DecisionDemoItem[];
  /** The bead's before and after recording (bw-czcn.5): For review opens with its player. Undefined: the page has none. */
  recording?: ReviewRecording;
  /** What the user has watched of it and what Merge does about the rest (bw-czcn.7). Undefined: nothing is kept, shown or held. */
  watch?: WatchState;
  /** The bead's demo media was removed by the age setting (bw-vbsy.3): the Demo section says it is no longer kept. */
  mediaPruned?: boolean;
  /** One per session the bead ever ran (bw-uzkw.2), for the Why section; undefined when nothing has read them yet. */
  costTimelines?: CostTimelineResult[];
  /** The bead branch's first commit time, for the Why section's "spend before first commit". */
  firstCommitAt?: string;
  /**
   * Whether a repo-relative path names a real file inside the root the panel resolves against (bw-tqme); a path
   * in evidence or a review note is linked only when this says so. Undefined: nothing is linked.
   */
  fileExists?: (rel: string) => boolean;
  /** Whether a repo-relative path names a real folder inside that root (bw-fwnf): shown with its path actions, not linked. */
  folderExists?: (rel: string) => boolean;
  /** The explanation half of the Why section (bw-uzkw.4): the investigation's own cost, a refused launch. */
  explanation?: ExplanationView;
  /**
   * A criterion's media path (bw-msxj.14) as a servable item, when it names an image or video strictly inside the
   * evidence root; undefined otherwise, and the path is then shown as text. Undefined: no media load at all.
   */
  mediaFor?: (rel: string) => DecisionDemoItem | undefined;
  /** The user's last action on this bead failed, and why (bw-gyke.4): shown under the header until a new attempt or a dismiss. */
  actionFailure?: string;
  /** What the bead is waiting on the human to decide (bw-beyk, `decisionOf`); shown first on the Stuck screen. */
  decision?: Decision;
  /** What the capacity history says a token costs in the week and the 5-hour window (bw-stxq.2); undefined with no readings kept. */
  capacityCost?: CapacityCost;
  /** The capacity reading history, for the Bill's extra usage row (bw-stxq.4). */
  readings?: readonly CapacityReading[];
  /** The branch this bead will land on, only when it is not the repo's default branch (bw-rjqy); shown beside the state word. */
  landsOn?: string;
  /**
   * The files the bead changes, from git (bw-xjhp.6). `loading` while the panel is still reading them: the rest of the
   * page is shown first and the section fills in after. Undefined: the host reads no files (a fixture), and the section says so.
   */
  files?: FilesChanged | { kind: 'loading' };
  /** The run records of this bead's Merge gate checks (bw-uerb, `listRuns`); undefined or empty: the checks table shows only a skipped check. */
  runs?: readonly RunRecord[];
  /** The bead branch's tip now (bw-xyyk): a check that tested a different tip is marked stale. Undefined: staleness is not shown. */
  branchTip?: string;
  /** The time the page is drawn for, so a run that stopped responding reads so (default: now). */
  now?: number;
  /**
   * The slower reads the page is still waiting on, or failed to make (bw-jgxh): each part shows a marker in its own
   * place until its read lands (`reading`) or says why it could not be read (`failed`). A key left out is read.
   */
  pending?: Partial<Record<DecisionRead, ReadState>>;
}

/** The reads that follow the first paint: the epic (its customer value), demo media, the gate's run records, the capacity cost. */
export type DecisionRead = 'epic' | 'demo' | 'runs' | 'cost';
export type ReadState = 'reading' | { failed: string };

const READ_WORDS: Record<DecisionRead, string> = { epic: 'the epic', demo: 'the demo media', runs: 'the check runs', cost: 'the capacity cost' };

/** A read's marker, in the place its content will take (bw-jgxh); empty once the read is done. */
function readMarker(read: DecisionRead, state: ReadState | undefined): string {
  if (state === undefined) {
    return '';
  }
  return state === 'reading'
    ? `<p class="muted reading" data-read="${read}">Reading ${READ_WORDS[read]}…</p>`
    : `<p class="problem" data-read="${read}">Could not read ${READ_WORDS[read]}: ${esc(state.failed)}.</p>`;
}

/** A run of path-ish characters; trailing sentence punctuation is trimmed off before it is judged. */
const PATH_RUN = /[\w./\\:~-]+/g;

/** Only repo-relative paths can link: absolute, drive-letter and `..` paths never do, whatever exists. */
const relativeInside = (p: string): boolean =>
  !/^[/\\~]/.test(p) && !/^[A-Za-z]:/.test(p) && !p.split(/[/\\]/).includes('..') && /[/\\.]/.test(p);

/** What {@link linkPaths} adds beyond file links (bw-xjhp.5). */
export interface LinkPathsOptions {
  /** A folder this says exists becomes a `.folder-link` that reveals it in File Explorer (a folder has nothing to open). */
  folderExists?: (rel: string) => boolean;
}

/**
 * Agent-written text with every repo-relative path token (optionally `path:line`) that `exists` vouches for
 * turned into a plain `.file-link` the page posts back as `openFile` (bw-tqme), with no buttons after it
 * (bw-xjhp.5); an existing folder becomes a `.folder-link` posted as `revealPath`. Everything else is escaped.
 */
export function linkPaths(text: string, exists: (rel: string) => boolean, opts: LinkPathsOptions = {}): string {
  let out = '';
  let last = 0;
  for (const m of text.matchAll(PATH_RUN)) {
    const token = m[0].replace(/[.,;:]+$/, '');
    const parsed = /^(.+?)(?::(\d+)(?::\d+)?)?$/.exec(token);
    const rel = parsed?.[1];
    if (!rel || !relativeInside(rel)) {
      continue;
    }
    const line = parsed?.[2];
    const start = m.index ?? 0;
    if (exists(rel)) {
      out += `${esc(text.slice(last, start))}<a href="#" class="file-link" data-path="${esc(rel)}"${line ? ` data-line="${esc(line)}"` : ''}>${esc(token)}</a>`;
    } else if (!line && opts.folderExists?.(rel)) {
      out += `${esc(text.slice(last, start))}<a href="#" class="folder-link" data-path="${esc(rel)}">${esc(token)}</a>`;
    } else {
      continue;
    }
    last = start + token.length;
  }
  return out + esc(text.slice(last));
}

/** {@link linkPaths} when the panel supplied an existence check; plain escaping otherwise. */
const evidenceHtml = (text: string, exists: ((rel: string) => boolean) | undefined, folderExists?: (rel: string) => boolean): string =>
  exists ? linkPaths(text, exists, { folderExists }) : esc(text);

/** A leading label the agent wrote, such as `Result:` or `What was built:` (short, ends in a colon). */
const LEADING_LABEL = /^([A-Z][A-Za-z ]{0,28}):(?:\s+|$)/;

/**
 * Agent notes as paragraphs in the reading font, one per non-blank line (bw-xjhp.5); a short leading label ending in
 * a colon is set apart as a `.note-label`. Text stays escaped, paths linked as in evidence.
 */
export function notesParagraphs(text: string, exists: ((rel: string) => boolean) | undefined, folderExists?: (rel: string) => boolean): string {
  return text
    .split(/\r?\n/)
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const trimmed = line.trim();
      const m = LEADING_LABEL.exec(trimmed);
      const label = m ? `<strong class="note-label">${esc(m[1])}:</strong> ` : '';
      return `<p class="note">${label}${evidenceHtml(m ? trimmed.slice(m[0].length) : trimmed, exists, folderExists)}</p>`;
    })
    .join('');
}

export type DecisionPanelState = DecisionData | { kind: 'message'; text: string };

/** The page's own colour variables, shared with the bead page (bw-sjkr). */
export const RESULT_VARS = `
  body { font-variant-numeric: tabular-nums;
    --bw-line: var(--vscode-widget-border, var(--vscode-panel-border, var(--vscode-contrastBorder, transparent)));
    --bw-hair: var(--vscode-panel-border, var(--vscode-contrastBorder, transparent));
    --bw-warn: var(--vscode-editorWarning-foreground, var(--vscode-charts-orange)); }
`;

/** Groups of rows and what goes in them: the Merge screen's row styles, which the bead page draws its rows with too (bw-sjkr). */
export const ROW_STYLE = `
  .ic { width: 16px; height: 16px; flex: none; vertical-align: -3px; fill: none; stroke: currentColor; stroke-width: 1.3; stroke-linecap: round; stroke-linejoin: round; }
  .ic.pass { color: var(--vscode-testing-iconPassed); }
  .ic.fail { color: var(--vscode-testing-iconFailed); }
  .ic.warn { color: var(--bw-warn); }
  .ic.quiet, .ic.chev, .ic.go { color: var(--vscode-descriptionForeground); }
  .detail { display: grid; gap: 20px; }
  .group-title { margin: 0 0 6px 2px; border: none; font-size: var(--fs-meta); letter-spacing: 0.06em; text-transform: uppercase; color: var(--vscode-descriptionForeground); }
  .group-hint { margin-left: 8px; font-weight: var(--fw-regular); letter-spacing: 0; text-transform: none; }
  .rows { border: 1px solid var(--bw-line); border-radius: var(--r-box, 6px); background: var(--vscode-sideBar-background, transparent); }
  .rows > * + * { border-top: 1px solid var(--bw-hair); }
  .rows > :not(details) { margin: 0; padding: 8px 14px 10px 34px; }
  .rows > :not(details) :is(h2) { margin: 0 0 4px; border: none; }
  summary { list-style: none; cursor: pointer; }
  summary::-webkit-details-marker { display: none; }
  summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  summary:hover { background: var(--vscode-list-hoverBackground); }
  body.vscode-high-contrast summary:hover, body.vscode-high-contrast-light summary:hover { outline: 1px dashed var(--vscode-contrastActiveBorder, var(--vscode-focusBorder)); outline-offset: -1px; }
  details[open] > summary > .chev { transform: rotate(90deg); }
  @media (prefers-reduced-motion: no-preference) { summary > .chev { transition: transform 0.12s; } }
  details.row > summary { display: flex; gap: 8px; align-items: flex-start; padding: 8px 14px 8px 10px; border-radius: var(--r-row, 5px); }
  details.row > summary > .ic { margin-top: 1px; }
  details.row > summary > :is(h2) { flex: none; width: 150px; margin: 0; border: none; }
  .row-sum { min-width: 0; color: var(--vscode-descriptionForeground); }
  .row-sum strong, .stat { color: var(--vscode-foreground); }
  .row-body { padding: 0 14px 14px 58px; }
  .row-body > :is(h3):first-child, .row-body > p:first-child { margin-top: 4px; }
  .bar { display: inline-flex; width: 110px; height: 8px; margin-right: 10px; border-radius: var(--r-bar, 4px); overflow: hidden; vertical-align: middle; background: var(--vscode-badge-background); outline: 1px solid var(--vscode-contrastBorder, transparent); }
  .seg { display: block; height: 100%; }
  .seg.pass, .key.pass { background: var(--vscode-testing-iconPassed); }
  .seg.fail, .key.fail { background: var(--vscode-testing-iconFailed); }
  .seg.fail { min-width: 5px; }
  .key.old { background: var(--bw-warn); }
  .k-read { background: var(--vscode-charts-blue); }
  .k-write { background: var(--vscode-charts-blue); opacity: 0.5; }
  .k-in { background: var(--vscode-charts-purple); }
  .k-out { background: var(--vscode-charts-purple); opacity: 0.5; }
  .k-write, .k-in, .k-out { min-width: 3px; }
  .key { display: inline-block; width: 8px; height: 8px; margin-right: 5px; border-radius: var(--r-key, 2px); }
  .stat { white-space: nowrap; }
  .stat.zero { color: var(--vscode-descriptionForeground); }
  .stat.alert { font-weight: var(--fw-semibold); }
  .sep { margin: 0 6px; color: var(--vscode-descriptionForeground); }
  .bill { display: inline-grid; grid-template-columns: max-content max-content; column-gap: 14px; row-gap: 2px; }
  .bill-label { color: var(--vscode-descriptionForeground); }
  .bill-value { font-weight: var(--fw-semibold); }
  h2 button#btn-explain-cost, h3 button#btn-explain-cost { font-size: var(--fs-small, 0.85em); font-weight: normal; padding: 1px 8px; margin: 0 0 0 8px; vertical-align: middle; }
  pre { white-space: pre-wrap; word-break: break-word; font-family: inherit; margin: 4px 0; }
  .met { color: var(--vscode-testing-iconPassed); }
  .unmet, .problem { color: var(--vscode-testing-iconFailed); }
  /* The criterion the user is to judge (bw-hfze.7): the Needs the user colour as a bar and the .status.review word, not a solid fill, which read as a text selection. */
  .review-row { border-left: 4px solid var(--vscode-charts-orange); }
  a { color: var(--vscode-textLink-foreground); }
  img, video { max-width: 100%; display: block; margin: 6px 0; }
  .ac-card { margin: 2px 0 2px -24px; }
  .ac-head { display: flex; gap: 8px; align-items: flex-start; padding: 5px 6px; border-radius: var(--r-bar, 4px); }
  .ac-head .ic { margin-top: 1px; }
  .ac-body { padding: 0 6px 8px 54px; }
  /* bw-rabb: Looks right / Not right under a criterion, outside its fold so a closed one can still be marked. */
  .vd { margin: 2px 0 8px 28px; }
  .vd-buttons { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .vd button { margin: 0; }
  .vd button[aria-pressed="true"] { background: var(--vscode-button-background); color: var(--vscode-button-foreground); outline: 1px solid var(--vscode-contrastActiveBorder, transparent); }
  .vd button[data-mark="ok"][aria-pressed="true"]::before { content: "✓ "; }
  .vd button[data-mark="bad"][aria-pressed="true"]::before { content: "✕ "; }
  .ac-n { color: var(--vscode-descriptionForeground); }
  .ac-text { flex: 1; font-weight: var(--fw-semibold); }
  .ac-checked { margin: 2px 0 4px 28px; }
  .ac-judge { display: flex; gap: 12px; align-items: flex-start; justify-content: space-between; margin: 4px 0; }
  .ac-yesno { flex: 1; }
  .ac-yesno p { margin: 2px 0; }
  .status.review { color: var(--vscode-charts-orange); }
  .points { margin: 4px 0; padding-left: 20px; }
  .check code, .runs code, .merge-steps code { font-family: var(--vscode-editor-font-family); }
  .verdict { font-weight: var(--fw-semibold); margin: 6px 0; }
  .check-card { border: 1px solid var(--vscode-panel-border); border-radius: var(--r-chip); padding: 6px 10px; margin: 8px 0; }
  .check-card.failed { border-left: 4px solid var(--vscode-testing-iconFailed); }
  .check-card.earlier { opacity: 0.8; }
  .check-head { display: flex; flex-wrap: wrap; gap: 4px 12px; align-items: baseline; }
  .check-name { font-weight: var(--fw-semibold); }
  .check-head .open-log { margin-left: auto; }
  .check-body p { margin: 4px 0; }
  .failing-tests { margin: 4px 0; padding-left: 20px; }
  .merge-steps { margin: 4px 0 6px 0; padding-left: 20px; }
  .media-path { margin: 0 0 8px; }
  .note { margin: 6px 0; font-family: var(--vscode-font-family); }
  .note-label { color: var(--vscode-descriptionForeground); }
  table.files { border-collapse: collapse; }
  table.files td { padding: 1px 10px 1px 0; vertical-align: baseline; }
  .file-status { font-weight: var(--fw-semibold); }
  .file-status.added, .file-add { color: var(--vscode-testing-iconPassed); }
  .file-status.deleted, .file-del { color: var(--vscode-testing-iconFailed); }
  .file-dir { color: var(--vscode-descriptionForeground); opacity: 0.8; }
  .file-conflict { color: var(--vscode-testing-iconFailed); font-weight: var(--fw-semibold); }
  ${PATH_ACTIONS_STYLE}
`;

const STYLE = `
  ${TOKEN_STYLE}
  body { font-family: var(--vscode-font-family); font-size: var(--fs-body); color: var(--vscode-foreground); padding: 0 18px 18px; }
  ${RESULT_VARS}
  ${ROW_STYLE}
  /* bw-dckx: one decision block, then two groups of rows. On a wide editor the block is a left column that stays in view. */
  .decision-page { display: grid; gap: 20px; grid-template-columns: minmax(0, 900px); padding-top: 14px; }
  @media (min-width: 1240px) {
    .decision-page { grid-template-columns: minmax(380px, 460px) minmax(0, 900px); align-items: start; }
    .decision-card { position: sticky; top: 14px; max-height: calc(100vh - 28px); overflow-y: auto; }
  }
  .decision-card { border: 1px solid var(--bw-line); border-left-width: 3px; border-radius: 6px; padding: 2px 18px 8px; background: var(--vscode-editorWidget-background, transparent); }
  .decision-card.state-pass { border-left-color: var(--vscode-testing-iconPassed); }
  .decision-card.state-warn { border-left-color: var(--bw-warn); }
  .decision-card.state-fail { border-left-color: var(--vscode-testing-iconFailed); }
  .decision-card header h1 { line-height: 1.35; }
  .card-summary .note { margin: 4px 0; }
  .verdict-lines { list-style: none; margin: 10px 0 6px; padding: 6px 0 0; border-top: 1px solid var(--bw-hair); }
  .verdict-line { display: flex; gap: 8px; align-items: flex-start; padding: 4px 8px; margin: 0 -8px; border-radius: 4px; color: inherit; text-decoration: none; }
  .verdict-line:hover { background: var(--vscode-list-hoverBackground); }
  .verdict-line:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .verdict-line .ic { margin-top: 1px; }
  .verdict-line .go { margin-left: auto; opacity: 0; }
  .verdict-line:hover .go, .verdict-line:focus-visible .go { opacity: 1; }
  .before-merging { margin: 8px 0; padding: 8px 12px; border: 1px solid var(--vscode-inputValidation-warningBorder, var(--bw-warn)); border-radius: 4px; background: var(--vscode-inputValidation-warningBackground, transparent); }
  .before-merging .before-title { display: flex; gap: 6px; align-items: center; margin: 0 0 4px; border: none; font-size: var(--fs-meta); }
  .before-merging dl { display: grid; grid-template-columns: max-content 1fr; gap: 3px 12px; margin: 0; }
  .before-merging dt { color: var(--vscode-descriptionForeground); }
  .before-merging dd { margin: 0; }
  /* The block needs no "Decide" heading to be read as the decision; it stays for a screen reader. */
  .decision-card > :is(h2):not(.before-title) { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: none; }
  .decision-card > :is(h2):has(+ ul.decisions) { position: static; width: auto; height: auto; clip-path: none; white-space: normal; }
  .outside.flagged { border-left: 3px solid var(--vscode-testing-iconFailed); padding-left: 10px; }
  .outside li code { overflow-wrap: anywhere; }
  textarea { width: 100%; box-sizing: border-box; min-height: 4em; margin: 4px 0; padding: 4px 6px; font-family: inherit; }
  textarea:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: -1px; }
  .decision-ask { font-size: var(--fs-title); font-weight: var(--fw-semibold); margin: 14px 0 8px; }
  .decision-options { list-style: none; padding: 0; margin: 0; }
  .decision-options button { display: block; position: relative; width: 100%; text-align: left; margin: 4px 0; padding: 6px 28px 6px 12px; border: 1px solid var(--vscode-button-border, var(--vscode-panel-border, var(--vscode-contrastBorder, currentColor))); }
  .decision-options button:hover { background: var(--vscode-button-secondaryHoverBackground, var(--vscode-button-secondaryBackground)); }
  .decision-options button:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
  .decision-options button::after { content: "›"; position: absolute; right: 12px; top: 50%; transform: translateY(-50%); font-size: var(--fs-title); }
  .decision-options .consequence { display: block; color: var(--vscode-descriptionForeground); }
  .decision-options .rec { margin-left: 6px; }
  .conflict-line { border: 1px solid var(--vscode-testing-iconFailed); border-radius: var(--r-chip); padding: 6px 10px; margin: 8px 0; }
  .moved-line { margin: 4px 0; }
  ${PAGE_STATE_STYLE}
`;

const section = (title: string, inner: string): string => `<h2>${esc(title)}</h2>\n${inner}`;
const empty = (text: string): string => `<p class="muted">${esc(text)}</p>`;
/** An empty section is one muted line carrying its title, not a heading over a sentence (bw-expb): the first criterion stays on screen. */
const emptySection = (title: string, text: string): string => `<p class="muted empty-section">${esc(title)}: ${esc(text)}</p>`;
/** A section's content without its own heading: a folded row (bw-dckx) carries the title in its summary line. */
const headless = (html: string): string => html.replace(/^\s*<h2>[\s\S]*?<\/h2>\n?/, '');

/**
 * The page's own icons (bw-dckx), drawn once and referenced by id: a webview has no codicon font unless it ships one, and
 * a status must never be colour alone. Stroke only, on a 16 px grid, so they take the text colour or a status colour.
 */
export const ICON_DEFS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true">
<symbol id="i-pass" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.3"/><path d="M5.2 8.2l2 2 3.7-4"/></symbol>
<symbol id="i-fail" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.3"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4"/></symbol>
<symbol id="i-warn" viewBox="0 0 16 16"><path d="M8 2.2 14.4 13.4H1.6z"/><path d="M8 6.4v3.4M8 11.5v.2"/></symbol>
<symbol id="i-info" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.3"/><path d="M8 7.4v3.6M8 5v.2"/></symbol>
<symbol id="i-chev" viewBox="0 0 16 16"><path d="M6 3.8 10.2 8 6 12.2"/></symbol>
<symbol id="i-files" viewBox="0 0 16 16"><path d="M4 1.8h5.2L12.5 5v9.2H4z"/><path d="M9 1.8V5.2h3.4"/></symbol>
<symbol id="i-note" viewBox="0 0 16 16"><path d="M2.5 3h11v8h-6l-3 2.6V11h-2z"/></symbol>
<symbol id="i-run" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6.3"/><path d="M8 4.5V8l2.4 1.6"/></symbol>
</svg>`;

type IconName = 'pass' | 'fail' | 'warn' | 'info' | 'chev' | 'files' | 'note' | 'run';
export const ic = (name: IconName, cls = ''): string => `<svg class="ic${cls ? ` ${cls}` : ''}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
/** A status as its icon: pass, warn and fail carry their colour; anything else is quiet. */
type Status = 'pass' | 'warn' | 'fail';
const statusIcon = (s: Status): string => ic(s, s);

/**
 * One folded row of the page (bw-dckx): a summary line (status or kind icon, title, one-line summary) over the detail,
 * closed unless `open`. The rule the page follows: a row shows its summary when it is fine and is open when it holds bad news.
 */
export function foldRow(id: string, title: string, icon: string, summary: string, body: string, open = false): string {
  return `<details class="row" id="row-${id}"${open ? ' open' : ''}><summary>${ic('chev', 'chev')}${icon}<h2>${esc(title)}</h2><span class="row-sum">${summary}</span></summary>
<div class="row-body">${body}</div></details><!-- /row -->`;
}
/** A section that is always shown in full (it exists only when it has something to say), as one row of its group. */
const staticRow = (html: string): string => (html.trim() === '' ? '' : `<div class="row-static">${html}</div>`);
/** A group of rows under a small heading that says what the rows are for; `lead` is a block of its own above the rows. */
export const group = (title: string, hint: string, rows: string[], lead = ''): string =>
  `<section class="group"><h2 class="group-title">${esc(title)}<span class="group-hint">${esc(hint)}</span></h2>
${lead}<div class="rows">${rows.filter((r) => r.trim() !== '').join('\n')}</div></section>`;

interface CriterionRow {
  n: number;
  text: string;
  review: boolean;
  /** An [after-merge] criterion (bw-uvke.18): a human step once the queue has merged, listed apart from the [review] ones. */
  afterMerge: boolean;
  /** The entry's `after_merge`: the step and what the human should see. */
  afterMergeNote?: string;
  met?: boolean;
  evidence?: string;
  reviewNote?: string;
  check?: { command: string; exit: number };
  points?: string[];
  /** The entry's `media`, then any media file its [review] pointer names (bw-msxj.14). */
  media: string[];
}

const slashed = (p: string): string => p.replace(/\\/g, '/');

/** Every criterion with its ac_evidence (bw-jmqz.5): [review] criteria first, each group in its own order. */
function criterionRows(issue: Issue): CriterionRow[] {
  const texts = criteriaOf(issue.acceptanceCriteria);
  const reviewSet = new Set(reviewCriteriaOf(issue.acceptanceCriteria));
  const afterMergeSet = new Set(afterMergeCriteriaOf(issue.acceptanceCriteria));
  const evidence = readHandoff(issue)?.acEvidence ?? [];
  const evidenceByN = new Map(evidence.map((e) => [e.criterion, e]));
  const rows = texts.map((text, i): CriterionRow => {
    const n = i + 1;
    const e = evidenceByN.get(n);
    const media = [...new Set([...(e?.media ?? []), ...mediaPathsIn(e?.review ?? '')])]; // a [review] pointer's media shows rather than only a link (closeout.md "Merge-flow variant")
    return { n, text, review: reviewSet.has(n), afterMerge: afterMergeSet.has(n), afterMergeNote: e?.after_merge, met: e?.met, evidence: e?.evidence, reviewNote: e?.review, check: e?.check, points: e?.points, media };
  });
  return [...rows.filter((r) => r.review), ...rows.filter((r) => !r.review)];
}

/** Exported for the Scope ask screen (askFormHtml.ts, bw-jmqz.6), which shows the same section mid-work. */
export function customerValueSection(value: string | undefined): string {
  return value ? section('Customer value', `<p>${esc(value)}</p>`) : emptySection('Customer value', 'none recorded on the bead or its epic.');
}

const mediaTag = (m: DecisionDemoItem): string => (m.kind === 'video' ? `<video src="${esc(m.uri)}" controls></video>` : `<img src="${esc(m.uri)}" alt="${esc(m.rel)}">`);

/** A media file's repo-relative path under it, with its path actions (bw-fwnf). */
const mediaPath = (rel: string): string => `<p class="media-path"><code>${esc(rel)}</code>${pathActions(rel)}</p>`;

/** The panel's existence checks for evidence paths: files link and get actions, folders get actions. */
interface PathChecks {
  exists?: (rel: string) => boolean;
  folderExists?: (rel: string) => boolean;
}

/** Demo media under `docs/demos/<id>/` (rel is relative to that folder); those a criterion shows inline are left out (bw-msxj.14). */
function demoSection(id: string, demoMedia: DecisionDemoItem[], rows: CriterionRow[], paths: PathChecks, mediaPruned = false, read?: ReadState, played = false): string {
  if (read !== undefined) {
    return section('Demo', readMarker('demo', read));
  }
  if (demoMedia.length > 0) {
    const claimed = new Set(rows.flatMap((r) => r.media.map(slashed)));
    const full = (m: DecisionDemoItem): string => `${m.dir ?? `docs/demos/${id}`}/${slashed(m.rel)}`;
    // The player at the top already shows the recording (bw-czcn.5).
    const others = demoMedia.filter((m) => !(played && isRecordingFile(full(m), id)));
    if (others.length === 0) {
      return '';
    }
    const unclaimed = others.filter((m) => !claimed.has(full(m)));
    return section(
      'Demo',
      unclaimed.length > 0 ? unclaimed.map((m) => mediaTag(m) + mediaPath(full(m))).join('') : empty('Every demo file is shown under the criterion it evidences.'),
    );
  }
  const pointers = rows.filter((r) => r.review && r.reviewNote);
  if (pointers.length === 0) {
    // bw-dckx: a bead with no demo says nothing about one; media that was removed by age is still news.
    return mediaPruned ? emptySection('Demo', 'media no longer kept (removed after the age set in beadweaver.demoMedia.maxAgeDays).') : '';
  }
  return section('Demo', `${mediaPruned ? empty('Media no longer kept (removed after the age set in beadweaver.demoMedia.maxAgeDays).') : ''}<ul>${pointers.map((r) => `<li>#${esc(r.n)} ${esc(r.text)}: ${evidenceHtml(r.reviewNote ?? '', paths.exists, paths.folderExists)}</li>`).join('')}</ul>`);
}

const isCheckResult = (e: unknown): e is CheckResult => {
  const c = e as CheckResult | null;
  return !!c && typeof c.name === 'string' && typeof c.ok === 'boolean' && typeof c.detail === 'string';
};

/** Verify's recorded check results on the bead; `[]` when none or unreadable. */
function verifyChecksOf(issue: Issue): CheckResult[] {
  const raw = issue.metadata?.[META_VERIFY];
  if (raw === undefined || raw === '') {
    return [];
  }
  try {
    const parsed = JSON.parse(typeof raw === 'string' ? raw : JSON.stringify(raw)) as { checks?: unknown };
    return Array.isArray(parsed.checks) ? parsed.checks.filter(isCheckResult) : [];
  } catch {
    return [];
  }
}

const isCommandRun = (r: unknown): r is CommandRun => {
  const c = r as CommandRun | null;
  return !!c && typeof c.command === 'string' && typeof c.exitCode === 'number';
};

/** Every command verify ran (`CheckResult.runs`, bw-ajwn.3), in order. */
const verifyRunsOf = (checks: CheckResult[]): CommandRun[] => checks.flatMap((c) => (Array.isArray(c.runs) ? c.runs.filter(isCommandRun) : []));

const count = (n: number | undefined): string => (n === undefined ? '' : String(n));

/** A run that exited 0 yet counted failures (bw-xyyk): one of the two is wrong, so the page says so rather than showing a plain exit 0. */
const inconsistent = (r: Pick<CommandRun, 'exitCode' | 'failing'>): boolean => r.exitCode === 0 && (r.failing ?? 0) > 0;
const exitWords = (r: Pick<CommandRun, 'exitCode' | 'failing'>): string =>
  inconsistent(r) ? `exit 0, inconsistent: the output counts ${r.failing} failing` : `exit ${r.exitCode}`;

/** Verify's runs as a table (bw-msxj.14): tabular numbers read better in columns than in the summary line. */
function runsTable(runs: CommandRun[]): string {
  if (runs.length === 0) {
    return '';
  }
  const body = runs
    .map(
      (r) =>
        `<tr><td><code>${esc(r.command)}</code></td><td>${inconsistent(r) ? `<span class="problem inconsistent">${esc(exitWords(r))}</span>` : esc(String(r.exitCode))}</td><td>${esc(count(r.passing))}</td><td>${esc(count(r.failing))}</td><td>${r.durationMs === undefined ? '' : esc(formatTimelineDuration(r.durationMs))}</td></tr>`,
    )
    .join('');
  return `<table class="runs"><tr><th>Command</th><th>Exit</th><th>Passing</th><th>Failing</th><th>Duration</th></tr>${body}</table>`;
}

/**
 * What the session changed outside its worktree (bw-dhns.2, docs/design/conventions.md "Changes outside the worktree"),
 * from verify's `outside-changes` entry. Only warnings: a comparison that found nothing shows nothing, and one that did
 * not run says so, so an empty page never stands for "not checked". It only shows; nothing here gates Merge.
 */
function outsideSection(issue: Issue): string {
  const checks = verifyChecksOf(issue);
  if (checks.length === 0) {
    return '';
  }
  const check = checks.find((c) => c.name === OUTSIDE_CHECK);
  if (check && !check.outside && !check.warning && check.detail === 'nothing changed outside the worktree') {
    return '';
  }
  const boundary = String(issue.metadata?.[META_SESSION_BOUNDARY] ?? '').trim();
  const bounded = `<p class="muted">OS boundary: ${boundary === '' || boundary === 'detection-only' ? 'none, detection only' : esc(boundary)}.</p>`;
  const outside = check?.outside;
  let body: string;
  if (outside) {
    const more = outside.total > outside.paths.length ? `<li>and ${esc(outside.total - outside.paths.length)} more, not recorded</li>` : '';
    body = `<p class="problem" role="alert">${esc(outside.total)} path${outside.total === 1 ? '' : 's'} changed outside the worktree</p>
<ul>${outside.paths.map((p) => `<li><code>${esc(p)}</code></li>`).join('')}${more}</ul>
<p>Active while the session ran: ${esc(['the user', ...outside.others].join(', '))}. A comparison shows what changed, not who changed it.</p>`;
  } else {
    const why = !check ? 'Verify recorded no comparison' : check.detail.replace(/^not checked: /, '');
    body = `<p class="problem" role="alert">Not checked: ${esc(why)}.</p>`;
  }
  return `<section class="outside${outside ? ' flagged' : ''}"><h2>Outside the worktree</h2>${body}${bounded}</section>`;
}

/** Card 0 of Acceptance criteria (bw-xjhp.3, decision D2): the checks line (`checkSummary`), every failing check's
 * full detail below its name (the one-line summary only carries its first line), and the Overridden at Merge record.
 * Rendered by the page only, never stored, so `criteriaOf` numbering and the bead's own criteria keep their numbers. */
function checksSection(issue: Issue, runs: readonly RunRecord[] = [], tip?: string, now = Date.now(), read?: ReadState): string {
  const checks = verifyChecksOf(issue);
  const failing = checks.filter((c) => !c.ok);
  const rows = mergeChecksOf(runs, checks, issue.id, now, tip);
  const verdict = verdictOf(rows);
  // bw-xyyk: the first line names the check that counts. A failed latest check is never summarized as "N of N" verified: the
  // gate's own summary line is shown only under a verdict that did not fail.
  const verdictLine = verdict
    ? `<p class="verdict ${verdict.failed ? 'problem' : 'met'}" role="${verdict.failed ? 'alert' : 'status'}">${esc(verdict.text)}</p>`
    : '';
  const summary =
    checks.length === 0
      ? `<p class="muted">No verify results were recorded.</p>`
      : verdict?.failed
        ? ''
        : `<p>${esc(checkSummary(checks))}</p>`;
  const body = verdictLine + summary + failing.map((c) => `<p class="problem">${esc(c.name)}:</p><pre>${esc(c.detail)}</pre>`).join('');
  return section('Checks', checksBody(issue, body + readMarker('runs', read) + mergeChecksCards(rows) + agentRunsCard(runs, issue.id, now)));
}

/**
 * What the agent ran in its own session (bw-dnek), below the checks: one collapsed list under a line that says what it is
 * and how many, headed "Run by the agent, not evidence". Nothing here is read by a check: `mergeChecksOf` takes only the
 * gate's own runs, so an agent's passing run never turns a failed check green (docs/design/checks.md "The agent's runs").
 */
export function agentRunsCard(records: readonly RunRecord[], bead: string, now: number): string {
  const runs = agentRunsOf(records, bead, now);
  if (runs.length === 0) {
    return '';
  }
  const openLog = (logPath: string, label: string): string => `<a href="#" class="open-log" data-log="${esc(logPath)}">${esc(label)}</a>`;
  const rows = foldAgentRuns(runs)
    .map((f) => {
      const each = f.count > 1 ? `<ol class="agent-run-each">${f.runs.map((r) => `<li id="${agentRunAnchor(r.id)}">${esc(r.words)} ${openLog(r.logPath, 'Open Log')}</li>`).join('')}</ol>` : '';
      return `<li${f.count === 1 ? ` id="${agentRunAnchor(f.latest.id)}"` : ''}><code>${esc(f.command)}</code> <span class="${f.latest.state === 'failed' ? 'problem' : 'muted'}">${esc(f.words)}</span> ${f.count > 1 ? '' : openLog(f.latest.logPath, 'Open Log')}${each}</li>`;
    })
    .join('');
  return `<details class="agent-runs"><summary>${esc(SESSION_GROUP_TITLE)}: ${esc(agentRunsSummary(runs))}</summary><ul class="agent-run-list">${rows}</ul></details>`;
}

/** The anchors a criterion's evidence links to: a gate run's card, and a run of the agent's. */
export const runAnchor = (id: string): string => `run-${id.replace(/[^\w.-]/g, '_')}`;
const agentRunAnchor = (id: string): string => `agent-${runAnchor(id)}`;

/**
 * The Merge gate's checks, one card per attempt, oldest first (bw-xyyk, replacing the bw-uerb table): a fixed header line (name,
 * state, when, commit, duration, Open Log), the state in words and the failing tests below it, and the steps in a fold. An
 * attempt that something later replaced is labelled earlier; a check on a tip the branch has left is labelled stale; a check
 * that did not run says why.
 */
function mergeChecksCards(rows: readonly MergeCheckRow[]): string {
  if (rows.length === 0) {
    return '';
  }
  const openLog = (logPath: string, label: string, line?: number, title?: string): string =>
    `<a href="#" class="open-log" data-log="${esc(logPath)}"${line !== undefined ? ` data-line="${esc(line)}"` : ''}${title ? ` title="${esc(title)}"` : ''}>${esc(label)}</a>`;
  return rows
    .map((r) => {
      if (r.state === 'skipped') {
        return `<div class="check-card skipped"><div class="check-head"><span class="check-name">${esc(r.name)}</span><span class="muted">${esc(r.words)}</span></div></div>`;
      }
      const bad = r.state === 'failed' || r.state === 'could not run' || r.state === 'stopped';
      const head = [
        `<span class="check-name">${esc(r.name)}</span>`,
        `<span class="${bad ? 'problem' : r.state === 'passed' ? 'met' : 'muted'}">${esc(r.state)}</span>`,
        r.at !== undefined ? `<span title="when it started">${esc(dateTime(r.at))}</span>` : '',
        r.commit ? `<span title="the commit it ran on">commit <code>${esc(r.commit)}</code></span>` : '',
        r.durationMs !== undefined ? `<span title="how long it took">${esc(formatTimelineDuration(r.durationMs))}</span>` : '',
        r.counts ? '<span class="muted">counts</span>' : r.latestOfCheck ? '' : '<span class="muted">earlier attempt</span>',
        r.stale ? '<span class="problem" title="the branch has a different tip now than the one this ran on">stale: the branch has moved since</span>' : '',
        r.logPath ? openLog(r.logPath, 'Open Log') : '',
      ]
        .filter((s) => s !== '')
        .join(' ');
      const failing = r.failing.length
        ? `<ul class="failing-tests">${r.failing.map((t) => `<li><code>${esc(t.name)}</code>${t.line ? `: ${esc(t.line)}` : ''}</li>`).join('')}</ul>`
        : '';
      const steps = r.steps
        .map((s) => {
          const shown = collapseCommand(s.command);
          const label = r.logPath && s.logLine !== undefined ? openLog(r.logPath, shown, s.logLine, s.command) : `<code title="${esc(s.command)}">${esc(shown)}</code>`;
          return `<li>${esc(s.state)}: ${label}${s.durationMs === undefined ? '' : ` <span class="muted">${esc(formatTimelineDuration(s.durationMs))}</span>`}</li>`;
        })
        .join('');
      const idAttr = r.id ? ` id="${runAnchor(r.id)}"` : '';
      return `<div class="check-card ${bad ? 'failed' : ''}${r.counts || r.latestOfCheck ? '' : ' earlier'}"${idAttr}><div class="check-head">${head}</div><div class="check-body"><p class="${bad ? 'problem' : 'muted'}">${esc(r.words)}</p>${failing}<details class="merge-check"><summary>${r.steps.length} step${r.steps.length === 1 ? '' : 's'}</summary>${steps ? `<ol class="merge-steps">${steps}</ol>` : '<p class="muted">No steps were recorded.</p>'}</details></div></div>`;
    })
    .join('');
}

function checksBody(issue: Issue, body: string): string {
  return `<div class="checks-section">${body}${overrideHtml(issue)}</div>`;
}

/** The human's Merge with override, when the bead carries one (bw-eptd.4): which failed checks, why, who and when. */
function overrideHtml(issue: Issue): string {
  const o = verifyOverrideOf(issue.metadata?.[META_VERIFY_OVERRIDE]);
  if (!o) {
    return '';
  }
  const who = [o.by, o.at].filter((s) => s !== '').join(', ');
  return `<p class="override"><strong>Overridden at Merge:</strong> ${esc(o.checks.join(', '))}${who ? ` <span class="muted">(${esc(shortTimesIn(who))})</span>` : ''}</p><pre>${esc(o.reason)}</pre>`;
}

/** Exported for the Scope ask screen (askFormHtml.ts, bw-jmqz.6): the bill so far, same section.
 * Aligned label-value pairs, not a full-width table (rev-4 tokens): the bill is a handful of short
 * numbers, not tabular data. */
export function billSection(issue: Issue, capacityCost?: CapacityCost, extraUsage?: ExtraUsageCost, explain = false): string {
  const bill = billOf(issue);
  const rows: Array<[string, string]> = [];
  if (bill.wallClockMs !== undefined) {
    rows.push(['Wall-clock', formatDuration(bill.wallClockMs)]);
  }
  if (bill.retries !== undefined) {
    rows.push(['Retries', String(bill.retries)]);
  }
  rows.push(['User interactions', String(bill.humanInteractions)]);
  if (bill.usage) {
    const tokens = bill.usage.input_tokens + bill.usage.output_tokens + bill.usage.cache_read_input_tokens + bill.usage.cache_creation_input_tokens;
    // Plan-only (bw-stxq.2): the bead's share of the capacity it used, never a dollar charge.
    rows.push(...(usesPlanCapacity(issue) ? planShareRows(tokens, capacityCost, storedPlanShareOf(issue)) : [['Cost', usd(bill.usage.total_cost_usd)] as [string, string]]));
    if (usesPlanCapacity(issue) && extraUsage) {
      rows.push(['Extra usage', extraUsageText(extraUsage)]); // only when its own calls crossed into extra usage (bw-stxq.4)
    }
    rows.push(['Tokens', tokens.toLocaleString()]);
  }
  const body = rows.map(([label, value]) => `<span class="bill-label">${esc(label)}</span><span class="bill-value">${esc(value)}</span>`).join('');
  // bw-xjhp.4: the heading is Costs, and Explain the cost is a small control on it (only where the page wires it).
  return `<h2>Costs${explain ? ` ${explainButton()}` : ''}</h2>\n<div class="bill">${body}</div>`;
}

/**
 * The independent AI review (bw-tras, bw-uvke.10): every finding with severity and place, and what the review cost,
 * so a high-severity finding is in front of the user who merges. Nothing when no review was recorded.
 */
function aiReviewSection(issue: Issue): string {
  const review = readAiReview(issue.metadata?.[META_AI_REVIEW]);
  if (!review) {
    return '';
  }
  const head = `<p>Effort ${esc(review.effort)}, holds at ${esc(review.holdAt)}. Cost: ${esc(usd(review.cost))}${review.at ? ` (${esc(shortTimesIn(review.at))})` : ''}</p>`;
  const body = review.error
    ? `<p class="problem">The review did not run: ${esc(review.error)}</p>`
    : review.findings.length === 0
      ? empty('The review found nothing.')
      : `<ul class="ai-findings">${review.findings
          .map((f) => `<li class="${f.severity === 'high' ? 'unmet' : ''}"><strong>${esc(f.severity)}</strong>${f.file ? ` <code>${esc(f.file)}${f.line !== undefined ? `:${f.line}` : ''}</code>` : ''}: ${esc(f.summary)}</li>`)
          .join('')}</ul>`;
  return section('AI review', head + body);
}

/** The Stats section, last on the page (bw-xjhp.1): the command runs table, the bill, and the per-call numbers. */
function statsSection(state: Extract<DecisionPanelState, { issue: Issue }>): string {
  const runs = runsTable(verifyRunsOf(verifyChecksOf(state.issue)));
  // The control goes while an explanation is stored: there is nothing left to ask for.
  const canExplain = costExplanationOf(state.issue).kind !== 'present';
  const bill = billSection(state.issue, state.capacityCost, extraUsageOfIssue(state.issue, state.readings, state.costTimelines), canExplain).replace(/^<h2>/, '<h3>').replace('</h2>', '</h3>');
  const numbers = whyNumbers(state.costTimelines, state.firstCommitAt, billOf(state.issue).retries, isPlanOnly(state.issue));
  return section('Stats', `${runs ? `<h3>Command runs</h3>${runs}` : ''}${bill}${readMarker('cost', state.pending?.cost)}\n${numbers}`);
}

const LIST_PRICE_NOTE =
  'Dollar figures here are list-price estimates. On a Pro/Max plan the 5-hour/7-day window (the capacity meters) is the binding constraint, not list price.';

/**
 * Why a bead cost what it did (bw-uzkw.2, docs/design/dispatch-views.md#why-section): the per-call
 * breakdown from {@link whyOf}, each row shown only when its source is readable. Extends the Bill
 * above rather than replacing it.
 */
function whySection(issue: Issue, timelines: CostTimelineResult[] | undefined, firstCommitAt: string | undefined, explanation: ExplanationView | undefined): string {
  // The judgment (bw-uzkw.4) leads; the numbers below it are the same whether or not there is one.
  // bw-xjhp.1: the numbers moved to the Stats section. bw-xjhp.4: shown only when asked for or already stored.
  if (costExplanationOf(issue).kind !== 'present' && !explanation?.asked && !explanation?.refusal) {
    return '';
  }
  return section('Why', explanationBlock(issue, explanation, 'btn-secondary', false));
}

function whyNumbers(timelines: CostTimelineResult[] | undefined, firstCommitAt: string | undefined, retries: number | undefined, planOnly: boolean): string {
  const why = whyOf(timelines, firstCommitAt);
  if (why.kind === 'none') {
    return empty('No per-call cost data available.');
  }
  if (why.kind === 'unreadable') {
    return `<p class="problem">cannot read this transcript version ${esc(why.version)}</p>`;
  }
  const rows: string[] = [`<p>${esc(planOnly ? PLAN_PRICE_NOTE : LIST_PRICE_NOTE)}</p>`];
  if (why.totalUsd !== undefined) {
    rows.push(`<p>Cumulative cost${planOnly ? PLAN_PRICE_LABEL : ''}: ${esc(usd(why.totalUsd))}${why.reconstructed ? ' (reconstructed from calls)' : ''}</p>`);
    if (why.totalsDiffer) {
      rows.push(`<p>Reported ${esc(usd(why.reportedUsd as number))} vs. reconstructed ${esc(usd(why.reconstructedUsd))}</p>`);
    }
  }
  if (why.modelSplit.length > 0) {
    rows.push(
      `<h3>Model and thinking split</h3><table><tr><th>Model</th><th>Calls</th><th>Cost</th><th>Thinking tokens</th></tr>${why.modelSplit
        .map((m) => `<tr><td>${esc(m.model)}</td><td>${esc(String(m.calls))}</td><td>${m.costUsd !== undefined ? esc(usd(m.costUsd)) : 'no price'}</td><td>${esc(String(m.thinkingTokens))}</td></tr>`)
        .join('')}</table>`,
    );
  }
  if (why.topTools.length > 0) {
    rows.push(
      `<h3>Top tool calls by context added</h3><table><tr><th>Tool</th><th>Context added</th></tr>${why.topTools
        .map((t) => `<tr><td>${esc(t.tool)}</td><td>${esc(String(t.contextAdded))}</td></tr>`)
        .join('')}</table>`,
    );
  }
  if (why.turnsPerTool.length > 0) {
    rows.push(
      `<h3>Turns per tool</h3><table><tr><th>Tool</th><th>Turns</th></tr>${why.turnsPerTool.map((t) => `<tr><td>${esc(t.tool)}</td><td>${esc(String(t.turns))}</td></tr>`).join('')}</table>`,
    );
  }
  if (why.idleMs !== undefined) {
    rows.push(`<p>Idle time: ${esc(formatDuration(why.idleMs))}</p>`);
  }
  rows.push(`<p>Sessions: ${esc(String(why.sessionsCount))}${retries !== undefined ? `, retries: ${esc(String(retries))}` : ''}</p>`);
  if (why.spendBeforeFirstCommitUsd !== undefined) {
    rows.push(`<p>Spend before first commit: ${esc(usd(why.spendBeforeFirstCommitUsd))}</p>`);
  }
  return rows.join('\n');
}

/** A card's status word: met / not met / for your review ([review], scripted part met) / no evidence. */
function statusHtml(r: CriterionRow): string {
  if (r.met === undefined) {
    return '<span class="status muted">no evidence</span>';
  }
  if (!r.met) {
    return '<span class="status unmet">not met</span>';
  }
  return r.review ? '<span class="status review">for the user’s review</span>' : '<span class="status met">met</span>';
}

/** The backing command on a line of its own, with verify's rerun of the same command beside it: a display join on the command string, not an analysis. */
function checkLine(check: CriterionRow['check'], runs: CommandRun[], records: readonly RunRecord[] = [], bead = ''): string {
  if (!check) {
    return '';
  }
  const run = runs.find((r) => r.command.trim() === check.command.trim());
  const counts = run ? [run.passing !== undefined ? `${run.passing} passing` : '', run.failing !== undefined ? `${run.failing} failing` : ''].filter((s) => s !== '') : [];
  const rerun = run ? ` <span class="${inconsistent(run) ? 'problem inconsistent' : 'muted'}">· verify reran: ${esc([exitWords(run), ...counts].join(', '))}</span>` : '';
  return `<p class="check"><code>${esc(check.command)}</code> exit ${esc(String(check.exit))}${rerun}${runLink(check.command, records, bead)}</p>`;
}

/**
 * The run a criterion's cited command points at (bw-xyyk): a link to its row on this page, the newest gate run that ran the
 * command, else the newest run of the agent's, which is labelled as one ("run by the agent, not evidence"). Nothing when no
 * record names the command: the evidence is then the agent's word alone.
 */
function runLink(command: string, records: readonly RunRecord[], bead: string): string {
  const wanted = normalizedCommand(command);
  const ran = records
    .filter((r) => r.beads.includes(bead) && r.commands.some((c) => normalizedCommand(c.command) === wanted))
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const gate = ran.find((r) => !isAgentRun(r));
  if (gate) {
    return ` <a class="run-link" href="#${runAnchor(gate.id)}">${esc(kindLabel(gate.check))} run</a>`;
  }
  const agent = ran[0];
  return agent ? ` <a class="run-link agent" href="#${agentRunAnchor(agent.id)}">agent run, not evidence</a>` : '';
}

/** The criterion's media inline (bw-msxj.14); a path the panel could not vouch for is text, never loaded. Either way
 * the path keeps its actions (bw-fwnf), so a missing file says so when the human goes looking for it. */
function mediaHtml(media: string[], mediaFor: DecisionData['mediaFor']): string {
  return media
    .map((rel) => {
      const item = mediaFor?.(rel);
      return item ? mediaTag(item) + mediaPath(rel) : `<p>${mediaGoneHtml(rel)}</p>`;
    })
    .join('');
}

/** A criterion line split the way criteria-language.md writes it (bw-cwtp.6): the claim (or [review] question), then
 * " Checked by: ..." for a plain claim, or " Yes if ..." and " No if ..." for a [review] question. A line with none of
 * these has only `claim`, so older criteria render as before. */
export function splitCriterion(text: string, review: boolean): { claim: string; checkedBy?: string; yesIf?: string; noIf?: string } {
  const body = review ? text.replace(/^\s*\[review\]\s*/i, '') : text;
  const checked = /\s+Checked by:\s*/.exec(body);
  if (checked) {
    return { claim: body.slice(0, checked.index).trim(), checkedBy: body.slice(checked.index + checked[0].length).trim() };
  }
  if (review) {
    const yes = /\s+Yes if\s+/.exec(body);
    const no = /\s+No if\s+/.exec(body);
    if (yes || no) {
      const claimEnd = Math.min(...[yes, no].filter((m): m is RegExpExecArray => m !== null).map((m) => m.index));
      const part = (m: RegExpExecArray | null, other: RegExpExecArray | null): string | undefined => {
        if (!m) {
          return undefined;
        }
        const start = m.index + m[0].length;
        const end = other && other.index > m.index ? other.index : body.length;
        return body.slice(start, end).trim();
      };
      return { claim: body.slice(0, claimEnd).trim(), yesIf: part(yes, no), noIf: part(no, yes) };
    }
  }
  return { claim: text };
}

/** A criterion's controls under its card (bw-rabb); '' for one the user does not mark. Only the decision screen passes it. */
type Controls = (n: number) => string;

/** The numbers the user marks at Merge: every [review] criterion and every recorded one. A bead that failed has none. */
function markableOf(state: DecisionData, rows: CriterionRow[]): Set<number> {
  const recorded = new Set(state.recording?.chapters.map((c) => c.criterion));
  return new Set(state.kind === 'ready' ? rows.filter((r) => r.review || recorded.has(r.n)).map((r) => r.n) : []);
}

/**
 * Looks right and Not right on one criterion (bw-rabb). The mark is held in the hidden boxes, the moment and note in
 * the fields, so pageState.ts keeps them across a redraw. The boxes are named by the branch tip: a mark made on an
 * earlier commit is dropped, while the typed note stays.
 */
function verdictControls(n: number, tip: string): string {
  const box = (which: 'ok' | 'bad'): string => `<input type="checkbox" hidden id="vd-${which}-${n}" name="vd-${which}-${esc(tip.slice(0, 12))}" data-n="${n}">`;
  const button = (which: 'ok' | 'bad', text: string): string =>
    `<button type="button" class="btn-secondary" data-mark="${which}" id="vd-${which}b-${n}" aria-pressed="false" aria-label="${text}: criterion ${n}">${text}</button>`;
  return `<div class="vd" data-n="${n}">${box('ok')}${box('bad')}<div class="vd-buttons">${button('ok', 'Looks right')}${button('bad', 'Not right')}<span class="vd-flag muted" id="vd-flag-${n}"></span></div>
<input type="text" hidden id="vat-${n}"><textarea id="vnote-${n}" data-reveal hidden placeholder="What is not right? This opens the reject reason."></textarea></div>`;
}

/** Every criterion as its own card (bw-msxj.14), [review] ones first. */
function criteriaSection(issue: Issue, rows: CriterionRow[], paths: PathChecks, runs: CommandRun[], mediaFor: DecisionData['mediaFor'], gateRuns?: readonly RunRecord[], controls?: Controls): string {
  const body = rows.map((r) => `${criterionCard(issue, r, paths, runs, mediaFor, gateRuns)}${controls?.(r.n) ?? ''}`).join('\n');
  return section('Acceptance criteria', body);
}

/** One criterion's card. `noteShownApart`: the review note is the player's "Look for" line (bw-czcn.5), not repeated here. */
function criterionCard(issue: Issue, r: CriterionRow, paths: PathChecks, runs: CommandRun[], mediaFor: DecisionData['mediaFor'], gateRuns?: readonly RunRecord[], noteShownApart = false): string {
      const linked = (text: string): string => evidenceHtml(text, paths.exists, paths.folderExists);
      const evidence = r.points
        ? `<ul class="points">${r.points.map((p) => `<li>${linked(p)}</li>`).join('')}</ul>`
        : r.evidence
          ? `<p class="evidence">${linked(r.evidence)}</p>`
          : '';
      const parts = splitCriterion(r.text, r.review);
      const judge =
        parts.yesIf !== undefined || parts.noIf !== undefined
          ? `<div class="ac-judge"><div class="ac-yesno">${parts.yesIf !== undefined ? `<p class="yes-if"><strong>Yes if</strong> ${esc(parts.yesIf)}</p>` : ''}${parts.noIf !== undefined ? `<p class="no-if"><strong>No if</strong> ${esc(parts.noIf)}</p>` : ''}</div></div>`
          : '';
      // bw-dckx: the line with the criterion's text and status is always visible; the evidence folds under it, and is
      // already unfolded where the user has something to judge: not met, no evidence, or a [review] criterion.
      const open = r.met !== true || r.review;
      const icon = r.met === undefined ? statusIcon('warn') : !r.met ? statusIcon('fail') : r.review ? ic('info', 'warn') : statusIcon('pass');
      const checkedBy = parts.checkedBy !== undefined ? `<p class="ac-checked muted"><small>Checked by: ${esc(parts.checkedBy)}</small></p>` : '';
      return `<details class="ac-card${r.review ? ' review-row' : ''}" id="crit-${esc(r.n)}"${open ? ' open' : ''}>
<summary class="ac-head">${ic('chev', 'chev')}${icon}<span class="ac-n">#${esc(r.n)}${r.review ? ' [review]' : ''}</span><span class="ac-text">${esc(parts.claim)}</span>${statusHtml(r)}</summary>
<div class="ac-body">${checkedBy}${judge}${evidence}${r.reviewNote && !noteShownApart ? `<p><em>${linked(r.reviewNote)}</em></p>` : ''}${checkLine(r.check, runs, gateRuns, issue.id)}${mediaHtml(r.media, mediaFor)}</div>
</details><!-- /ac-card -->`;
}

/**
 * For review's first block when the bead has a recording (bw-czcn.5): the player, the recorded criteria in criterion
 * order, then the ones with no clip as they are listed without a recording.
 */
function reviewBlock(state: DecisionData, recording: ReviewRecording, rows: CriterionRow[], paths: PathChecks, runs: CommandRun[], controls: Controls): string {
  const clipped = new Set(recording.chapters.map((c) => c.criterion));
  const recorded = rows
    .filter((r) => clipped.has(r.n))
    .map((r) => {
      const shown = { ...r, media: r.media.filter((m) => !isRecordingFile(m, state.issue.id)) };
      return {
        n: r.n,
        card: criterionCard(state.issue, shown, paths, runs, state.mediaFor, state.runs, true),
        controls: controls(r.n),
        ...(r.reviewNote ? { lookFor: evidenceHtml(r.reviewNote, paths.exists, paths.folderExists) } : {}),
      };
    });
  const others = rows.filter((r) => !clipped.has(r.n));
  const rest = others.length > 0 ? headless(criteriaSection(state.issue, others, paths, runs, state.mediaFor, state.runs, controls)) : '';
  const below = `${rest ? `<h3>Not in the recording</h3>${rest}` : ''}${afterMergeSection(rows, paths)}`;
  return `<div class="review-block" id="row-criteria">
${recordingPlayerHtml(recording, recorded, state.watch?.seen)}
${below ? `<div class="rv-others">${below}</div>` : ''}
</div>`;
}

/** What the agent wrote at handoff (bw-ydyz): its summary and handoff text, paths linked as in evidence; nothing when it wrote neither. */
function handoffNotesSection(issue: Issue, paths: PathChecks, customerValue: string | undefined, epicRead?: ReadState): string {
  const h = readHandoff(issue);
  const parts = [
    // bw-xjhp.1: the customer value reads together with the summary and the handoff, in one section.
    // bw-jgxh: with none of its own and the epic not yet read, the epic's may still arrive: a marker, not "none recorded".
    `<h3>Customer value</h3>${customerValue ? `<p>${esc(customerValue)}</p>` : epicRead !== undefined ? readMarker('epic', epicRead) : empty('none recorded on the bead or its epic.')}`,
    h?.handoff ? `<h3>Handoff</h3>${notesParagraphs(h.handoff, paths.exists, paths.folderExists)}` : '',
  ].filter(Boolean);
  return section('What the agent reported', parts.join(''));
}

const FILE_STATUS_WORD = { added: 'added', modified: 'modified', deleted: 'deleted' } as const;

/** The trial merge's conflicts, when git found some; empty otherwise (and while the files are loading). */
const conflictsOf = (files: DecisionData['files']): string[] => (files?.kind === 'files' ? files.conflicts : []);

/**
 * The target branch has moved since verify ran (bw-xjhp.6): verify records the tree of the merge it tested, so a trial
 * merge that now makes a different tree means the target (or the branch) is not what the checks ran against. False
 * when verify recorded no tree (nothing to compare), when the trial conflicts, and for a landed bead.
 */
export function targetMovedOf(issue: Issue, files: DecisionData['files']): boolean {
  if (files?.kind !== 'files' || files.tree === undefined || files.conflicts.length > 0) {
    return false;
  }
  const raw = issue.metadata?.[META_VERIFY];
  const verified = raw === undefined || raw === '' ? undefined : verifiedTreeOf(raw);
  return verified !== undefined && verified !== files.tree;
}

/** The line at the top of the page when the bead conflicts with its target (bw-xjhp.6): nothing is sent on open. */
function conflictLine(files: DecisionData['files'], landsOn: string | undefined): string {
  if (conflictsOf(files).length === 0) {
    return '';
  }
  return `<p class="conflict-line problem" role="alert"><strong>This bead conflicts with ${esc(landsOn ?? 'the target branch')}.</strong> Merge will send the conflict to the bead's session to resolve.</p>`;
}

function fileRow(f: ChangedFile): string {
  const slash = f.path.lastIndexOf('/');
  const base = esc(f.path.slice(slash + 1));
  // A text row opens what Merge will change in it (bw-xjhp.7): it posts only the path it shows, and the panel re-resolves it.
  const name = f.binary ? base : `<a href="#" class="file-link" data-path="${esc(f.path)}">${base}</a>`;
  const dir = slash >= 0 ? `<span class="file-dir">${esc(f.path.slice(0, slash + 1))}</span>` : '';
  const counts = f.binary
    ? `<span class="muted">binary</span>${pathActions(f.path)}`
    : `<span class="file-add">+${esc(f.added ?? 0)}</span> <span class="file-del">-${esc(f.removed ?? 0)}</span>`;
  const conflict = f.conflict ? ' <span class="file-conflict">conflict</span>' : '';
  return `<tr class="file-row${f.conflict ? ' conflicted' : ''}"><td class="file-status ${f.status}">${FILE_STATUS_WORD[f.status]}</td><td>${dir}${name}${conflict}</td><td>${counts}</td></tr>`;
}

/** Files changed (bw-xjhp.6), under What the agent reported: from git, not from the agent's text. */
function filesChangedSection(issue: Issue, files: DecisionData['files']): string {
  const title = 'Files changed';
  if (files === undefined) {
    return emptySection(title, 'not read here.');
  }
  switch (files.kind) {
    case 'loading':
      return section(title, '<p class="muted files-loading">Reading the files from git…</p>');
    case 'none':
      return emptySection(title, 'none: the bead has no branch and no merged commit.');
    case 'old-git':
      return section(title, `<p class="muted">Not shown: this needs git 2.38 or newer, and the installed git is ${esc(files.version)}.</p>`);
    case 'unavailable':
      return section(title, `<p class="muted">Not shown: ${esc(files.reason)}.</p>`);
    case 'files': {
      const moved = targetMovedOf(issue, files)
        ? '<p class="moved-line muted">The target has moved since the checks ran; they rerun at Merge.</p>'
        : '';
      const absent = files.conflicts.filter((c) => !files.files.some((f) => f.path === c));
      const origin = files.merged ? `<p class="muted">The merge commit ${esc(files.merged.slice(0, 10))} against its parent.</p>` : '';
      const total = `<p class="files-total">${esc(files.total.files)} ${files.total.files === 1 ? 'file' : 'files'} changed, <span class="file-add">+${esc(files.total.added)}</span> <span class="file-del">-${esc(files.total.removed)}</span></p>`;
      const rows = files.files.length === 0 ? empty('No file differs.') : `<table class="files">${files.files.map(fileRow).join('')}</table>`;
      const extra = absent.length > 0 ? `<p class="problem">Also in conflict: ${absent.map((c) => esc(c)).join(', ')}.</p>` : '';
      return section(title, `${moved}${origin}${rows}${extra}${total}`);
    }
  }
}

const AFTER_MERGE_TITLE = 'After merge, the user will need to';

/** The [after-merge] criteria with their steps as a list; '' when the bead has none. */
function afterMergeList(rows: CriterionRow[], paths: PathChecks): string {
  const linked = (text: string): string => evidenceHtml(text, paths.exists, paths.folderExists);
  const items = rows
    .filter((r) => r.afterMerge)
    .map((r) => `<li>#${esc(r.n)} ${esc(r.text)}: ${r.afterMergeNote ? linked(r.afterMergeNote) : '<span class="muted">no step recorded.</span>'}</li>`)
    .join('');
  return items ? `<ul class="after-merge">${items}</ul>` : '';
}

/** The [after-merge] criteria under their own heading (bw-uvke.18), apart from the [review] cards: what a human does once the queue has merged. */
function afterMergeSection(rows: CriterionRow[], paths: PathChecks): string {
  const list = afterMergeList(rows, paths);
  return list && section(AFTER_MERGE_TITLE, list);
}

/**
 * What is still the user's to do, for the bead page (bw-wetd), which shows it without opening a row: the [review]
 * criteria with what to judge, then the after-merge steps, each under its own heading and only when it has any.
 */
function userListsOf(rows: CriterionRow[], paths: PathChecks): string {
  const linked = (text: string): string => evidenceHtml(text, paths.exists, paths.folderExists);
  const review = rows
    .filter((r) => r.review)
    .map((r) => `<li>#${esc(r.n)} ${esc(splitCriterion(r.text, true).claim)}${r.reviewNote ? `: ${linked(r.reviewNote)}` : ''}</li>`)
    .join('');
  const after = afterMergeList(rows, paths);
  return [
    review ? `<h3>Awaiting the user’s review</h3><ul>${review}</ul>` : '',
    after ? `<h3>${AFTER_MERGE_TITLE}</h3>${after}` : '',
  ].join('');
}

/** Rev-4 state words (design handoff README, "State → icon + word"): the decision screen shows
 * only one of these, never the bead's raw status or its `dispatch-*` label. */
const STATE_WORD: Record<DecisionKind, string> = { ready: 'Ready to merge', failed: 'Stuck' };

/** The decisions Merge approves (bw-uvke.11): shown above the Merge button when a human-before decision-review gate holds any. */
function decisionsApprovedSection(issue: Issue): string {
  const raw = issue.metadata?.gate_decision;
  let record: { decisions?: unknown; decisionMode?: unknown } | undefined;
  try { record = (typeof raw === 'string' ? JSON.parse(raw) : raw) as typeof record; } catch { record = undefined; }
  const titles = Array.isArray(record?.decisions) ? (record!.decisions as unknown[]).filter((t): t is string => typeof t === 'string') : [];
  if (titles.length === 0 || record?.decisionMode !== 'human-before') { return ''; }
  return section(mergeConfirmText(titles.length), `<ul class="decisions">${titles.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>`);
}

/** bw-kzdz: the rating row is secondary to the buttons; its scores move to the next line together. */
const RATING_STYLE = `
  #dx-rating-row { font-size: 0.9em; }
  .dx-scores { white-space: nowrap; }
`;

/**
 * The line under the buttons about recorded criteria not watched to the end (bw-czcn.7), and whether the Wait setting
 * holds Merge for them. The page script counts down in place from `data-text`, so watching never redraws the page.
 */
function watchLine(recording: ReviewRecording | undefined, watch: WatchState | undefined): { html: string; held: string } {
  if (!recording || !watch) {
    return { html: '', held: '' };
  }
  const total = recording.chapters.length;
  const left = unwatchedCriteria(recording.chapters, watch.seen).length;
  const count = (n: number | string): string => `${recordedCount(n, total)} not watched to the end yet.`;
  const words = (n: number | string): string =>
    watch.mode === 'wait' ? `Merge waits for the recording: ${count(n)}` : watch.mode === 'ask' ? `${count(n)} Merge will ask first.` : count(n);
  return {
    html: `<p id="watch-line" class="muted" data-wait="${watch.mode === 'wait'}" data-text="${esc(words('{n}'))}"${left === 0 ? ' hidden' : ''}>${left === 0 ? '' : esc(words(left))}</p>`,
    held: watch.mode === 'wait' && left > 0 ? words(left) : '',
  };
}

function actionsSection(kind: DecisionKind, markable: number, watch: { html: string; held: string }): string {
  if (kind === 'failed') {
    // bw-eptd.7: Show Session replaces Retry and Send back -- the session comes forward and the human says what to change there.
    return section(
      'Decide',
      `<p>
<button id="btn-show-session" class="btn-primary">Show Session</button>
<button id="btn-setaside" class="btn-secondary">Set aside...</button>
</p>
<p id="hint" class="muted"></p>`,
    );
  }
  const ratingLabels = [1, 2, 3, 4, 5].map((n) => `<label><input type="radio" name="dx-rating" value="${n}"> ${n}</label>`).join(' ');
  const held = watch.held ? ` disabled title="${esc(watch.held)}"` : '';
  return section(
    'Decide',
    `<p id="dx-rating-row">Engineering experience rating: <span class="dx-scores">${ratingLabels}</span></p>
<textarea id="dx-note" data-reveal hidden placeholder="Note on this merge (optional)"></textarea>
<textarea id="reason" data-reveal hidden placeholder="Reason (required)"></textarea>
${markable > 0 ? `<p id="vd-count" class="muted">The user has marked 0 of ${markable} ${markable === 1 ? 'criterion' : 'criteria'}.</p>` : ''}
<p>
<button id="btn-merge" class="btn-primary"${held}>Merge</button>
<button id="btn-reject" class="btn-secondary">Reject with reason...</button>
${markable > 0 ? `<button id="btn-defer" class="btn-secondary"${held}>Accept and defer</button>` : ''}
</p>
${watch.html}
<p id="hint" class="muted"></p>`,
  );
}

/**
 * The decision first (bw-beyk): the ask in larger type, one button per option with its consequence ("Recommended" on
 * the agent's pick, its why beneath), Discuss… unless an option already is Discuss, and the technical detail collapsed.
 * A click posts the option's index; the panel maps it to a label and `pickDecision` re-checks it against a fresh read.
 */
function decisionSection(d: Decision): string {
  const options = d.options
    .map((o, i) => {
      const rec = o.label === d.recommendation.option ? '<span class="badge rec">Recommended</span>' : '';
      return `<li><button class="btn-secondary" data-option="${i}"><strong>${esc(o.label)}</strong>${rec}<span class="consequence">${esc(o.consequence)}</span></button></li>`;
    })
    .join('');
  const why = d.recommendation.why ? `<p class="muted">Recommended: ${esc(d.recommendation.why)}</p>` : '';
  const unanswered = d.if_unanswered ? `<p class="muted">If the user does not answer: ${esc(d.if_unanswered)}</p>` : '';
  const discuss = d.options.some((o) => o.label === 'Discuss') ? '' : '<p><button id="btn-discuss" class="btn-secondary">Discuss...</button></p>';
  const detail = d.detail ? `<details class="decision-detail"><summary>Technical detail</summary><pre>${esc(d.detail)}</pre></details>` : '';
  return `<section class="decision">
<p class="decision-ask">${esc(d.ask)}</p>
<ul class="decision-options">${options}</ul>
${why}${unanswered}${discuss}${detail}
</section>`;
}

/** Open Log on a check or a step (bw-uerb): posts the log's path and line; the panel opens only a log it listed. */
export const OPEN_LOG_SCRIPT = `
document.querySelectorAll('.open-log').forEach((a) => a.addEventListener('click', (e) => {
  e.preventDefault();
  const line = Number(a.getAttribute('data-line'));
  vscode.postMessage({ type: 'openRunLog', logPath: a.getAttribute('data-log'), line: line > 0 ? line : undefined });
}));
`;

/**
 * A verdict line in the decision block (bw-dckx) unfolds the row it names and brings it into view. The page scrolls
 * itself: a webview does not reliably follow a fragment link.
 */
const JUMP_SCRIPT = `
document.querySelectorAll('a.verdict-line').forEach((a) => a.addEventListener('click', (e) => {
  const target = document.getElementById((a.getAttribute('href') || '').slice(1));
  if (!target) { return; }
  e.preventDefault();
  if (target.tagName === 'DETAILS') { target.open = true; }
  target.scrollIntoView({ block: 'start' });
}));
`;

/** The decision's clicks (bw-beyk): the option index, Discuss, and the detail's first opening, each posted to the panel. */
const DECISION_SCRIPT = `
document.querySelectorAll('[data-option]').forEach((b) => b.addEventListener('click', () => vscode.postMessage({ type: 'decisionPick', index: Number(b.getAttribute('data-option')) })));
document.getElementById('btn-discuss')?.addEventListener('click', () => vscode.postMessage({ type: 'decisionDiscuss' }));
document.querySelector('.decision-detail')?.addEventListener('toggle', (e) => {
  // A restore after a redraw (pageState.ts) opens it again: that is not the human opening it.
  if (e.target.hasAttribute('data-restored')) { e.target.removeAttribute('data-restored'); return; }
  if (e.target.open) { vscode.postMessage({ type: 'decisionDetail' }); }
});
`;

function header(issue: Issue, kind: DecisionKind, landsOn?: string): string {
  const labels = (issue.labels ?? []).filter((l) => !l.startsWith('dispatch-'));
  const into = kind === 'ready' && landsOn !== undefined ? `<span class="badge lands-on">Lands on ${esc(landsOn)}</span>` : '';
  return `<header><h1>${esc(issue.id)} ${esc(issue.title)}</h1>
<p><span class="badge">${esc(STATE_WORD[kind])}</span>${into}<span class="badge">P${esc(issue.priority)}</span>${labels.map((l) => `<span class="badge">${esc(l)}</span>`).join('')}</p></header>`;
}

/** A `.file-link` click (bw-tqme) posts the path and line; the panel resolves and checks it, the page trusts nothing.
 * Exported for the close-out panel (closeoutHtml.ts, bw-fwnf), which links the same way. */
export const FILE_LINK_SCRIPT = `
document.addEventListener('click', (e) => {
  const a = e.target instanceof Element ? e.target.closest('.file-link') : null;
  if (!a) { return; }
  e.preventDefault();
  const line = Number(a.getAttribute('data-line'));
  vscode.postMessage({ type: 'openFile', path: a.getAttribute('data-path'), line: line > 0 ? line : undefined });
});
document.addEventListener('click', (e) => {
  const a = e.target instanceof Element ? e.target.closest('.folder-link') : null;
  if (!a) { return; }
  e.preventDefault();
  vscode.postMessage({ type: 'revealPath', path: a.getAttribute('data-path') });
});
`;

/**
 * Looks right and Not right (bw-rabb): a second click takes a mark back. The count, which button is the main one and the
 * notes at the head of the Reject reason follow the marks. It runs after pageState.ts has restored the boxes and fields.
 * `window.bwMoment` is the recording player's: it pauses and says where it was.
 */
export const VERDICT_SCRIPT = `
(() => {
  const ns = Array.from(document.querySelectorAll('.vd')).map((el) => Number(el.getAttribute('data-n'))).sort((a, b) => a - b);
  if (ns.length === 0) { return; }
  const get = (prefix, n) => document.getElementById(prefix + n);
  const reason = document.getElementById('reason');
  // The notes of the criteria marked Not right, as the start of the reason; what the user typed stays after them.
  const compose = () => ns.filter((n) => get('vd-bad-', n).checked).map((n) => {
    const note = get('vnote-', n).value.trim();
    const at = get('vat-', n).value;
    return note ? '#' + n + (at ? ' (' + at + ')' : '') + ': ' + note + '\\n' : '';
  }).join('');
  let block = compose();
  const sync = () => {
    const next = compose();
    if (reason && reason.value.startsWith(block)) {
      reason.value = next + reason.value.slice(block.length);
      if (next) { reason.hidden = false; }
    }
    block = next;
  };
  const draw = () => {
    let marked = 0;
    let notRight = 0;
    ns.forEach((n) => {
      const ok = get('vd-ok-', n).checked;
      const bad = get('vd-bad-', n).checked;
      marked += ok || bad ? 1 : 0;
      notRight += bad ? 1 : 0;
      get('vd-okb-', n).setAttribute('aria-pressed', String(ok));
      get('vd-badb-', n).setAttribute('aria-pressed', String(bad));
      get('vd-flag-', n).textContent = bad ? get('vat-', n).value : '';
      get('vnote-', n).hidden = !bad;
    });
    const count = document.getElementById('vd-count');
    if (count) { count.textContent = 'The user has marked ' + marked + ' of ' + ns.length + (ns.length === 1 ? ' criterion' : ' criteria') + (notRight ? ', ' + notRight + ' not right' : '') + '.'; }
    [['btn-reject', notRight > 0], ['btn-merge', notRight === 0]].forEach(([id, main]) => {
      const button = document.getElementById(id);
      if (button) { button.classList.toggle('btn-primary', main); button.classList.toggle('btn-secondary', !main); }
    });
  };
  ns.forEach((n) => {
    const ok = get('vd-ok-', n);
    const bad = get('vd-bad-', n);
    get('vd-okb-', n).addEventListener('click', () => {
      ok.checked = !ok.checked;
      if (ok.checked) { bad.checked = false; }
      sync();
      draw();
    });
    get('vd-badb-', n).addEventListener('click', () => {
      bad.checked = !bad.checked;
      if (bad.checked) {
        ok.checked = false;
        const m = window.bwMoment && window.bwMoment(n);
        get('vat-', n).value = m ? 'At ' + Math.floor(m.t / 60) + ':' + String(Math.floor(m.t % 60)).padStart(2, '0') + ', ' + m.which : '';
      }
      sync();
      draw();
      if (bad.checked) { get('vnote-', n).focus(); }
    });
    get('vnote-', n).addEventListener('input', sync);
  });
  draw();
})();
`;

/** Page-script wiring (nonce-tagged): Merge posts what is marked (bw-rabb) and the host asks about the rest. */
export function decisionScript(kind: DecisionKind): string {
  if (kind === 'failed') {
    return `
document.getElementById('btn-show-session')?.addEventListener('click', () => vscode.postMessage({ type: 'showSession' }));
document.getElementById('btn-setaside')?.addEventListener('click', () => vscode.postMessage({ type: 'setAside' }));
${DECISION_SCRIPT}${OPEN_LOG_SCRIPT}${JUMP_SCRIPT}`;
  }
  return `
const reasonOf = () => (document.getElementById('reason') || {}).value || '';
const markedAs = (which) => Array.from(document.querySelectorAll('.vd')).map((el) => Number(el.getAttribute('data-n')))
  .filter((n) => document.getElementById('vd-' + which + '-' + n).checked).sort((a, b) => a - b);
const marks = () => ({ approved: markedAs('ok'), notRight: markedAs('bad') });
document.getElementById('btn-merge')?.addEventListener('click', () => {
  const checkedRating = document.querySelector('input[name="dx-rating"]:checked');
  const msg = { type: 'merge', note: (document.getElementById('dx-note') || {}).value || '', ...marks() };
  if (checkedRating) { msg.rating = Number(checkedRating.value); }
  vscode.postMessage(msg);
});
// The Note field appears once a rating is picked (bw-xjhp.2); neither is ever needed to Merge.
document.querySelectorAll('input[name="dx-rating"]').forEach((r) => r.addEventListener('change', () => {
  const note = document.getElementById('dx-note');
  if (note) { note.hidden = false; }
}));
// The Reason field appears at the first click of Reject / Accept and defer; the verb is sent once a reason is typed.
const withReason = (send) => () => {
  const field = document.getElementById('reason');
  const hint = document.getElementById('hint');
  const wasHidden = !!field && field.hidden;
  if (field) { field.hidden = false; }
  if (reasonOf().trim() === '') {
    if (hint) { hint.textContent = wasHidden ? 'Type a reason, then choose the button again.' : 'A reason is required.'; }
    if (field) { field.focus(); }
    return;
  }
  if (hint) { hint.textContent = ''; }
  send();
};
document.getElementById('btn-reject')?.addEventListener('click', withReason(() => vscode.postMessage({ type: 'reject', reason: reasonOf() })));
document.getElementById('btn-defer')?.addEventListener('click', withReason(() => vscode.postMessage({ type: 'acceptAndDefer', deferred: markedAs('bad'), ...marks(), reason: reasonOf() })));
${RUN_LINK_SCRIPT}${OPEN_LOG_SCRIPT}${JUMP_SCRIPT}`;
}

/** bw-xyyk: a criterion's run link opens the folds around the run it names (the agent's runs start closed), then scrolls to it. */
export const RUN_LINK_SCRIPT = `
document.querySelectorAll('a.run-link').forEach((a) => a.addEventListener('click', (e) => {
  const target = document.getElementById((a.getAttribute('href') || '').slice(1));
  if (!target) { return; }
  e.preventDefault();
  for (let p = target.parentElement; p; p = p.parentElement) { if (p.tagName === 'DETAILS') { p.open = true; } }
  target.scrollIntoView({ block: 'center' });
}));
`;

/** The Merge gate's checks as the page reads them once: the recorded results, every attempt, the one that counts. */
interface ChecksRead {
  checks: CheckResult[];
  rows: MergeCheckRow[];
  verdict: ReturnType<typeof verdictOf>;
  status: Status;
  /** The check that counts in words: the verdict, else the gate's summary, else that nothing was recorded. */
  words: string;
}

function readChecks(state: DecisionData): ChecksRead {
  const checks = verifyChecksOf(state.issue);
  const rows = mergeChecksOf(state.runs ?? [], checks, state.issue.id, state.now ?? Date.now(), state.branchTip);
  const verdict = verdictOf(rows);
  const failed = verdict?.failed === true || checks.some((c) => !c.ok);
  const status: Status = failed ? 'fail' : verdict?.row.stale || checks.length === 0 ? 'warn' : 'pass';
  const words = verdict ? verdict.text : checks.length > 0 ? checkSummary(checks) : 'No verify results were recorded.';
  return { checks, rows, verdict, status, words };
}

/** The files Merge would change, in a few words: the count and the lines, or why there is no count. */
function filesWords(files: DecisionData['files']): string {
  if (files === undefined) {
    return 'Files changed: not read here';
  }
  switch (files.kind) {
    case 'loading':
      return 'Reading the files from git…';
    case 'none':
      return 'No files: the bead has no branch and no merged commit';
    case 'old-git':
    case 'unavailable':
      return 'Files changed: not shown';
    case 'files':
      return `<strong>${esc(files.total.files)} ${files.total.files === 1 ? 'file' : 'files'}</strong> changed, <span class="file-add">+${esc(files.total.added)}</span> <span class="file-del">-${esc(files.total.removed)}</span>`;
  }
}

const SEP = '<span class="sep">·</span>';
const pct = (n: number, total: number): string => {
  const v = total === 0 ? 0 : (100 * n) / total;
  return `${v === 0 || v === 100 ? v : v.toFixed(1)}%`;
};
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** One segment of a proportion bar, sized by its count; nothing for a zero. */
const seg = (cls: string, n: number): string => (n > 0 ? `<i class="seg ${cls}" style="flex:${n}"></i>` : '');
/** A proportion bar. It is decoration beside the counts that follow it, which say the same thing in words. */
const bar = (segments: string): string => `<span class="bar" aria-hidden="true">${segments}</span>`;
/** A count with its share and the bar's colour key: a zero is quiet, a count the user must not miss is bold. */
const stat = (label: string, n: number, total: number, key: string, alert = false): string =>
  `<span class="stat${n > 0 ? (alert ? ' alert' : '') : ' zero'}">${n > 0 ? `<i class="key ${key}"></i>` : ''}${label} ${pct(n, total)} (${n})</span>`;

/**
 * The Checks row's one line (bw-dckx): the tests the gate's own commands counted as passed and failed, the steps of the
 * check that counts which did not run, that the branch has moved since when it has, and how many earlier attempts there
 * were. With no counts recorded it is the verdict in words.
 */
function checksSummary(read: ChecksRead): string {
  const runs = verifyRunsOf(read.checks);
  if (!runs.some((r) => r.passing !== undefined || r.failing !== undefined)) {
    return esc(read.words);
  }
  const passing = runs.reduce((n, r) => n + (r.passing ?? 0), 0);
  const failing = runs.reduce((n, r) => n + (r.failing ?? 0), 0);
  const total = passing + failing;
  const counting = read.verdict?.row;
  const notRun = (counting?.steps ?? []).filter((s) => s.state === 'not-run' || s.state === 'cancelled').length;
  const earlier = read.rows.filter((r) => r.at !== undefined && !r.counts).length;
  const parts = [
    stat('pass', passing, total, 'pass'),
    stat('fail', failing, total, 'fail', true),
    `<span class="stat${notRun > 0 ? ' alert' : ' zero'}">${plural(notRun, 'step')} not run</span>`,
    ...(counting?.stale ? ['<span class="stat alert"><i class="key old"></i>out of date: the branch has moved since</span>'] : []),
    ...(earlier > 0 ? [`<span class="stat zero">${plural(earlier, 'earlier attempt')}</span>`] : []),
  ];
  return `${bar(seg('pass', passing) + seg('fail', failing))}${parts.join(SEP)}`;
}

/** The handoff's notes: one per non-blank line, with the label the agent led it with, if any. */
function handoffNotes(text: string | undefined): Array<{ label?: string; text: string }> {
  return (text ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '')
    .map((line) => {
      const m = LEADING_LABEL.exec(line);
      return m ? { label: m[1], text: line.slice(m[0].length) } : { text: line };
    });
}

/** The Handoff row's one line (bw-dckx): the labels the agent gave its notes, else the first sentence it wrote. */
function handoffSummary(text: string | undefined): string {
  const notes = handoffNotes(text);
  if (notes.length === 0) {
    return 'The agent wrote no handoff text';
  }
  const labels = [...new Set(notes.flatMap((n) => (n.label ? [n.label] : [])))];
  if (labels.length > 0) {
    return labels.map((l) => esc(l)).join(' · ');
  }
  const first = /^.*?[.!?](?=\s|$)/.exec(notes[0].text)?.[0] ?? notes[0].text;
  return esc(first.length > 160 ? `${first.slice(0, 157)}...` : first);
}

const compactTokens = (n: number): string => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n));

/**
 * The Run details row's one line (bw-dckx): what the bead cost (dollars at API rates, or for a plan bead its share of the
 * 5-hour window, never a dollar charge), its tokens with a bar of their kinds, the wall-clock time and the retries.
 */
export function runSummary(issue: Issue, capacityCost: CapacityCost | undefined): string {
  const bill = billOf(issue);
  const parts: string[] = [];
  let tokenBar = '';
  if (bill.usage) {
    const u = bill.usage;
    const tokens = u.input_tokens + u.output_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens;
    tokenBar = bar(seg('k-read', u.cache_read_input_tokens) + seg('k-write', u.cache_creation_input_tokens) + seg('k-in', u.input_tokens) + seg('k-out', u.output_tokens));
    if (usesPlanCapacity(issue)) {
      const [label, value] = planShareRows(tokens, capacityCost, storedPlanShareOf(issue))[1];
      parts.push(`${esc(label)}: <strong>${esc(value)}</strong>`);
    } else {
      parts.push(`<strong>${esc(usd(u.total_cost_usd))}</strong> at API rates`);
    }
    parts.push(`<strong>${esc(compactTokens(tokens))}</strong> tokens`);
  }
  if (bill.wallClockMs !== undefined) {
    parts.push(esc(formatDuration(bill.wallClockMs)));
  }
  if (bill.retries !== undefined) {
    parts.push(esc(plural(bill.retries, 'retry', 'retries')));
  }
  return parts.length === 0 ? 'No cost or time was recorded' : `${tokenBar}${parts.join(SEP)}`;
}

/** How the criteria stand, as one status: any not met fails, any without evidence warns. */
const criteriaStatus = (rows: CriterionRow[]): Status => (rows.some((r) => r.met === false) ? 'fail' : rows.every((r) => r.met === true) ? 'pass' : 'warn');
const criteriaWords = (rows: CriterionRow[]): string =>
  rows.length === 0 ? 'No acceptance criteria' : `<strong>${rows.filter((r) => r.met === true).length} of ${rows.length}</strong> acceptance criteria met`;

/** The decision block's three lines (bw-dckx): criteria met, the check that counts, the files Merge changes. Each jumps to its row. */
function verdictLines(rows: CriterionRow[], checks: ChecksRead, files: DecisionData['files']): string {
  const line = (target: string, icon: string, html: string): string =>
    `<li><a class="verdict-line" href="#row-${target}">${icon}<span>${html}</span>${ic('chev', 'go')}</a></li>`;
  return `<ul class="verdict-lines">
${line('criteria', rows.length === 0 ? ic('info', 'quiet') : statusIcon(criteriaStatus(rows)), criteriaWords(rows))}
${line('checks', statusIcon(checks.status), esc(checks.words))}
${line('files', ic('files', 'quiet'), filesWords(files))}
</ul>`;
}

/** One thing the user should know before deciding: a short label and one sentence. */
interface Flag {
  label: string;
  html: string;
}

/**
 * What the decision block lists under "Before merging" (bw-dckx): only exceptions, each derived from what the page
 * already reads, so a bead with none shows no list. The one agent-written source is a handoff note the agent itself
 * labelled "Not covered"; no other prose is interpreted.
 */
function flagsOf(state: DecisionData, rows: CriterionRow[], checks: ChecksRead, paths: PathChecks): Flag[] {
  const flags: Flag[] = [];
  const failing = checks.checks.filter((c) => !c.ok);
  if (checks.verdict?.failed) {
    flags.push({ label: 'Check failed', html: `${esc(checks.verdict.text)}.` });
  } else if (failing.length > 0) {
    flags.push({ label: 'Check failed', html: `${esc(failing.map((c) => { const first = c.detail.split('\n')[0].trim(); return first ? `${c.name}: ${first}` : c.name; }).join('; '))}.` });
  }
  const counting = checks.verdict?.row;
  if (counting?.stale) {
    flags.push({ label: 'Out of date', html: `The latest check ran on commit <code>${esc(counting.commit ?? '')}</code>, and the branch has moved since.` });
  }
  if (targetMovedOf(state.issue, state.files)) {
    flags.push({ label: 'Target moved', html: 'The target branch has moved since the checks ran; they run again at Merge.' });
  }
  const outside = checks.checks.find((c) => c.name === OUTSIDE_CHECK)?.outside;
  if (outside) {
    flags.push({ label: 'Outside the worktree', html: `${esc(plural(outside.total, 'path'))} changed outside the worktree.` });
  } else if (outsideSection(state.issue) !== '') {
    flags.push({ label: 'Outside the worktree', html: 'Not checked: Beadweaver could not compare what changed outside the worktree.' });
  }
  const numbers = (list: CriterionRow[]): string => `${list.length === 1 ? 'Criterion' : 'Criteria'} ${list.map((r) => `#${esc(r.n)}`).join(', ')}.`;
  const unmet = rows.filter((r) => r.met === false);
  if (unmet.length > 0) {
    flags.push({ label: 'Not met', html: numbers(unmet) });
  }
  const bare = rows.filter((r) => r.met === undefined);
  if (bare.length > 0) {
    flags.push({ label: 'No evidence', html: numbers(bare) });
  }
  const high = readAiReview(state.issue.metadata?.[META_AI_REVIEW])?.findings.filter((f) => f.severity === 'high').length ?? 0;
  if (high > 0) {
    flags.push({ label: 'AI review', html: `${esc(plural(high, 'high-severity finding'))}.` });
  }
  for (const note of handoffNotes(readHandoff(state.issue)?.handoff)) {
    if (note.label && /^not covered$/i.test(note.label)) {
      flags.push({ label: note.label, html: evidenceHtml(note.text, paths.exists, paths.folderExists) });
    }
  }
  return flags;
}

function flagsBlock(kind: DecisionKind, flags: Flag[]): string {
  if (flags.length === 0) {
    return '';
  }
  return `<div class="before-merging"><h2 class="before-title">${statusIcon('warn')}${kind === 'ready' ? 'Before merging' : 'What needs attention'}</h2>
<dl>${flags.map((f) => `<dt>${esc(f.label)}</dt><dd>${f.html}</dd>`).join('')}</dl></div><!-- /before -->`;
}

/** One row of the page before it is folded, so the bead page (bw-sjkr) draws the very same content. */
export interface ResultRow {
  id: string;
  title: string;
  icon: string;
  summary: string;
  body: string;
}

/**
 * The rows that say what came back: the criteria with their evidence, the handoff, the checks, the files and the run.
 * The Merge screen and the bead page both draw these, so a result reads the same on both.
 */
export function resultRowsOf(state: DecisionData, customerValue: string | undefined) {
  const paths: PathChecks = { exists: state.fileExists, folderExists: state.folderExists };
  const rows = criterionRows(state.issue);
  const checks = readChecks(state);
  const handoff = readHandoff(state.issue);
  const approved = rows.filter((r) => r.review).length;
  const criteria: ResultRow = {
    id: 'criteria',
    title: 'Acceptance criteria',
    icon: rows.length === 0 ? ic('info', 'quiet') : statusIcon(criteriaStatus(rows)),
    summary: `${criteriaWords(rows)}${approved > 0 ? `, ${approved} for the user’s review` : ''}`,
    body: `${headless(criteriaSection(state.issue, rows, paths, verifyRunsOf(checks.checks), state.mediaFor, state.runs))}
${afterMergeSection(rows, paths)}`,
  };
  const handoffRow: ResultRow = {
    id: 'handoff',
    title: 'Handoff',
    icon: ic('note', 'quiet'),
    summary: handoffSummary(handoff?.handoff),
    body: headless(handoffNotesSection(state.issue, paths, customerValue, state.pending?.epic)),
  };
  const checksRow: ResultRow = {
    id: 'checks',
    title: 'Checks',
    icon: statusIcon(checks.status),
    summary: checksSummary(checks),
    body: headless(checksSection(state.issue, state.runs, state.branchTip, state.now, state.pending?.runs)),
  };
  const files: ResultRow = { id: 'files', title: 'Files changed', icon: ic('files', 'quiet'), summary: filesWords(state.files), body: headless(filesChangedSection(state.issue, state.files)) };
  const run: ResultRow = { id: 'run', title: 'Run details', icon: ic('run', 'quiet'), summary: runSummary(state.issue, state.capacityCost), body: headless(statsSection(state)) };
  return {
    criteria,
    handoff: handoffRow,
    checks: checksRow,
    files,
    run,
    checkStatus: checks.status,
    /** "N of M acceptance criteria met", the latest check in words and the files changed, for a one-line summary. */
    words: { criteria: criteriaWords(rows), checks: esc(checks.words), files: filesWords(state.files) },
    reviewNumbers: rows.filter((r) => r.review).map((r) => r.n),
    /** The [review] criteria and the after-merge steps as two headed lists; '' when there are neither. */
    userLists: userListsOf(rows, paths),
    /** The agent's own summary as paragraphs; '' when it wrote none. */
    agentSummary: handoff?.summary ? notesParagraphs(handoff.summary, paths.exists, paths.folderExists) : '',
  };
}

export const foldResultRow = (r: ResultRow, open = false): string => foldRow(r.id, r.title, r.icon, r.summary, r.body, open);

/**
 * The page's content (bw-dckx): the decision block, then two groups of rows. For review holds what the user reads to
 * decide (criteria, handoff, checks); Supporting detail holds the diff and what the run cost.
 */
function decisionContent(state: DecisionData, customerValue: string | undefined): string {
  const paths: PathChecks = { exists: state.fileExists, folderExists: state.folderExists };
  const rows = criterionRows(state.issue);
  const checks = readChecks(state);
  const summary = readHandoff(state.issue)?.summary;
  const flags = flagsOf(state, rows, checks, paths);
  const markable = markableOf(state, rows);
  const controls: Controls = (n) => (markable.has(n) ? verdictControls(n, state.branchTip ?? '') : '');
  // The block's own state, shown on its edge: a failed check or an unmet criterion, else anything flagged, else clear.
  const cardState: Status = checks.status === 'fail' || rows.some((r) => r.met === false) ? 'fail' : flags.length > 0 ? 'warn' : 'pass';
  const block = [
    header(state.issue, state.kind, state.kind === 'ready' ? state.landsOn : undefined),
    summary ? `<div class="card-summary">${notesParagraphs(summary, paths.exists, paths.folderExists)}</div>` : '',
    state.actionFailure ? `<p class="problem" role="alert">${esc(state.actionFailure)}</p>` : '',
    conflictLine(state.files, state.landsOn),
    state.kind === 'failed' && state.decision ? decisionSection(state.decision) : '',
    verdictLines(rows, checks, state.files),
    flagsBlock(state.kind, flags),
    state.kind === 'ready' ? decisionsApprovedSection(state.issue) : '',
    actionsSection(state.kind, markable.size, watchLine(state.recording, state.watch)),
  ];
  const result = resultRowsOf(state, customerValue);
  const player = state.recording ? reviewBlock(state, state.recording, rows, paths, verifyRunsOf(checks.checks), controls) : '';
  const forReview = [
    player
      ? ''
      : `<div class="row-static" id="row-criteria">${criteriaSection(state.issue, rows, paths, verifyRunsOf(checks.checks), state.mediaFor, state.runs, controls)}
${afterMergeSection(rows, paths)}</div>`,
    staticRow(outsideSection(state.issue)),
    foldResultRow(result.handoff),
    foldResultRow(result.checks, checks.status !== 'pass'),
    staticRow(aiReviewSection(state.issue)),
    staticRow(demoSection(state.issue.id, state.demoMedia, rows, paths, state.mediaPruned, state.pending?.demo, player !== '')),
  ];
  const supporting = [
    foldResultRow(result.files, conflictsOf(state.files).length > 0),
    staticRow(whySection(state.issue, state.costTimelines, state.firstCommitAt, state.explanation)),
    foldResultRow(result.run),
  ];
  return `${CHANGED_BANNER}
${ICON_DEFS}
<main class="decision-page">
<section class="decision-card state-${cardState}" aria-label="Decision">
${block.filter((s) => s !== '').join('\n')}
</section>
<div class="detail">
${group('For review', 'what was asked, what the agent reports, what the checks show', forReview, player)}
${group('Supporting detail', 'the diff and what the run cost', supporting)}
</div>
</main>`;
}

/**
 * The decision screen (bw-jmqz.5), shown both at Merge (a Ready-to-merge bead) and at Stuck (a Failed
 * one): customer value, demo media or review pointers, the checks line with every result including
 * failures, the bill, every criterion with its ac_evidence ([review] first), and the state's own
 * actions. Everything shown is bead-store data, so the page is untrusted: besides the button wiring,
 * it posts nothing and runs no script without a nonce.
 */
export function renderDecisionPanel(state: DecisionPanelState, customerValue: string | undefined, nonce?: string, restore?: PageState): string {
  const title = state.kind === 'message' ? 'Beadweaver Decision' : `${state.issue.id} ${state.issue.title}`;
  const content =
    state.kind === 'message'
      ? `<p class="muted">${esc(state.text)}</p>`
      : decisionContent(state, customerValue);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${nonce ? `default-src 'none'; img-src https: data: vscode-resource:; media-src https: data: vscode-resource:; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`}">
<title>${esc(title)}</title>
<style>${STYLE}${RATING_STYLE}${state.kind !== 'message' && state.recording ? recordingStyle(state.recording.width) : ''}</style></head>
<body>
${content}
${nonce && state.kind !== 'message' ? `${pageStateBlock(restore)}<script nonce="${esc(nonce)}">const vscode = acquireVsCodeApi();${ZOOM_SOURCE}${FILE_LINK_SCRIPT}${PATH_ACTIONS_SCRIPT}${decisionScript(state.kind)}${EXPLAIN_SCRIPT}${PAGE_STATE_SCRIPT}${state.recording ? RECORDING_SCRIPT : ''}${state.kind === 'ready' ? VERDICT_SCRIPT : ''}</script>` : ''}
</body></html>`;
}
