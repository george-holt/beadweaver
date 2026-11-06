import { MIN_JUDGMENTS, type GateEntryView, type GateView, type JudgmentHistory, type Lifecycle, type LifecycleStage } from '../gates/lifecycleModel';
import type { GateMode, GateSource, ResolvedEntry, ResolvedGate, ValidationType } from '../gates/policy';
import type { ScopeChoice } from '../gates/scope';
import { esc, TOKEN_STYLE } from './html';

/**
 * The Gates page (bw-uvke.1, docs/design/gates.md "Today"): the lifecycle as a vertical timeline of stage sections,
 * each holding the gates that check it as sub-cards. Every stage has the same weight: an automatic stage matters as
 * much as an approval, so nothing is emphasised by who checks. Forward only: the rail shows order, not the spec's
 * send-backs (a later bead). Read-only by construction: no form control, no button, no script.
 *
 * Who checks is the signal on every row, as an icon plus a word that differ in shape and border style, never colour
 * alone (bd memory colour-never-the-only-signal), so the page needs no key: a person (Approval), a command
 * (Automatic) or an AI agent (AI review). Only the first two occur today; the third is drawn for the agentic gates the
 * spec's validation types already name. Pure: everything is escaped text from the model.
 */

/**
 * Inline SVG on a 16px grid, drawn at codicon weight (a codicon font would need a font-src rule and resource roots in
 * a page that loads nothing).
 */
const svg = (inner: string): string => `<svg viewBox="0 0 16 16" width="14" height="14" fill="currentColor" focusable="false">${inner}</svg>`;
const PERSON = '<circle cx="8" cy="5" r="3"/><path d="M2 14.5c0-3.2 2.7-5.2 6-5.2s6 2 6 5.2z"/>';
const PERSON_OUTLINE = (dash: string): string => `<g fill="none" stroke="currentColor" stroke-width="1.5"${dash}><circle cx="8" cy="5" r="2.6"/><path d="M2.75 14.5c0-2.8 2.4-4.5 5.25-4.5s5.25 1.7 5.25 4.5z"/></g>`;
const RING = '<circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 2"/><circle cx="8" cy="8" r="2"/>';
const LOCK = '<path d="M4 7V5a4 4 0 018 0v2h1v8H3V7zm2 0h4V5a2 2 0 00-4 0z"/>';
const DOWN = '<path d="M8 13L2 6h4V1h4v5h4z"/>';
const SPARKLE ='<path d="M8 1l1.6 4.4L14 7l-4.4 1.6L8 13l-1.6-4.4L2 7l4.4-1.6z"/><path d="M13 11l.6 1.4L15 13l-1.4.6L13 15l-.6-1.4L11 13l1.4-.6z"/>';

interface Badge {
  icon: string;
  word: string;
}

/** The badge for one entry: the icon is who checks; the word adds how (when a person acts, or that a check decides alone). */
export function entryBadge(type: ValidationType, mode: GateMode): Badge & { cls: string } {
  if (type === 'human') {
    if (mode === 'human-after') {
      return { cls: 'human', icon: svg(PERSON_OUTLINE('')), word: 'Review after' };
    }
    if (mode === 'sampled') {
      return { cls: 'human', icon: svg(PERSON_OUTLINE(' stroke-dasharray="2 1.5"')), word: 'Sampled review' };
    }
    return { cls: 'human', icon: svg(PERSON), word: 'Approval' };
  }
  if (type === 'ai-review') {
    return { cls: 'ai', icon: svg(SPARKLE), word: 'AI review' };
  }
  if (type === 'decision-review') {
    return { cls: 'human', icon: svg(PERSON_OUTLINE('')), word: 'Decision review' };
  }
  return { cls: 'check', icon: svg(RING), word: 'Automatic' };
}

