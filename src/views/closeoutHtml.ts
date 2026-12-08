import { ChildEvidence, CloseoutBundle, CriterionEntry, FollowUpRef } from '../closeout/evidence';
import { CasePoint, CaseResult, CloseoutReasoning, CriterionVerdict } from '../closeout/reason';
import { FILE_LINK_SCRIPT, linkPaths } from './decisionHtml';
import { PATH_ACTIONS_SCRIPT, PATH_ACTIONS_STYLE, pathActions } from './evidencePathHtml';
import { esc, TOKEN_STYLE } from './html';
import { mediaGoneHtml } from './mediaGone';

/**
 * The epic close-out panel's page (bw-msxj.2, docs/design/closeout.md): the evidence bundle (bw-msxj.1) per
 * acceptance criterion, each criterion a card like the decision screen's (decisionHtml.ts) with the child beads
 * serving it as a table -- status, close reason, merged commit, demo media, verification sentences, the child's own
 * ac_evidence -- and its deferred follow-ups. Then the children no criterion claims, the open follow-ups and the
 * '(not built)' markers. Pure: everything is bead-store text, escaped. Without a nonce the page runs no script and
 * loads nothing; with one (bw-fwnf) every evidence path carries Reveal in File Explorer / Copy full path, and paths
 * in evidence text that `exists` vouches for link to the file, as on the decision screen.
 */

/** The panel's half of the page (bw-fwnf): the script nonce and the existence checks against its evidence root. */
export interface CloseoutRenderOptions {
  nonce?: string;
  exists?: (rel: string) => boolean;
  folderExists?: (rel: string) => boolean;
  /** The reasoners' report (bw-msxj.8): per criterion the case for, the case against and the verdict. Absent: none yet. */
  reasoning?: CloseoutReasoning;
  /** The webview URI of an image the report cites (bw-msxj.8), or undefined when it is not a file the panel can show. */
  imageSrc?: (ref: string) => string | undefined;
  /** The webview's `cspSource`: lets `img-src` load the URIs `imageSrc` returns. */
  cspSource?: string;
}

const IMAGE_REF = /\.(?:png|gif|jpe?g|svg|webp)$/i;

const STYLE = `
  ${TOKEN_STYLE}
  body { font-family: var(--vscode-font-family); font-size: var(--fs-body); color: var(--vscode-foreground); background: var(--vscode-editor-background); padding: 0 18px 18px; max-width: 1100px; }
  h1 { font-size: var(--fs-title); font-weight: var(--fw-semibold); margin: 14px 0 4px; }
  h2 { font-size: var(--fs-meta); font-weight: var(--fw-semibold); margin: 18px 0 4px; border-bottom: 1px solid var(--vscode-panel-border); }
  .badge { padding: 1px 7px; border-radius: var(--r-chip); color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); margin-right: 6px; }
  table { border-collapse: collapse; width: 100%; margin: 4px 0; }
  th, td { text-align: left; vertical-align: top; padding: 3px 10px 3px 0; border-bottom: 1px solid var(--vscode-panel-border); }
  th { font-size: var(--fs-meta); font-weight: var(--fw-semibold); color: var(--vscode-descriptionForeground); }
  td ul { margin: 0; padding-left: 16px; }
  code { font-family: var(--vscode-editor-font-family); }
  .muted { color: var(--vscode-descriptionForeground); }
  .met { color: var(--vscode-testing-iconPassed); }
  .unmet { color: var(--vscode-testing-iconFailed); }
  .partial { color: var(--vscode-descriptionForeground); }
  .ac-card { border: 1px solid var(--vscode-panel-border); border-radius: var(--r-chip); padding: 6px 10px; margin: 8px 0; }
  .ac-head { display: flex; gap: 8px; align-items: baseline; }
  .ac-n { color: var(--vscode-descriptionForeground); }
  .ac-text { flex: 1; font-weight: var(--fw-semibold); }
  .sub { font-size: var(--fs-meta); font-weight: var(--fw-semibold); margin: 8px 0 2px; }
  a { color: var(--vscode-textLink-foreground); }
  .verdict { margin: 6px 0; padding: 4px 8px; border-left: 3px solid var(--vscode-panel-border); }
  .verdict.met { border-left-color: var(--vscode-testing-iconPassed); }
  .verdict.not-met { border-left-color: var(--vscode-testing-iconFailed); }
  .verdict.unclear { border-left-color: var(--vscode-descriptionForeground); }
  .verdict-word { font-weight: var(--fw-semibold); }
  .cases { display: flex; gap: 12px; }
  .case { flex: 1; min-width: 0; }
  .case ul { margin: 0; padding-left: 16px; }
  .evidence-img { max-width: 100%; max-height: 260px; display: block; margin: 4px 0; border: 1px solid var(--vscode-panel-border); }
  .bar { display: inline-block; width: 120px; height: 8px; background: var(--vscode-panel-border); border-radius: 4px; vertical-align: middle; overflow: hidden; }
  .bar > span { display: block; height: 100%; background: var(--vscode-testing-iconPassed); }
  button.rerun { margin-left: 8px; }
  ${PATH_ACTIONS_STYLE}
`;

