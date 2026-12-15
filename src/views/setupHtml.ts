import { MODE_OPTIONS, STORE_OPTIONS, TRACKED_BEADS_WARNING, type RepoMode, type StealthLanding, type StoreLocation } from '../backend/stealth';
import { esc, PANEL_STYLE } from './html';
import type { SetupNeeds } from './setupNeeds';

/** What the setup page (bw-dfsv.1) shows. Nothing here is applied until the user presses Save. */
export interface SetupModel {
  repoName: string;
  /** The bead store folder the page sets up, shown in the header row beside Change... (bw-huzd). */
  storeFolder?: string;
  /** Whether the repo tracks `.beads/`: pre-selects the recommendation and decides the Stealth warning. */
  beadsTracked: boolean;
  /** The mode pre-selected (the recommendation for an unset repo, the recorded mode otherwise); absent when setup will create the repo (bw-dmyj). */
  preselected?: RepoMode;
  /** What the folder still needs: only the fields it lacks are asked for (bw-dmyj). */
  needs: SetupNeeds;
  /** The mode the user already recorded, if any. */
  recorded?: RepoMode;
  storeLocation: StoreLocation;
  /** The branch beads land on when it is not the default (bw-rjqy); '' lands them on the default branch. */
  targetBranch: string;
  /** The repo's default branch, named in the field's hint; absent when the repo has none yet. */
  defaultBranch?: string;
  /** Stealth only (bw-perw): the recorded landing choice; '' decides from origin (GitHub: pull request; otherwise local). */
  landing: StealthLanding | '';
  /** The repo's local branches, offered as a list to pick the target from; empty hides the list (the field still works). */
  branches: string[];
  /** Shown after a save. */
  saved?: string;
  /** True while git has not been read yet (bw-whwv): no mode is suggested and the git-derived fields are absent until a `details` message fills them in. */
  gitPending?: boolean;
}

/** What the setup page (and the listing, bw-egej) says about bd's and Dolt's usage figures (bw-egej.2). */
export const USAGE_METRICS_STATEMENT =
  'bd and Dolt, which Beadweaver runs, send anonymous usage figures to their makers by default: which commands run, the tool version and the operating system, never the user\'s beads or files.';

const list = (items: readonly string[]): string => `<ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`;

const BADGE = ' <span class="badge" title="Suggested because of what this repository tracks">suggested</span>';
const field = (id: string, label: string, value: string, hint: string): string =>
  `<p><label class="store"><strong>${label}</strong> <input type="text" id="${id}" value="${esc(value)}" spellcheck="false"> <span class="muted">${hint}</span></label></p>`;

/** The mode the page suggests: only once git has been read, and never for a folder setup will create (no `preselected` then). */
const suggestedMode = (m: SetupModel): RepoMode | undefined => (m.gitPending || m.preselected === undefined ? undefined : m.beadsTracked ? 'stealthOff' : 'stealthOn');

/** The fields that depend on git (a branch name for a folder with no git, a missing identity); the bead id prefix does not. */
const gitNeedsHtml = (need: SetupNeeds): string =>
  [
    need.branch ? field('init-branch', 'Branch name', need.branch.value, 'This folder has no git yet; the first branch is created with this name.') : '',
    need.identity?.name ? field('git-name', 'Git user name', '', 'Git has no user.name for this folder; commits need one.') : '',
    need.identity?.email ? field('git-email', 'Git user email', '', 'Git has no user.email for this folder; commits need one.') : '',
  ].join('\n');

const whyText = (m: SetupModel): string =>
  m.gitPending
    ? 'Reading this folder\'s git details; the suggested choice appears when they are in.'
    : m.preselected === undefined
      ? 'This folder has no git yet, so no mode is suggested: the user chooses.'
      : m.beadsTracked
        ? 'This repository already tracks .beads/, so Stealth off is suggested.'
        : 'This repository does not track .beads/, so Stealth on is suggested.';

const branchHint = (m: SetupModel): string => (m.defaultBranch ? `the default branch (${esc(m.defaultBranch)})` : 'the default branch');

const branchListHtml = (m: SetupModel): string =>
  m.branches.length > 0
    ? `<select id="target-list" size="${Math.min(Math.max(m.branches.length + 1, 3), 8)}" aria-label="Local branches">
<option value=""${m.targetBranch === '' ? ' selected' : ''}>Default branch${m.defaultBranch ? ` (${esc(m.defaultBranch)})` : ''}</option>
${m.branches.map((b) => `<option value="${esc(b)}"${m.targetBranch === b ? ' selected' : ''}>${esc(b)}</option>`).join('\n')}
</select>
<p class="muted">Pick one of this repository's local branches, or type another below, such as one that exists only on origin.</p>`
    : '';