const STYLE = `
  ${TOKEN_STYLE}
  body { font-family: var(--vscode-font-family); font-size: var(--fs-body); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 0 18px 24px; max-width: 860px; }
  h1 { font-size: 1.6em; font-weight: var(--fw-semibold); margin: 16px 0 4px; }
  h2 { font-size: 1.1em; font-weight: var(--fw-semibold); margin: 0; padding: 0; border: 0; }
  h3 { font-size: 1em; font-weight: var(--fw-semibold); margin: 0 0 2px; }
  .muted { color: var(--vscode-descriptionForeground); }
  code { font-family: var(--vscode-editor-font-family); }
  .flow { list-style: none; margin: 18px 0 0 7px; padding: 0 0 0 24px; border-left: 2px solid var(--vscode-panel-border); }
  .stage { position: relative; padding: 0 0 20px; }
  .stage:last-child { padding-bottom: 0; }
  .stage::before { content: ''; position: absolute; left: -32px; top: 4px; width: 12px; height: 12px; border-radius: 50%; background: var(--vscode-editor-background); border: 2px solid var(--vscode-descriptionForeground); }
  .stage-summary { margin: 2px 0 0; }
  .gate { border: 1px solid var(--vscode-panel-border); border-radius: var(--r-chip); padding: 6px 12px; margin: 8px 0 0; }
  .gate-note { margin: 4px 0 2px; font-style: italic; }
  .entries { list-style: none; margin: 0; padding: 0; }
  .entry { display: grid; grid-template-columns: 9em 1fr; gap: 1px 12px; align-items: baseline; padding: 6px 0; border-top: 1px solid var(--vscode-panel-border); }
  .entry:first-child { border-top: 0; }
  .entry .step { font-weight: var(--fw-semibold); }
  .entry .what, .entry .cmds, .entry .history { grid-column: 2; }
  .chip.candidate { border-style: dashed; border-width: 2px; color: var(--vscode-foreground); font-weight: var(--fw-semibold); }
  .mode { display: inline-block; padding: 1px 8px; border-radius: var(--r-chip); border: 1px solid var(--vscode-descriptionForeground); white-space: nowrap; width: fit-content; }
  .mode.check { border-style: dashed; }
  .mode.ai { border-style: dotted; border-width: 2px; }
  .mode .icon { margin-right: 5px; display: inline-block; vertical-align: -2px; }
  h4 { font-size: 0.95em; font-weight: var(--fw-semibold); margin: 10px 0 2px; }
  .policy { border-top: 1px solid var(--vscode-panel-border); margin-top: 8px; }
  .chip { display: inline-block; padding: 0 7px; margin-left: 4px; border-radius: var(--r-chip); border: 1px solid var(--vscode-descriptionForeground); white-space: nowrap; }
  .chip.layer { border-style: dotted; }
  .chip.lock { border-width: 2px; font-weight: var(--fw-semibold); color: var(--vscode-foreground); }
  .chip.loosened { border-style: dashed; border-width: 2px; color: var(--vscode-foreground); }
  .chip .icon, .lock-note .icon { margin-right: 4px; display: inline-block; vertical-align: -2px; }
  .lock-note .word { font-weight: var(--fw-semibold); }
  .scope { margin: 14px 0 0; }
  .scope select { font: inherit; color: var(--vscode-dropdown-foreground); background: var(--vscode-dropdown-background); border: 1px solid var(--vscode-dropdown-border); padding: 2px 6px; }
  body.vscode-high-contrast .flow, body.vscode-high-contrast .gate, body.vscode-high-contrast .mode, body.vscode-high-contrast .entry, body.vscode-high-contrast .stage::before,
  body.vscode-high-contrast-light .flow, body.vscode-high-contrast-light .gate, body.vscode-high-contrast-light .mode, body.vscode-high-contrast-light .entry, body.vscode-high-contrast-light .stage::before { border-color: var(--vscode-contrastBorder, var(--vscode-panel-border)); }
`;

/** A badge as an icon and a word. */
export function entryBadgeHtml(type: ValidationType, mode: GateMode): string {
  const b = entryBadge(type, mode);
  return `<span class="mode ${b.cls}"><span class="icon" aria-hidden="true">${b.icon}</span><span class="word">${esc(b.word)}</span></span>`;
}

