import { MIN_JUDGMENTS, type GateEntryView, type GateView, type JudgmentHistory, type LayerNotice, type Lifecycle, type LifecycleStage, type TimeLimitRow, type TimeLimits, type ValidationRow } from '../gates/lifecycleModel';
import { layerName, LOOP_CANCEL_RULES, LOOP_FIELD_WORDS, LOOP_STOP_CONDITIONS, MODE_WORDS, type GateMode, type GateSource, type LoopCancelRule, type LoopField, type LoopStopCondition, type ResolvedEntry, type ResolvedGate, type ResolvedLoop, type ValidationType } from '../gates/policy';
import type { AreaRule } from '../gates/readPolicy';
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

/** The badge for one entry: icon, border and word all follow the effective mode (bw-hagt); the type only picks the variant (AI review, decision review). */
export function entryBadge(type: ValidationType, mode: GateMode): Badge & { cls: string } {
  // The word always names the mode (bw-kdec), so it agrees with the mode text beside it; the icon is who checks.
  const how = modeWord(mode);
  if (type === 'human') {
    const icon = mode === 'human-after' ? svg(PERSON_OUTLINE('')) : mode === 'sampled' ? svg(PERSON_OUTLINE(' stroke-dasharray="2 1.5"')) : svg(PERSON);
    return { cls: 'human', icon, word: how };
  }
  if (type === 'ai-review') {
    return { cls: 'ai', icon: svg(SPARKLE), word: mode === 'automatic' ? 'AI review' : `AI review, ${how.toLowerCase()}` };
  }
  if (type === 'decision-review') {
    return { cls: 'human', icon: svg(PERSON_OUTLINE('')), word: mode === 'automatic' ? 'Decision review' : `Decision review, ${how.toLowerCase()}` };
  }
  // bw-hagt: the shape follows the effective mode, like the word. A check at any mode where a person acts (approval
  // before, review after, sampled) wears that person shape; only a check that decides alone wears the dashed ring.
  if (mode !== 'automatic') return entryBadge('human', mode);
  return { cls: 'check', icon: svg(RING), word: how };
}

