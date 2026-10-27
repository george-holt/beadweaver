import { esc } from './html';

/**
 * The two actions on an evidence path (bw-fwnf, docs/design/closeout.md "Evidence path actions"): Reveal in File
 * Explorer and Copy full path. The page posts only the repo-relative path it shows; the panel resolves it against
 * its own evidence root and checks it again (`evidencePaths.ts`), so the page is trusted with nothing.
 */
export function pathActions(rel: string): string {
  const p = esc(rel);
  return `<span class="path-acts"><button type="button" class="path-act" data-act="reveal" data-path="${p}">Reveal in File Explorer</button><button type="button" class="path-act" data-act="copy" data-path="${p}">Copy full path</button></span>`;
}

/** Small, link-like buttons so a path with its two actions still reads as one line of evidence. */
export const PATH_ACTIONS_STYLE = `
  .path-acts { display: inline-flex; gap: 4px; margin-left: 6px; vertical-align: baseline; }
  .path-act { font: inherit; font-size: var(--fs-meta, 12px); padding: 0 6px; border: 1px solid var(--vscode-panel-border); border-radius: var(--r-chip, 7px); color: var(--vscode-textLink-foreground); background: transparent; cursor: pointer; }
  .path-act:hover { background: var(--vscode-toolbar-hoverBackground); }
  .path-act:focus { outline: 1px solid var(--vscode-focusBorder); outline-offset: 1px; }
`;

/** A `.path-act` click posts `revealPath` or `copyPath` with the button's path; needs `vscode` in scope. */
export const PATH_ACTIONS_SCRIPT = `
document.addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest('.path-act') : null;
  if (!b) { return; }
  e.preventDefault();
  vscode.postMessage({ type: b.getAttribute('data-act') === 'reveal' ? 'revealPath' : 'copyPath', path: b.getAttribute('data-path') });
});
`;