/** Shown on a stage's gate card when the project's validations table declares nothing there. Keyed `gate:stage`. */
const EMPTY_NOTES: Readonly<Record<string, string>> = {
  'merge:merge': 'No automatic checks are declared for merge in this project’s validations table.',
  'afterMerge:landed': 'No checks are declared to run after a merge in this project’s validations table.',
};

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** How often a human judged an entry, and, when the judgment never varied, that it could be sampled or automatic (evidence, not a change). */
function historyLine(h: JudgmentHistory): string {
  const counts = `Judged ${plural(h.judged, 'time')}: ${h.approvals} approved, ${h.rejections} rejected.`;
  const flag =
    h.verdict === 'candidate'
      ? ` <span class="chip candidate" data-verdict="candidate">Never varied in ${h.judged} judgments</span> A candidate for sampled review or an automatic check. This is evidence, not a change; you will change it in the gate editor, which is not built yet.`
      : h.verdict === 'too-few'
        ? ` <span class="chip" data-verdict="too-few">Too few judgments</span> At least ${MIN_JUDGMENTS} are needed before a pattern means anything.`
        : '';
  return `<span class="history muted">${esc(counts)}${flag}</span>`;
}

function entryRow(e: GateEntryView): string {
  const cmds = e.commands && e.commands.length > 0 ? `<span class="cmds">${e.commands.map((c) => `<code>${esc(c)}</code>`).join(' ')}</span>` : '';
  const history = e.history && e.mode !== 'automatic' ? historyLine(e.history) : '';
  return `<li class="entry">${entryBadgeHtml(e.type, e.mode)}<span class="step">${e.validation ? `<code>${esc(e.label)}</code>` : esc(e.label)}</span><span class="what muted">${esc(e.detail)}</span>${cmds}${history}</li>`;
}

/** The layer names a reader knows: the repo layer is the team's. */
export function layerLabel(layer: GateSource): string {
  return layer === 'repo' ? 'team' : layer === 'default' ? 'built-in default' : layer;
}

/** A mode as a short phrase, never the raw setting name. */
export function modePhrase(mode: GateMode, sample?: number): string {
  switch (mode) {
    case 'human-before': return 'approval before';
    case 'human-after': return 'review after';
    case 'sampled': return `sampled review, 1 in ${sample ?? '?'}`;
    default: return 'automatic';
  }
}

const TYPE_NAMES: Readonly<Record<ValidationType, string>> = { check: 'Check', human: 'Person', 'ai-review': 'AI review', 'decision-review': 'Decision review' };

function policyRow(e: ResolvedEntry): string {
  const name = e.check ? `<code>${esc(e.check)}</code>` : esc(TYPE_NAMES[e.type]);
  const chips = [
    `<span class="chip layer" data-layer="${esc(e.layer)}">from ${esc(layerLabel(e.layer))}</span>`,
    e.locked ? `<span class="chip lock"><span class="icon" aria-hidden="true">${svg(LOCK)}</span><span class="word">Locked</span></span>` : '',
    e.loosened && e.loosenedFrom
      ? `<span class="chip loosened"><span class="icon" aria-hidden="true">${svg(DOWN)}</span><span class="word">Loosened</span> from ${esc(layerLabel(e.loosenedFrom.layer))}’s ${esc(modePhrase(e.loosenedFrom.mode))}</span>`
      : '',
  ].filter((c) => c !== '');
  return `<li class="entry policy-entry">${entryBadgeHtml(e.type, e.mode)}<span class="step">${name}</span><span class="what muted">${esc(modePhrase(e.mode, e.sample))} ${chips.join(' ')}</span></li>`;
}

/** The effective policy of one gate for the chosen scope: each entry with where it came from, and any lock or ignored layer. */
function policyBlock(p: ResolvedGate): string {
  const lock = p.lock ? `<p class="gate-note lock-note"><span class="icon" aria-hidden="true">${svg(LOCK)}</span><span class="word">Locked</span> by the team: no layer can go below ${esc(modePhrase(p.lock))}.</p>` : '';
  const ignored = p.ignored.map((i) => `<p class="gate-note muted ignored">The ${esc(layerLabel(i.layer))} value is ignored: ${esc(i.reason)}.</p>`).join('');
  return `<div class="policy" data-policy="${esc(p.gate)}"><h4>Effective policy</h4>${lock}<ul class="entries">${p.entries.map(policyRow).join('')}</ul>${ignored}</div>`;
}

