import { estimateBasisText } from '../dispatch/estimate';
import { formatDuration } from './dispatchGraphModel';
import { esc, ZOOM_SOURCE } from './html';
import { SlingPreview } from './slingPreview';

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground); padding: 0 16px 16px; max-width: 900px; }
  h1 { font-size: 1.3em; margin: 14px 0 4px; }
  h2 { font-size: 1.05em; margin: 16px 0 4px; }
  p.value { color: var(--vscode-descriptionForeground); }
  ul { list-style: none; padding: 0; margin: 4px 0; }
  li { padding: 4px 0; }
  code { font-family: var(--vscode-editor-font-family); }
  .tier { display: inline-block; min-width: 4.5em; color: var(--vscode-descriptionForeground); }
  .review { color: var(--vscode-editorWarning-foreground); font-weight: 600; }
  .muted { color: var(--vscode-descriptionForeground); }
  table { border-collapse: collapse; margin: 4px 0; }
  th { text-align: left; padding: 2px 10px 2px 0; color: var(--vscode-descriptionForeground); font-weight: normal; }
  td { padding: 2px 0; }
  .actions { margin-top: 16px; }
  button { margin-right: 8px; padding: 4px 12px; color: var(--vscode-button-foreground); background: var(--vscode-button-background); border: 0; cursor: pointer; }
  button.secondary { color: var(--vscode-button-secondaryForeground); background: var(--vscode-button-secondaryBackground); }
`;

/** Webview glue: posts `confirm`/`cancel`; the extension re-checks nothing else, since the page shows exactly what was built from a fresh read. */
const SCRIPT = `
  const vscode = acquireVsCodeApi();
  ${ZOOM_SOURCE}
  document.getElementById('confirm')?.addEventListener('click', () => vscode.postMessage({ type: 'confirm' }));
  document.getElementById('cancel')?.addEventListener('click', () => vscode.postMessage({ type: 'cancel' }));
`;

function medianRow(label: string, value: string | undefined): string {
  return value === undefined ? '' : `<tr><th>${esc(label)}</th><td>${esc(value)}</td></tr>`;
}

/**
 * The Sling preview page: the epic's customer value, its children in start order by tier with each
 * one's [review] count and open blockers, the concurrency cap, and the estimate with its stated
 * basis. Given a nonce it carries one nonce-tagged script and the Confirm/Cancel buttons; without
 * one it is static and script-free (the "not a known epic" fallback never calls this). All bead data
 * is escaped.
 */
export function renderSlingPreview(preview: SlingPreview, nonce?: string): string {
  const csp = nonce ? `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${esc(nonce)}';` : `default-src 'none'; style-src 'unsafe-inline';`;
  const e = preview.estimate;
  const estimateRows = [
    medianRow('Wall-clock', e.medianWallClockMs !== undefined ? formatDuration(e.medianWallClockMs) : undefined),
    medianRow('Retries', e.medianRetries !== undefined ? String(e.medianRetries) : undefined),
    medianRow('Tokens', e.medianTokens !== undefined ? Math.round(e.medianTokens).toLocaleString() : undefined),
    medianRow('Cost', e.medianDollars !== undefined ? `$${e.medianDollars.toFixed(2)}` : undefined),
  ].join('');
  const children = preview.children
    .map((c) => {
      const review = c.reviewCriteria > 0 ? ` <span class="review">[review] &times;${c.reviewCriteria}</span>` : '';
      const blocked = c.blockedBy.length > 0 ? ` <span class="muted">waits for ${c.blockedBy.map(esc).join(', ')}</span>` : '';
      return `<li data-id="${esc(c.id)}" data-tier="${c.tier}"><span class="tier">Tier ${c.tier}</span><code>${esc(c.id)}</code> ${esc(c.title)}${review}${blocked}</li>`;
    })
    .join('');
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<title>Start preview: ${esc(preview.epicId)}</title>
<style>${STYLE}</style></head>
<body>
<h1>Start preview: ${esc(preview.epicTitle)} <span class="muted">(${esc(preview.epicId)})</span></h1>
${preview.customerValue ? `<p class="value">${esc(preview.customerValue)}</p>` : ''}
<h2>Children (${preview.children.length}), start order</h2>
${preview.children.length ? `<ul>${children}</ul>` : '<p class="muted">No open child to start.</p>'}
<p data-review-count="${preview.reviewCount}">${preview.reviewCount > 0 ? `${preview.reviewCount} [review] criteri${preview.reviewCount === 1 ? 'on' : 'a'} will wait for the user at Merge.` : 'No [review] criteria.'}</p>
<p data-cap="${preview.cap}">Concurrency cap: ${preview.cap} session${preview.cap === 1 ? '' : 's'} at once; children past the cap, or waiting on an earlier tier, queue behind it.</p>
<h2>Estimate <span class="muted">(${esc(estimateBasisText(e))})</span></h2>
${estimateRows ? `<table>${estimateRows}</table>` : '<p class="muted">No numbers yet.</p>'}
${nonce ? `<div class="actions"><button id="confirm">Confirm</button><button id="cancel" class="secondary">Cancel</button></div>` : ''}
${nonce ? `<script nonce="${esc(nonce)}">${SCRIPT}</script>` : ''}
</body></html>`;
}