const section = (title: string, inner: string): string => `<h2>${esc(title)}</h2>\n${inner}`;
const empty = (text: string): string => `<p class="muted">${esc(text)}</p>`;
/** How paths render on this page: with their actions and links (a nonce was given), or as plain escaped text. */
interface Paths {
  actions: boolean;
  exists?: (rel: string) => boolean;
  folderExists?: (rel: string) => boolean;
  imageSrc?: (ref: string) => string | undefined;
}

/** Evidence text, its vouched-for paths linked and given their actions when the page is wired. */
const evidenceText = (s: string, p: Paths): string => (p.actions && p.exists ? linkPaths(s, p.exists, { folderExists: p.folderExists }) : esc(s));
/** A path the bundle names on its own (demo media, a spec page), with its actions when the page is wired. */
const pathCode = (rel: string, shown: string, p: Paths): string => `<code>${esc(shown)}</code>${p.actions ? pathActions(rel) : ''}`;
const list = (items: string[], p: Paths): string => (items.length === 0 ? '' : `<ul>${items.map((s) => `<li>${evidenceText(s, p)}</li>`).join('')}</ul>`);

/** The criterion's status word, from its children alone (no judgement: that is the reasoners', bw-msxj.7). */
function statusHtml(c: CriterionEntry): string {
  const total = c.children.length;
  if (total === 0) {
    return '<span class="status unmet">no child bead</span>';
  }
  const closed = c.children.filter((ch) => ch.status === 'closed').length;
  const cls = closed === total ? 'met' : closed === 0 ? 'unmet' : 'partial';
  return `<span class="status ${cls}">${esc(`${closed} of ${total} closed`)}</span>`;
}

/** The evidence cell: verification sentences from the close reason, then the child's ac_evidence, then its demo media paths. */
function evidenceCell(ch: ChildEvidence, p: Paths): string {
  const parts = [
    list(ch.verification, p),
    ch.acEvidence.length > 0 ? list(ch.acEvidence.map((e) => `#${e.criterion} ${e.met ? 'met' : 'not met'}: ${e.evidence}`), p) : '',
    ch.demoMedia.length > 0 ? `<ul>${ch.demoMedia.map((m) => `<li>${pathCode(m, m, p)}</li>`).join('')}</ul>` : '',
  ].filter((s) => s !== '');
  return parts.length > 0 ? parts.join('') : '<span class="muted">none recorded</span>';
}

function childrenTable(children: ChildEvidence[], p: Paths): string {
  const rows = children
    .map(
      (ch) =>
        `<tr><td><code>${esc(ch.id)}</code><br>${esc(ch.title)}</td><td>${esc(ch.status)}</td><td>${ch.closeReason ? esc(ch.closeReason) : '<span class="muted">none</span>'}</td><td>${
          ch.mergedCommit ? `<code title="${esc(ch.mergedCommit)}">${esc(ch.mergedCommit.slice(0, 8))}</code>` : '<span class="muted">none</span>'
        }</td><td>${evidenceCell(ch, p)}</td></tr>`,
    )
    .join('');
  return `<table class="children"><tr><th>Child</th><th>Status</th><th>Close reason</th><th>Commit</th><th>Evidence</th></tr>${rows}</table>`;
}