function gateCard(g: GateView, stage: string): string {
  const entries = g.entries.filter((e) => e.stage === stage);
  const policy = g.policy && g.stage === stage ? policyBlock(g.policy) : '';
  const note = !entries.some((e) => e.validation) ? EMPTY_NOTES[`${g.id}:${stage}`] : undefined;
  if (entries.length === 0 && !note && !policy) {
    return '';
  }
  return `<section class="gate" data-gate="${esc(g.id)}" aria-label="${esc(g.label)} gate">
<h3>${esc(g.label)} gate</h3>
${entries.length > 0 ? `<ul class="entries">${entries.map(entryRow).join('')}</ul>` : ''}${note ? `<p class="gate-note muted">${esc(note)}</p>` : ''}${policy}
</section>`;
}

/** The fixed checks that run in a stage: automatic and built in, so no setting changes them yet. */
function builtInCard(s: LifecycleStage): string {
  if (s.builtIn.length === 0) {
    return '';
  }
  return `<section class="gate" data-gate="built-in" aria-label="Built-in checks">
<h3>Built-in checks</h3>
<ul class="entries">${s.builtIn.map(entryRow).join('')}</ul>
<p class="gate-note muted">Fixed: you can't configure these yet.</p>
</section>`;
}

function stageSection(s: LifecycleStage, lifecycle: Lifecycle): string {
  const cards = [...lifecycle.gates.map((g) => gateCard(g, s.id)), builtInCard(s)].filter((c) => c !== '');
  return `<li class="stage" data-stage="${esc(s.id)}" data-checkpoints="${esc(s.checkpoints.join(' '))}">
<h2>${esc(s.label)}</h2>
<p class="stage-summary muted">${esc(s.summary)}</p>
${cards.join('\n')}
</li>`;
}

export interface GatesPageOptions {
  cspSource?: string;
  /** The scope picker's choices; omitted, the page has no picker (and no script). */
  scopes?: readonly ScopeChoice[];
  /** The chosen scope's value. */
  scope?: string;
  /** Allows the picker's one script (it only reports the choice back to the extension). */
  nonce?: string;
}

const GROUP_LABEL = { project: '', area: 'Areas', bead: 'Beads' } as const;

function picker(scopes: readonly ScopeChoice[], scope: string | undefined): string {
  const option = (c: ScopeChoice): string => `<option value="${esc(c.value)}"${c.value === scope ? ' selected' : ''}>${esc(c.label)}</option>`;
  const body = (['project', 'area', 'bead'] as const)
    .map((g) => {
      const own = scopes.filter((c) => c.group === g);
      return own.length === 0 ? '' : g === 'project' ? own.map(option).join('') : `<optgroup label="${GROUP_LABEL[g]}">${own.map(option).join('')}</optgroup>`;
    })
    .join('');
  return `<p class="scope"><label for="scope">Show the policy for </label><select id="scope">${body}</select></p>`;
}

/** The Gates page for `lifecycle`. */
export function renderGatesPage(lifecycle: Lifecycle, opts: GatesPageOptions = {}): string {
  const withPicker = opts.scopes !== undefined && opts.scopes.length > 0 && opts.nonce !== undefined;
  const content = `<header><h1>Gates</h1>
<p class="muted">Where a bead's work is checked on its way to <code>main</code>, as Beadweaver works today. This is the path of a bead that ships code. You can look here but not change anything yet.</p>
${withPicker ? picker(opts.scopes!, opts.scope) : ''}</header>
<ol class="flow">${lifecycle.stages.map((s) => stageSection(s, lifecycle)).join('\n')}</ol>`;
  const script = withPicker
    ? `<script nonce="${esc(opts.nonce!)}">const vscode = acquireVsCodeApi(); document.getElementById('scope').addEventListener('change', (e) => vscode.postMessage({ scope: e.target.value }));</script>`
    : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';${withPicker ? ` script-src 'nonce-${esc(opts.nonce!)}';` : ''}${opts.cspSource ? ` img-src ${opts.cspSource};` : ''}">
<title>Beadweaver Gates</title>
<style>${STYLE}</style></head>
<body>
${content}
${script}
</body></html>`;
}

export function renderGatesMessage(text: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';">
<title>Beadweaver Gates</title><style>${STYLE}</style></head>
<body><p class="muted">${esc(text)}</p></body></html>`;
}