/**
 * What git adds to a page that opened without it (bw-whwv): the `details` message body. HTML fragments are built here from
 * the same helpers the first paint uses, so a page filled in late reads exactly as one rendered with git. `checked` is the
 * mode to check when the user has not picked one; the page never overrides a pick (it applies it only while no card is checked).
 */
export function renderSetupDetails(m: SetupModel, picked?: RepoMode): Record<string, unknown> {
  return {
    type: 'details',
    beadsTracked: m.beadsTracked,
    suggested: suggestedMode(m) ?? null,
    checked: picked ?? m.preselected ?? null,
    why: whyText(m),
    needsHtml: gitNeedsHtml(m.needs),
    warning: m.beadsTracked ? TRACKED_BEADS_WARNING : '',
    branchHint: branchHint(m),
    branchesHtml: branchListHtml(m),
    placeholder: m.defaultBranch ?? 'default branch',
    targetBranch: m.targetBranch,
  };
}

/** The setup page: one card per mode with its implications, the store choice for Stealth, and a Save button. */
export function renderSetup(m: SetupModel, nonce: string): string {
  const suggested = suggestedMode(m);
  const cards = MODE_OPTIONS.map((o) => {
    return `<label class="card" for="mode-${o.mode}">
  <input type="radio" name="mode" id="mode-${o.mode}" value="${o.mode}"${m.preselected === o.mode ? ' checked' : ''}>
  <span class="card-body">
    <strong>${esc(o.title)}</strong><span class="badge-slot" data-mode="${o.mode}">${suggested === o.mode ? BADGE : ''}</span>
    <span class="muted">${esc(o.summary)}</span>
    <em>What changes for the user</em>${list(o.forYou)}
    <em>What a teammate would see</em>${list(o.teammateSees)}
  </span>
</label>`;
  }).join('\n');
  const stores = STORE_OPTIONS.map(
    (s) => `<label class="store"><input type="radio" name="store" value="${s.location}"${m.storeLocation === s.location ? ' checked' : ''}${s.available ? '' : ' disabled'}> <strong>${esc(s.title)}</strong> <span class="muted">${esc(s.detail)}</span></label>`,
  ).join('\n');
  const need = m.needs;
  const prefixField = field('id-prefix', 'Bead id prefix', need.idPrefix.value, 'Beads are named with this prefix, for example ' + esc(need.idPrefix.value) + '-abc. Start with a letter or underscore; use letters, digits, underscores and hyphens.');
  const why = whyText(m);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<title>Set up Beadweaver</title>
<style nonce="${nonce}">${PANEL_STYLE}
  .card { display: flex; gap: 10px; border: 1px solid var(--vscode-panel-border); border-radius: var(--r-chip); padding: 10px 12px; margin: 10px 0; cursor: pointer; }
  .card:has(input:checked) { border-color: var(--vscode-focusBorder); }
  .card-body { display: block; } .card-body > span:not(.badge):not(.badge-slot), .card-body > em { display: block; margin-top: 4px; }
  .card ul { margin: 2px 0 0; padding-left: 18px; }
  .store { display: block; margin: 4px 0; }
  .warning { border: 1px solid var(--vscode-editorWarning-foreground); border-radius: var(--r-chip); padding: 8px 12px; margin: 10px 0; }
  .saved { margin-top: 10px; }
  #target-list { min-width: 20em; background: var(--vscode-input-background); color: var(--vscode-input-foreground); border: 1px solid var(--vscode-panel-border); }
</style></head>
<body>
<p id="store-row"><strong>Bead store:</strong> <span id="store-folder">${esc(m.storeFolder ?? m.repoName)}</span> <button type="button" class="btn" id="change-store">Change...</button></p>
<h1>How should Beadweaver live in ${esc(m.repoName)}?</h1>
<p class="muted"><span id="why">${esc(why)}</span> The suggestion only pre-selects a choice: nothing changes until the user presses Save. The choice is stored in the user's home folder, never in the repository, and the user can come back here to change it.</p>
${cards}
<h2>What this folder needs</h2>
<div id="needs-git">${gitNeedsHtml(need)}</div>
${prefixField}
<div id="store" ${m.preselected === 'stealthOn' ? '' : 'hidden'}>
<h2>Where should the bead store live?</h2>
${stores}
<h2>How should finished beads land?</h2>
<p class="muted">A pull request pushes one neutrally named branch and opens a GitHub pull request, so it needs gh and a GitHub origin. Local squashes the bead onto the local target branch and pushes nothing: the user opens any work item or pull request by hand. When the main checkout has uncommitted changes, or the target branch is checked out in another worktree, Merge refuses and changes nothing.</p>
<p><label class="store"><strong>Landing</strong> <select id="landing">
  <option value=""${m.landing === '' ? ' selected' : ''}>Decide from origin (GitHub: pull request; otherwise local)</option>
  <option value="pullRequest"${m.landing === 'pullRequest' ? ' selected' : ''}>Pull request</option>
  <option value="local"${m.landing === 'local' ? ' selected' : ''}>Local: squash onto the local target branch, push nothing</option>
</select></label></p>
</div>
<h2>Which branch should finished beads land on?</h2>
<p class="muted">Leave this empty to land on <span id="branch-hint">${branchHint(m)}</span>. Name a branch, such as a long-lived feature branch, and new beads start from it, merge into it and open pull requests against it; the default branch is never touched. The branch must already exist here or on origin. The user can change this later with <em>Beadweaver: Set Target Branch</em>.</p>
<div id="branch-list">${branchListHtml(m)}</div>
<p><label class="store"><strong>Target branch</strong> <input type="text" id="target" value="${esc(m.targetBranch)}" placeholder="${esc(m.defaultBranch ?? 'default branch')}" spellcheck="false"></label></p>
<h2>The bead store and its backup</h2>
<p class="muted">The bead store helps one user turn ideas into working code. In a single-user project it can also hold larger work items; work shared with other people belongs in a shared tracker such as GitHub Issues.</p>
<p class="muted">Give the store one backup destination of its own, never shared with another person or another store: a private repository of the user's own or a synced folder, not the code remote. Set it with <em>Beadweaver: Back up the bead store…</em>.</p>
<p class="muted">To move to a second computer, back up on the first and restore on the second with <em>Beadweaver: Restore store from backup…</em>. Only one computer holds the live store at a time. Use of one store by more than one person has never been tested; that it overwrites or conflicts is reasoned, not observed.</p>
<h2>Usage figures</h2>
<p class="muted">${esc(USAGE_METRICS_STATEMENT)} Nothing changes unless the user ticks the box and presses Save, and the user can come back here to change it.</p>
<p><label class="store"><input type="checkbox" id="metrics-off" disabled> <strong>Turn off usage figures for both bd and Dolt</strong> <span class="muted" id="metrics-note">Checking the current setting.</span></label></p>
<div id="warning" class="warning" role="alert" hidden>${m.beadsTracked ? esc(TRACKED_BEADS_WARNING) : ''}</div>
<div id="plan" class="warning" role="region" aria-label="Changes to approve" hidden>
<strong id="plan-message"></strong>
<div id="plan-missing"></div>
<div id="plan-changes"></div>
<p id="plan-buttons"><button type="button" class="btn btn-primary" id="approve">Approve and apply these changes</button> <button type="button" class="btn" id="decline">Decline</button></p>
</div>
<p><button type="button" class="btn btn-primary" id="save">Save choice</button></p>
<p id="status" class="saved" role="status">${m.saved ? esc(m.saved) : m.recorded ? `Currently recorded: ${esc(m.recorded === 'stealthOn' ? 'Stealth on' : 'Stealth off')}.` : 'No choice recorded yet; Beadweaver behaves as Stealth off until the user chooses.'}</p>
<script nonce="${nonce}">
const vscode = acquireVsCodeApi();
let tracked = ${m.beadsTracked ? 'true' : 'false'};
const mode = () => document.querySelector('input[name=mode]:checked')?.value;
const sync = () => {
  document.getElementById('store').hidden = mode() !== 'stealthOn';
  document.getElementById('warning').hidden = !(tracked && mode() === 'stealthOn');
};
// bw-whwv: the host hears each pick, so details read from git after the page opened never replace it.
document.querySelectorAll('input[name=mode]').forEach((r) => r.addEventListener('change', () => { sync(); vscode.postMessage({ type: 'picked', mode: mode() }); }));
sync();
const field = document.getElementById('target');
let list;
const bindList = () => {
  list = document.getElementById('target-list');
  if (list) { list.addEventListener('change', () => { field.value = list.value; }); }
};
bindList();
field.addEventListener('input', () => { if (list) { list.selectedIndex = [...list.options].findIndex((o) => o.value === field.value.trim()); } });
// What git adds once it has been read (bw-whwv). A card the user already picked stays checked.
const applyDetails = (d) => {
  tracked = d.beadsTracked;
  document.getElementById('why').textContent = d.why;
  document.getElementById('warning').textContent = d.warning;
  document.getElementById('needs-git').innerHTML = d.needsHtml;
  document.getElementById('branch-hint').innerHTML = d.branchHint;
  document.getElementById('branch-list').innerHTML = d.branchesHtml;
  field.placeholder = d.placeholder;
  if (field.value === '' && d.targetBranch) { field.value = d.targetBranch; }
  bindList();
  document.querySelectorAll('.badge-slot').forEach((s) => {
    s.textContent = '';
    if (s.dataset.mode === d.suggested) {
      s.append(' ');
      const badge = add(s, 'span', 'suggested');
      badge.className = 'badge';
      badge.title = 'Suggested because of what this repository tracks';
    }
  });
  if (!mode() && d.checked) { document.getElementById('mode-' + d.checked).checked = true; }
  sync();
};
const metricsBox = document.getElementById('metrics-off');
let metricsBase;
const plan = document.getElementById('plan');
let pending;
const hidePlan = () => { plan.hidden = true; pending = undefined; };
const add = (parent, tag, text) => { const el = document.createElement(tag); el.textContent = text; parent.appendChild(el); return el; };
const build = () => {
  const msg = { type: 'choose', mode: mode(), storeLocation: document.querySelector('input[name=store]:checked')?.value, targetBranch: document.getElementById('target').value, landing: document.getElementById('landing').value, idPrefix: document.getElementById('id-prefix').value.trim() };
  for (const [key, id] of [['initBranch', 'init-branch'], ['gitName', 'git-name'], ['gitEmail', 'git-email']]) {
    const el = document.getElementById(id);
    if (el) { msg[key] = el.value.trim(); }
  }
  if (metricsBase !== undefined && metricsBox.checked !== metricsBase) { msg.usageMetricsOff = metricsBox.checked; }
  return msg;
};
document.getElementById('change-store').addEventListener('click', () => vscode.postMessage({ type: 'changeStore' }));
document.getElementById('save').addEventListener('click', () => { hidePlan(); vscode.postMessage(build()); });
// Approve sends the same choice again with the ids of the changes the user was shown; Beadweaver applies only those.
document.getElementById('approve').addEventListener('click', () => {
  if (!pending) { return; }
  const msg = { ...build(), approve: pending.changes.map((c) => c.id) };
  hidePlan();
  document.getElementById('status').textContent = 'Applying the approved changes...';
  vscode.postMessage(msg);
});
document.getElementById('decline').addEventListener('click', () => {
  hidePlan();
  document.getElementById('status').textContent = 'Declined. Nothing was changed and no choice was recorded.';
});
window.addEventListener('message', (e) => {
  if (e.data?.type === 'details') { applyDetails(e.data); }
  if (e.data?.type === 'status') { document.getElementById('status').textContent = e.data.message; }
  if (e.data?.type === 'plan') {
    pending = e.data;
    document.getElementById('status').textContent = e.data.message;
    document.getElementById('plan-message').textContent = e.data.message;
    const missing = document.getElementById('plan-missing');
    const changes = document.getElementById('plan-changes');
    missing.textContent = '';
    changes.textContent = '';
    for (const m of e.data.missing) {
      const box = add(missing, 'p', '');
      add(box, 'strong', 'Missing: ' + m.label + ' ');
      add(box, 'span', (m.fix.kind === 'command' ? 'Run: ' : 'Get it from: ') + m.fix.text);
    }
    for (const c of e.data.changes) {
      const box = add(changes, 'div', '');
      box.className = 'card';
      const body = add(box, 'span', '');
      add(body, 'strong', c.title);
      add(body, 'p', 'Change: ' + c.change);
      add(body, 'p', 'Touches: ' + c.touches);
      add(body, 'p', (c.teammatesSee ? 'Teammates will see it. ' : 'Teammates will not see it. ') + c.teammates);
    }
    document.getElementById('plan-buttons').hidden = e.data.missing.length > 0;
    plan.hidden = false;
  }
  if (e.data?.type === 'metrics') {
    metricsBase = e.data.off;
    metricsBox.checked = e.data.off;
    metricsBox.disabled = false;
    document.getElementById('metrics-note').textContent = e.data.off ? 'Both are off now.' : 'Both are on now.';
  }
});
</script>
</body></html>`;
}