function followUpsTable(followUps: FollowUpRef[]): string {
  const rows = followUps
    .map(
      (f) =>
        `<tr><td><code>${esc(f.id)}</code>${f.title ? `<br>${esc(f.title)}` : ''}</td><td>${esc(f.status ?? 'unreadable')}</td><td><code>${esc(f.fromBead)}</code>${f.criterion !== undefined ? ` #${esc(f.criterion)}` : ''}</td></tr>`,
    )
    .join('');
  return `<table class="followups"><tr><th>Follow-up</th><th>Status</th><th>Deferred from</th></tr>${rows}</table>`;
}

/** One cited point: its text, where to check it, and the image itself when the ref is one the panel can show. */
function pointHtml(pt: CasePoint, p: Paths): string {
  const src = pt.ref !== undefined && IMAGE_REF.test(pt.ref) ? p.imageSrc?.(pt.ref) : undefined;
  // A cited image the evidence source cannot serve, when it can say the file is not there: the media was not kept (bw-vbsy.2).
  const gone = pt.ref !== undefined && IMAGE_REF.test(pt.ref) && !src && p.imageSrc !== undefined && p.exists !== undefined && !p.exists(pt.ref);
  const ref = gone ? ` ${mediaGoneHtml(pt.ref ?? '')}` : pt.ref ? ` <code>${esc(pt.ref)}</code>${p.actions && !src ? pathActions(pt.ref) : ''}` : '';
  const img = src ? `<img class="evidence-img" src="${esc(src)}" alt="${esc(pt.text)}">` : '';
  return `<li>${evidenceText(pt.text, p)}${ref}${img}</li>`;
}

function caseColumn(title: string, result: CaseResult | undefined, n: number, p: Paths): string {
  if (!result) {
    return `<div class="case"><p class="sub">${esc(title)}</p>${empty('Not run.')}</div>`;
  }
  if (!result.ok) {
    return `<div class="case"><p class="sub">${esc(title)}</p><p class="unmet">Failed: ${esc(result.error)}</p></div>`;
  }
  const points = result.cases.find((c) => c.n === n)?.points ?? [];
  const body = points.length > 0 ? `<ul>${points.map((pt) => pointHtml(pt, p)).join('')}</ul>` : empty('Nothing argued.');
  return `<div class="case"><p class="sub">${esc(title)}</p>${body}</div>`;
}

/** Child progress as a bar: closed children of those serving the criterion. */
function progressBar(c: CriterionEntry): string {
  const total = c.children.length;
  const closed = c.children.filter((ch) => ch.status === 'closed').length;
  const pct = total === 0 ? 0 : Math.round((closed / total) * 100);
  return `<p class="muted">Child progress <span class="bar" role="img" aria-label="${esc(`${closed} of ${total} closed`)}"><span style="width:${pct}%"></span></span> ${esc(`${closed} of ${total}`)}</p>`;
}

/** The two cases, the synthesized verdict and its evidence for one criterion (bw-msxj.8). An unclear verdict says so plainly. */
function reasoningHtml(c: CriterionEntry, r: CloseoutReasoning, p: Paths): string {
  const n = c.n ?? 0;
  const v: CriterionVerdict | undefined = r.verdicts.find((x) => (x.n ?? 0) === n);
  let verdict: string;
  if (!v) {
    verdict = `<div class="verdict unclear"><span class="verdict-word">Verdict: unclear</span> <span class="muted">${esc(r.synthError ?? 'The synthesizer gave no verdict for this criterion.')}</span></div>`;
  } else {
    const cls = v.verdict === 'not met' ? 'not-met' : v.verdict;
    const ev = v.evidence.length > 0 ? `<ul>${v.evidence.map((pt) => pointHtml(pt, p)).join('')}</ul>` : '<p class="muted">No evidence cited.</p>';
    verdict = `<div class="verdict ${cls}" data-verdict="${esc(v.verdict)}"><span class="verdict-word">Verdict: ${esc(v.verdict)}</span><p>${esc(v.reasoning)}</p>${ev}</div>`;
  }
  return `${progressBar(c)}<div class="cases">${caseColumn('Case for closing', r.for, n, p)}${caseColumn('Case against closing', r.against, n, p)}</div>${verdict}`;
}