/** The badge word for a mode: what happens to the work, in the same terms as {@link modePhrase}. */
function modeWord(mode: GateMode): string {
  switch (mode) {
    case 'human-before': return 'Approval';
    case 'human-after': return 'Review after';
    case 'sampled': return 'Sampled review';
    default: return 'Automatic';
  }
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
  .layer-notices { border: 2px dashed var(--vscode-descriptionForeground); border-radius: var(--r-chip); padding: 6px 12px; margin: 14px 0 0; }
  .layer-notices .word { font-weight: var(--fw-semibold); }
  .layer-notices ul { margin: 4px 0 0; padding-left: 18px; }
  summary:focus-visible { outline: 1px solid var(--vscode-focusBorder); outline-offset: 2px; }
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

/**
 * bw-ksqs: the empty-state line must not contradict checks the settings layers declare. When the gate's checks come only from
 * settings (named checks, from any layer but the built-in default), say so and name the layers; otherwise undefined.
 */
function settingsChecksNote(p: ResolvedGate | undefined): string | undefined {
  const layers = [...new Set((p?.entries ?? []).filter((e) => e.type === 'check' && e.check && e.layer !== 'default').map((e) => layerLabel(e.layer)))];
  return layers.length === 0 ? undefined : `The checks below come from the ${layers.join(' and ')} settings, not from this project’s validations table.`;
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`;

/** How often a human judged an entry, and, when the judgment never varied, that it could be sampled or automatic (evidence, not a change). */
function historyLine(h: JudgmentHistory): string {
  const counts = `Judged ${plural(h.judged, 'time')}: ${h.approvals} approved, ${h.rejections} rejected.`;
  const flag =
    h.verdict === 'candidate'
      ? ` <span class="chip candidate" data-verdict="candidate">Never varied in ${h.judged} judgments</span> A candidate for sampled review or an automatic check. This is evidence, not a change; change it with “Edit this gate…” on the Merge gate.`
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

/** The layer names a reader knows: user, project and local, as in Claude Code (bw-egej.4). */
export function layerLabel(layer: GateSource): string {
  return layerName(layer);
}

/** A mode as a short phrase, never the raw setting name. */
export function modePhrase(mode: GateMode, sample?: number): string {
  return mode === 'sampled' ? `${MODE_WORDS.sampled}, 1 in ${sample ?? '?'}` : MODE_WORDS[mode];
}

const TYPE_NAMES: Readonly<Record<ValidationType, string>> = { check: 'Check', human: 'User', 'ai-review': 'AI review', 'decision-review': 'Decision review' };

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

/** One configured entry limited to areas: who checks and how, the areas it is for and the layer that wrote it. */
function areaRuleRow(r: AreaRule): string {
  const e = r.entry;
  const name = e.check ? `<code>${esc(e.check)}</code>` : esc(TYPE_NAMES[e.type]);
  const areas = r.areas.map((a) => `<span class="chip area" data-area="${esc(a)}">in area ${esc(a)}</span>`).join(' ');
  const layer = `<span class="chip layer" data-layer="${esc(r.layer)}">from ${esc(layerLabel(r.layer))}</span>`;
  return `<li class="entry policy-entry area-rule">${entryBadgeHtml(e.type, e.mode)}<span class="step">${name}</span><span class="what muted">${esc(modePhrase(e.mode, e.sample))} ${areas} ${layer}</span></li>`;
}

/** The effective policy of one gate for the chosen scope: each entry with where it came from, and any lock or ignored layer. */
function policyBlock(p: ResolvedGate, editable: boolean, areaRules: readonly AreaRule[] = []): string {
  const rules = areaRules.length > 0
    ? `<h4>Rules for particular areas</h4><p class="muted">Each applies only to a bead in the area it names; choose the area, or a bead in it, to see it take effect.</p><ul class="entries" data-area-rules="${esc(p.gate)}">${areaRules.map(areaRuleRow).join('')}</ul>`
    : '';
  const lock = p.lock ? `<p class="gate-note lock-note"><span class="icon" aria-hidden="true">${svg(LOCK)}</span><span class="word">Locked</span> by the project settings: no layer can go below ${esc(modePhrase(p.lock))}.</p>` : '';
  const edit = editable ? `<p><button type="button" class="btn-secondary" data-edit-gate="${esc(p.gate)}">Edit this gate…</button></p>` : '';
  return `<div class="policy" data-policy="${esc(p.gate)}"><h4>Effective policy</h4>${lock}<ul class="entries">${p.entries.map(policyRow).join('')}</ul>${rules}${edit}</div>`;
}

/** The Merge gate's validations (bw-tfwx.16): each with where it runs, whether it runs on its own, and whether an agent may ask for it. */
function validationsBlock(rows: readonly ValidationRow[]): string {
  if (rows.length === 0) {
    return '<div class="pool" data-validation-pool><h4>Validations</h4><p class="muted">No validations are declared in this project’s settings.</p></div>';
  }
  const row = (r: ValidationRow): string =>
    `<li class="entry pool-entry" data-validation="${esc(r.name)}"><span class="step"><code>${esc(r.name)}</code></span><span class="what muted">${esc(r.where)}</span><span class="what">` +
    `<span class="chip" data-required="${r.required}">${r.required ? 'Required' : 'Optional'}</span> ` +
    `<span class="chip ask" data-agent-may-ask="${r.agentMayAsk}">${r.agentMayAsk ? 'An agent may ask for it' : 'An agent may not ask for it'}</span></span></li>`;
  return `<div class="pool" data-validation-pool><h4>Validations</h4><p class="muted">Required ones run at this gate on their own; an optional one runs only when someone asks.</p><ul class="entries">${rows.map(row).join('')}</ul></div>`;
}

const STOP_WORDS: Readonly<Record<LoopStopCondition, string>> = { 'repeated-cause': 'the same cause repeats', 'rounds-spent': 'the failed rounds are spent', 'budget-used': 'the optional-run budget is used' };
const CANCEL_WORDS: Readonly<Record<LoopCancelRule, string>> = { 'new-push': 'a new push arrives', 'bead-closed': 'the bead is closed', superseded: 'a newer run supersedes it' };

/** How the loop runs at a gate, in words, each setting with the layer it came from. */
function loopBlock(l: ResolvedLoop): string {
  const v = l.values;
  const chips = (f: LoopField): string =>
    `<span class="chip layer" data-layer="${esc(l.sources[f])}">from ${esc(layerLabel(l.sources[f]))}</span>${l.locked[f] ? ` <span class="chip lock"><span class="icon" aria-hidden="true">${svg(LOCK)}</span><span class="word">Locked</span></span>` : ''}`;
  const li = (f: LoopField, text: string): string => `<li class="entry loop-entry" data-loop-field="${f}"><span class="step">${esc(upperFirst(LOOP_FIELD_WORDS[f]))}</span><span class="what">${esc(text)} ${chips(f)}</span></li>`;
  const list = (items: readonly string[]): string => items.join(', ');
  const items = [
    li('failedRounds', `${plural(v.failedRounds, 'failed round')} before the agent must stop`),
    li('stopOn', `Stops and asks the user when ${list(v.stopOn.map((s) => STOP_WORDS[s]))}`),
    li('optionalRuns', `${plural(v.optionalRuns, 'optional run')} the agent may spend`),
    li('runsAtOnce', `${plural(v.runsAtOnce, 'run')} at once`),
    li('cancelOn', `Cancels runs still going when ${list(v.cancelOn.map((c) => CANCEL_WORDS[c]))}`),
  ];
  return `<div class="loop" data-loop="${esc(l.gate)}"><h4>How the loop runs</h4><ul class="entries">${items.join('')}</ul></div>`;
}

const upperFirst = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Every layer that could not be read or was ignored, in one place near the top (bw-qzkv); empty when there is none. */
function noticesBlock(notices: readonly LayerNotice[]): string {
  if (notices.length === 0) {
    return '';
  }
  const item = (n: LayerNotice): string =>
    n.kind === 'unreadable'
      ? `<li data-notice="unreadable">${esc(upperFirst(n.subject ?? 'a setting'))} ${n.plural ? 'are' : 'is'} ignored because ${esc(n.text)}.${n.detail ? `<details><summary>Details</summary><code>${esc(n.detail)}</code></details>` : ''}</li>`
      : `<li data-notice="ignored">The ${esc(layerLabel(n.layer!))} value for the ${esc(n.gate!)} gate is ignored because ${esc(n.text)}.</li>`;
  return `<section class="layer-notices" data-layer-notices aria-label="Layers not used"><h2><span class="word">Some settings are not used</span></h2><ul>${notices.map(item).join('')}</ul></section>`;
}

function gateCard(g: GateView, s: LifecycleStage, editable: boolean): string {
  const stage = s.id;
  const entries = g.entries.filter((e) => e.stage === stage);
  const here = g.stage === stage;
  const policy = (g.policy && here ? policyBlock(g.policy, editable, g.areaRules) : '') + (g.validations && here ? validationsBlock(g.validations) : '') + (g.loop && here ? loopBlock(g.loop) : '');
  const note = entries.some((e) => e.validation) ? undefined : settingsChecksNote(g.policy && g.stage === stage ? g.policy : undefined) ?? EMPTY_NOTES[`${g.id}:${stage}`];
  if (entries.length === 0 && !note && !policy) {
    return '';
  }
  return `<section class="gate" data-gate="${esc(g.id)}" aria-label="${esc(s.label)}: ${esc(g.label)} gate">
<h3>${esc(g.label)} gate</h3>
${entries.length > 0 ? `<ul class="entries">${entries.map(entryRow).join('')}</ul>` : ''}${note ? `<p class="gate-note muted">${esc(note)}</p>` : ''}${policy}
</section>`;
}

/** The fixed checks that run in a stage: automatic and built in, so no setting changes them yet. */
function builtInCard(s: LifecycleStage): string {
  if (s.builtIn.length === 0) {
    return '';
  }
  return `<section class="gate" data-gate="built-in" aria-label="${esc(s.label)}: Built-in checks">
<h3>Built-in checks</h3>
<ul class="entries">${s.builtIn.map(entryRow).join('')}</ul>
<p class="gate-note muted">Fixed: Beadweaver can't configure these yet.</p>
</section>`;
}

/** A `gateTimeouts` key as a reader knows it: a tier by what it covers, a command as itself. */
function limitName(key: string): string {
  return key === 'kit' || key === 'integration' ? `Every ${key} test command` : `<code>${esc(key)}</code>`;
}

/** The time limits of the commands Build and tests runs (bw-nfrt), on the Verify stage. */
function timeLimitsCard(t: TimeLimits, editable: boolean): string {
  const row = (r: TimeLimitRow): string =>
    `<li class="entry limit-entry"><span class="step">${limitName(r.key)}</span><span class="what">${r.minutes} min <span class="muted">${r.set === undefined ? 'built in' : `from ${esc(t.source)} settings`}</span></span></li>`;
  const edit = editable ? '<p><button type="button" class="btn-secondary" data-edit-limits>Edit time limits…</button></p>' : '';
  return `<section class="gate" data-time-limits aria-label="Time limits">
<h3>Time limits</h3>
<p class="gate-note muted">A command that runs longer is stopped, in Build and tests and in the merge queue’s re-check. Build and tests allows twice the limit while another test run is going.</p>
<ul class="entries">${t.rows.map(row).join('')}</ul>${edit}
</section>`;
}

function stageSection(s: LifecycleStage, lifecycle: Lifecycle, editable: boolean): string {
  const limits = s.id === 'verify' && lifecycle.timeLimits ? timeLimitsCard(lifecycle.timeLimits, editable) : '';
  const cards = [...lifecycle.gates.map((g) => gateCard(g, s, editable)), builtInCard(s), limits].filter((c) => c !== '');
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
  /** Allows the page's script (it only reports the choice, or an edit request, back to the extension). */
  nonce?: string;
  /** Draws "Edit this gate…" on each effective-policy block and "Edit areas…" at the top (bw-uvke.6); needs a nonce. */
  editable?: boolean;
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
  const editable = opts.editable === true && opts.nonce !== undefined;
  const withScript = withPicker || editable;
  const content = `<header><h1>Gates</h1>
<p class="muted">Where a bead's work is checked on its way to <code>main</code>, as Beadweaver works today. This is the path of a bead that ships code. ${editable ? 'Choose “Edit this gate…” to change how strictly a gate checks.' : 'This page shows the gates but does not change them yet.'}</p>
${withPicker ? picker(opts.scopes!, opts.scope) : ''}${editable ? '<p><button type="button" class="btn-secondary" data-edit-areas>Edit areas…</button></p>' : ''}</header>
${noticesBlock(lifecycle.notices)}
<ol class="flow">${lifecycle.stages.map((s) => stageSection(s, lifecycle, editable)).join('\n')}</ol>`;
  const script = withScript
    ? `<script nonce="${esc(opts.nonce!)}">const vscode = acquireVsCodeApi(); const pick = document.getElementById('scope'); if (pick) { pick.addEventListener('change', (e) => vscode.postMessage({ scope: e.target.value })); } document.querySelectorAll('[data-edit-gate]').forEach((b) => b.addEventListener('click', () => vscode.postMessage({ edit: b.getAttribute('data-edit-gate') }))); document.querySelectorAll('[data-edit-areas]').forEach((b) => b.addEventListener('click', () => vscode.postMessage({ editAreas: true }))); document.querySelectorAll('[data-edit-limits]').forEach((b) => b.addEventListener('click', () => vscode.postMessage({ editLimits: true })));</script>`
    : '';
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';${withScript ? ` script-src 'nonce-${esc(opts.nonce!)}';` : ''}${opts.cspSource ? ` img-src ${opts.cspSource};` : ''}">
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

// ---- The editor (bw-uvke.6) ----

export interface GateEditorOptions {
  nonce: string;
  cspSource?: string;
  /** Names of the validations table's entries, for a `check` entry to pick from by name (never a second list). */
  checkNames?: readonly string[];
  /** The result of the last save: shown at the top. */
  notice?: { ok: boolean; text: string };
  /** The gate's effective loop settings (bw-tfwx.16): the editor shows them, and posts only the ones the user changed. */
  loop?: ResolvedLoop;
}

/** The loop fieldset of the gate editor: the effective values as the form's starting point, each field's layer beside it. */
function loopFieldset(l: ResolvedLoop): string {
  const v = l.values;
  const num = (f: 'failedRounds' | 'runsAtOnce' | 'optionalRuns', min: number): string =>
    `<label>${esc(upperFirst(LOOP_FIELD_WORDS[f]))} <input type="number" name="${f}" min="${min}" value="${v[f]}" data-initial="${v[f]}"> <span class="muted">from ${esc(layerLabel(l.sources[f]))}${l.locked[f] ? ', locked by the project' : ''}</span></label>`;
  const boxes = <T extends string>(f: 'stopOn' | 'cancelOn', all: readonly T[], words: Readonly<Record<T, string>>, on: readonly T[]): string =>
    `<div class="row" data-loop-list="${f}" data-initial="${esc(all.filter((x) => on.includes(x)).join(','))}"><span>${esc(upperFirst(LOOP_FIELD_WORDS[f]))} <span class="muted">from ${esc(layerLabel(l.sources[f]))}${l.locked[f] ? ', locked by the project' : ''}</span></span>${all.map((x) => `<label><input type="checkbox" name="${f}" value="${esc(x)}"${on.includes(x) ? ' checked' : ''}> ${esc(upperFirst(words[x]))}</label>`).join('')}</div>`;
  return `<fieldset data-loop-fields><legend>How the loop runs</legend>
<p class="muted">Changes here go to the layer chosen below. Only the settings changed are written; the rest stay as they are.</p>
<div class="row">${num('failedRounds', 0)}${num('optionalRuns', 0)}${num('runsAtOnce', 1)}</div>
${boxes('stopOn', LOOP_STOP_CONDITIONS, STOP_WORDS, v.stopOn)}
${boxes('cancelOn', LOOP_CANCEL_RULES, CANCEL_WORDS, v.cancelOn)}
</fieldset>`;
}

const EDITOR_STYLE = `
  .editor fieldset { border: 1px solid var(--vscode-panel-border); border-radius: var(--r-chip); margin: 14px 0; padding: 8px 12px; }
  .editor legend { font-weight: var(--fw-semibold); padding: 0 6px; }
  .editor label { display: block; margin: 4px 0; }
  /* Author CSS beats the browser's built-in [hidden] { display: none }, so restore it above any .editor rule that sets display (bw-surw). */
  .editor [hidden] { display: none; }
  .editor .row { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; padding: 6px 0; border-top: 1px solid var(--vscode-panel-border); }
  .editor .row:first-of-type { border-top: 0; }
  .editor input[type=text], .editor input[type=number], .editor select, .editor textarea { font: inherit; color: var(--vscode-input-foreground); background: var(--vscode-input-background); border: 1px solid var(--vscode-input-border, var(--vscode-panel-border)); padding: 2px 6px; }
  .editor textarea { width: 100%; min-height: 8em; font-family: var(--vscode-editor-font-family); }
  .editor .layer-opt { display: grid; grid-template-columns: 1.5em 1fr; gap: 0 4px; padding: 4px 0; }
  .editor .layer-opt .why { grid-column: 2; }
  .notice { border: 2px solid var(--vscode-descriptionForeground); border-radius: var(--r-chip); padding: 6px 12px; margin: 12px 0; }
  .notice.bad { border-style: dashed; }
  .notice .word { font-weight: var(--fw-semibold); }
`;

const MODE_OPTIONS: readonly { value: GateMode; label: string }[] = [
  { value: 'human-before', label: 'The user approves first (approval before)' },
  { value: 'human-after', label: 'The user reviews afterwards (review after)' },
  { value: 'sampled', label: 'The user reviews 1 in N (sampled)' },
  { value: 'automatic', label: 'Decided automatically (no user)' },
];
const TYPE_OPTIONS: readonly { value: ValidationType; label: string }[] = [
  { value: 'human', label: 'User' },
  { value: 'check', label: 'Check (from the validations table)' },
  { value: 'ai-review', label: 'AI review' },
  { value: 'decision-review', label: 'Decision review' },
];

const LAYER_CHOICES = [
  { value: 'local', label: 'Local: just this user, on this project', why: 'Written now to the user’s local file for this project. Only this user sees it; it takes effect at once.' },
  { value: 'global', label: 'User: just this user, on every project', why: 'Written now to the user’s own settings file. Only this user sees it; it takes effect at once.' },
  { value: 'team', label: 'Project: everyone on this project', why: 'Creates a bead that changes only .beadweaver/settings.json. It takes effect for everyone once it merges through the merge queue.' },
] as const;

const selectHtml = (name: string, options: readonly { value: string; label: string }[], chosen: string): string =>
  `<select name="${name}">${options.map((o) => `<option value="${esc(o.value)}"${o.value === chosen ? ' selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;

function entryEditRow(e: ResolvedEntry | undefined, checkNames: readonly string[]): string {
  const when = e?.when ?? {};
  const types = Array.isArray(when.type) ? when.type.join(', ') : (when.type ?? '');
  const hasReview = when.hasReview === undefined ? '' : String(when.hasReview);
  const checks = [...new Set([...(e?.check ? [e.check] : []), ...checkNames])];
  return `<div class="row" data-entry>
<label>Who checks ${selectHtml('type', TYPE_OPTIONS, e?.type ?? 'human')}</label>
<label>Mode ${selectHtml('mode', MODE_OPTIONS, e?.mode ?? 'human-before')}</label>
<label data-sample-field${(e?.mode ?? 'human-before') === 'sampled' ? '' : ' hidden'}>1 in <input type="number" name="sample" min="1" value="${esc(e?.sample ?? '')}" aria-label="Sample: review 1 in N"></label>
<label>Check ${selectHtml('check', [{ value: '', label: '(none)' }, ...checks.map((c) => ({ value: c, label: c }))], e?.check ?? '')}</label>
<label>Only for type <input type="text" name="whenType" value="${esc(types)}" placeholder="any"></label>
<label>with a label <input type="text" name="whenLabels" value="${esc((when.labels ?? []).join(', '))}" placeholder="any"></label>
<label>[review] criteria ${selectHtml('whenHasReview', [{ value: '', label: 'either' }, { value: 'true', label: 'has' }, { value: 'false', label: 'has none' }], hasReview)}</label>
<label>in area <input type="text" name="whenAreas" value="${esc((when.areas ?? []).join(', '))}" placeholder="any"></label>
<button type="button" class="btn-secondary" data-remove>Remove</button>
</div>`;
}

function layerFieldset(locked: GateMode | undefined, what: string): string {
  const lockNote = locked
    ? `<p class="lock-note"><span class="icon" aria-hidden="true">${svg(LOCK)}</span><span class="word">Locked</span> This gate is locked by the project settings: nothing may go below ${esc(modePhrase(locked))}. The user and local layers cannot loosen this; to change it, choose <strong>Project</strong>, which is reviewed and merged like any change.</p>`
    : '';
  return `<fieldset data-layers><legend>Who is this change for?</legend>${lockNote}
${LAYER_CHOICES.map((c, i) => `<div class="layer-opt"><input type="radio" name="layer" id="layer-${c.value}" value="${c.value}" data-layer-choice="${c.value}"${(locked ? c.value === 'team' : i === 0) ? ' checked' : ''}><label for="layer-${c.value}">${esc(c.label)}</label><span class="why muted">${esc(c.why)}</span></div>`).join('\n')}
</fieldset>
<p class="muted">This changes ${esc(what)}.</p>`;
}

function editorPage(body: string, script: string, o: { nonce: string; cspSource?: string }): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(o.nonce)}';">
<title>Beadweaver Gates</title>
<style>${STYLE}${EDITOR_STYLE}</style></head>
<body><div class="editor">${body}</div>
<script nonce="${esc(o.nonce)}">const vscode = acquireVsCodeApi();${script}</script>
</body></html>`;
}

const noticeHtml = (n: GateEditorOptions['notice']): string =>
  n ? `<p class="notice ${n.ok ? 'ok' : 'bad'}" role="status"><span class="word">${n.ok ? 'Saved' : 'Not saved'}.</span> ${esc(n.text)}</p>` : '';

const GATE_TITLES: Readonly<Record<string, string>> = { plan: 'Plan', launch: 'Launch', merge: 'Merge', afterMerge: 'After merge', close: 'Close' };

/** The editor for one gate: its entries (who checks, mode, rules), and the layer to write. Posts `{save: {gate, layer, entries}}`. */
export function renderGateEditor(gate: string, current: ResolvedGate, o: GateEditorOptions): string {
  const checkNames = o.checkNames ?? [];
  const rows = (current.entries.length > 0 ? current.entries : [undefined]).map((e) => entryEditRow(e, checkNames)).join('\n');
  const body = `<h1>Edit the ${esc(GATE_TITLES[gate] ?? gate)} gate</h1>
<p class="muted">Each entry says who checks, how strictly, and for which beads. A bead matching an entry is checked as it says; entries for the same check collapse to the strictest.</p>
${noticeHtml(o.notice)}
<form id="gate-form" data-gate="${esc(gate)}">
<fieldset><legend>Entries</legend><div id="entries">${rows}</div><template id="blank">${entryEditRow(undefined, checkNames)}</template><p><button type="button" class="btn-secondary" id="add">Add an entry</button></p></fieldset>
${o.loop ? loopFieldset(o.loop) : ''}
${layerFieldset(current.lock, `the ${GATE_TITLES[gate] ?? gate} gate`)}
<p><button type="submit" class="btn-primary">Save</button><button type="button" class="btn-secondary" id="cancel">Back to the gates</button></p>
</form>`;
  const script = `
const form = document.getElementById('gate-form');
const list = (v) => v.split(',').map((s) => s.trim()).filter((s) => s !== '');
function readRow(r) {
  const f = (n) => r.querySelector('[name=' + n + ']').value;
  const e = { type: f('type'), mode: f('mode') };
  if (e.mode === 'sampled') { e.sample = Number(f('sample')); }
  if (e.type === 'check' && f('check') !== '') { e.check = f('check'); }
  const when = {};
  const t = list(f('whenType')); if (t.length === 1) { when.type = t[0]; } else if (t.length > 1) { when.type = t; }
  const l = list(f('whenLabels')); if (l.length) { when.labels = l; }
  const a = list(f('whenAreas')); if (a.length) { when.areas = a; }
  if (f('whenHasReview') !== '') { when.hasReview = f('whenHasReview') === 'true'; }
  if (Object.keys(when).length) { e.when = when; }
  return e;
}
document.getElementById('add').addEventListener('click', () => { document.getElementById('entries').appendChild(document.getElementById('blank').content.cloneNode(true)); });
form.addEventListener('change', (ev) => { if (ev.target.name === 'mode') { ev.target.closest('[data-entry]').querySelector('[data-sample-field]').hidden = ev.target.value !== 'sampled'; } });
form.addEventListener('click', (ev) => { if (ev.target.hasAttribute('data-remove')) { ev.target.closest('[data-entry]').remove(); } });
document.getElementById('cancel').addEventListener('click', () => vscode.postMessage({ cancel: true }));
form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const layer = form.querySelector('[name=layer]:checked').value;
  vscode.postMessage({ save: { gate: form.getAttribute('data-gate'), layer, entries: [...document.querySelectorAll('#entries [data-entry]')].map(readRow), loop: readLoop() } });
});
function readLoop() {
  const loop = {};
  for (const n of ['failedRounds', 'optionalRuns', 'runsAtOnce']) {
    const i = form.querySelector('[name=' + n + ']');
    if (i && i.value !== i.getAttribute('data-initial')) { loop[n] = Number(i.value); }
  }
  for (const n of ['stopOn', 'cancelOn']) {
    const g = form.querySelector('[data-loop-list=' + n + ']');
    if (!g) { continue; }
    const now = [...g.querySelectorAll('input:checked')].map((c) => c.value);
    if (now.join(',') !== g.getAttribute('data-initial')) { loop[n] = now; }
  }
  return Object.keys(loop).length ? loop : undefined;
}`;
  return editorPage(body, script, o);
}

/** The areas editor: one area per line, `name: path, path`. Posts `{saveAreas: {layer, text}}`. */
export function renderAreasEditor(areas: Readonly<Record<string, { paths: readonly string[] }>>, o: GateEditorOptions): string {
  const text = Object.entries(areas).map(([n, a]) => `${n}: ${a.paths.join(', ')}`).join('\n');
  const body = `<h1>Edit areas</h1>
<p class="muted">An area is a named part of the product, as path prefixes (<code>src/dispatch/</code>) or exact paths. A gate rule can then say “in area …”. One area per line: <code>name: path, path</code>.</p>
${noticeHtml(o.notice)}
<form id="areas-form">
<fieldset><legend>Areas</legend><textarea name="text" aria-label="Areas, one per line">${esc(text)}</textarea></fieldset>
${layerFieldset(undefined, 'the areas')}
<p><button type="submit" class="btn-primary">Save</button><button type="button" class="btn-secondary" id="cancel">Back to the gates</button></p>
</form>`;
  const script = `
const form = document.getElementById('areas-form');
document.getElementById('cancel').addEventListener('click', () => vscode.postMessage({ cancel: true }));
form.addEventListener('submit', (ev) => { ev.preventDefault(); vscode.postMessage({ saveAreas: { layer: form.querySelector('[name=layer]:checked').value, text: form.querySelector('[name=text]').value } }); });`;
  return editorPage(body, script, o);
}

/** The time-limit editor (bw-nfrt): minutes per command and tier, and the layer to write. Posts `{saveTimeouts: {layer, timeouts}}`. */
export function renderTimeLimitsEditor(t: TimeLimits, o: GateEditorOptions): string {
  const row = (r: TimeLimitRow): string =>
    `<div class="row"><label>${limitName(r.key)} <input type="number" data-key="${esc(r.key)}" min="1" step="any" value="${r.set ?? ''}" placeholder="${r.minutes}"> minutes</label></div>`;
  const from = t.rows.some((r) => r.set !== undefined) ? `<p class="muted">The values shown come from the ${esc(t.source)} settings.</p>` : '';
  const body = `<h1>Edit time limits</h1>
<p class="muted">How long each command may run before it is stopped. An empty box keeps the built-in limit, shown in grey. A command’s own limit wins over its tier’s.</p>
${noticeHtml(o.notice)}${from}
<form id="limits-form">
<fieldset><legend>Time limits</legend>${t.rows.map(row).join('')}</fieldset>
${layerFieldset(undefined, 'the whole list of time limits in that layer. Local settings win over project settings, and project over user')}
<p><button type="submit" class="btn-primary">Save</button><button type="button" class="btn-secondary" id="cancel">Back to the gates</button></p>
</form>`;
  const script = `
const form = document.getElementById('limits-form');
document.getElementById('cancel').addEventListener('click', () => vscode.postMessage({ cancel: true }));
form.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const timeouts = {};
  for (const i of form.querySelectorAll('[data-key]')) { if (i.value !== '') { timeouts[i.getAttribute('data-key')] = Number(i.value); } }
  vscode.postMessage({ saveTimeouts: { layer: form.querySelector('[name=layer]:checked').value, timeouts } });
});`;
  return editorPage(body, script, o);
}

/** `name: path, path` lines as an areas map; a malformed line is returned as the problem. */
export function parseAreasText(text: string): { areas: Record<string, string[]> } | { problem: string } {
  const areas: Record<string, string[]> = {};
  for (const line of text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== '')) {
    const at = line.indexOf(':');
    const name = at < 0 ? '' : line.slice(0, at).trim();
    const paths = at < 0 ? [] : line.slice(at + 1).split(',').map((p) => p.trim()).filter((p) => p !== '');
    if (name === '' || paths.length === 0) { return { problem: `“${line}” is not “name: path, path”` }; }
    areas[name] = paths;
  }
  return { areas };
}