function criterionCard(c: CriterionEntry, p: Paths, reasoning?: CloseoutReasoning): string {
  const head =
    c.status === 'unspecified'
      ? `<div class="ac-head"><span class="ac-text">No acceptance criteria are recorded on this epic: every child is listed here, for the user to judge against its description.</span></div>`
      : `<div class="ac-head"><span class="ac-n">#${esc(c.n)}</span><span class="ac-text">${esc(c.text)}</span>${statusHtml(c)}</div>`;
  const children = c.children.length > 0 ? childrenTable(c.children, p) : empty('No child bead names this criterion.');
  const deferred = c.deferredFollowUps.length > 0 ? `<p class="sub">Deferred at Merge</p>${followUpsTable(c.deferredFollowUps)}` : '';
  return `<div class="ac-card" data-ac="${c.n === null ? 'unspecified' : esc(c.n)}">
${head}
${reasoning ? reasoningHtml(c, reasoning, p) : ''}
${children}${deferred}
</div><!-- /ac-card -->`;
}

/** A page showing only `text`: gathering, or why the bundle could not be gathered. */
export function renderCloseoutMessage(text: string): string {
  return page('Beadweaver Close-out', `<p class="muted">${esc(text)}</p>`);
}

/** The close-out page for `bundle` (bw-msxj.2); `opts` wires its evidence paths (bw-fwnf). */
export function renderCloseoutPanel(bundle: CloseoutBundle, opts: CloseoutRenderOptions = {}): string {
  const { epic } = bundle;
  const p: Paths = { actions: opts.nonce !== undefined, exists: opts.exists, folderExists: opts.folderExists, imageSrc: opts.imageSrc };
  const content = `<header><h1>${esc(epic.id)} ${esc(epic.title)}</h1>
<p><span class="badge">Close-out review</span><span class="badge">${esc(epic.status)}</span><span class="muted">gathered ${esc(bundle.generatedAt)}</span>${opts.nonce ? '<button class="rerun" data-act="rerun">Re-run</button>' : ''}</p>${opts.reasoning ? '' : '<p class="muted">No report yet: the cases and verdicts appear here once the reasoners have run.</p>'}</header>
${section('Acceptance criteria', bundle.criteria.map((c) => criterionCard(c, p, opts.reasoning)).join('\n'))}
${section('Not mapped to a criterion', bundle.unmapped.length > 0 ? childrenTable(bundle.unmapped, p) : empty('Every child names a criterion.'))}
${section('Open follow-ups', bundle.openFollowUps.length > 0 ? followUpsTable(bundle.openFollowUps) : empty('No open follow-ups.'))}
${section(
  '(not built) on the spec pages',
  bundle.notBuilt.length > 0
    ? `<table class="notbuilt"><tr><th>Page</th><th>Line</th></tr>${bundle.notBuilt.map((m) => `<tr><td>${pathCode(m.page, `${m.page}:${m.line}`, p)}</td><td>${esc(m.text)}</td></tr>`).join('')}</table>`
    : empty('No (not built) markers on the spec pages the epic names.'),
)}`;
  return page(`${epic.id} close-out`, content, opts.nonce, opts.cspSource);
}

function page(title: string, content: string, nonce?: string, cspSource?: string): string {
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline';${cspSource ? ` img-src ${cspSource};` : ''}${nonce ? ` script-src 'nonce-${esc(nonce)}';` : ''}">
<title>${esc(title)}</title>
<style>${STYLE}</style></head>
<body>
${content}
${nonce ? `<script nonce="${esc(nonce)}">const vscode = acquireVsCodeApi();${FILE_LINK_SCRIPT}${PATH_ACTIONS_SCRIPT}document.addEventListener('click',(e)=>{const b=e.target.closest&&e.target.closest('[data-act=rerun]');if(b){vscode.postMessage({type:'rerun'});}});</script>` : ''}
</body></html>`;
}
