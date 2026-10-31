/** The label and tooltip of the button (bw-hnwp). */
export const MORE_ACTIONS_LABEL = 'More Actions…';

/**
 * Open VS Code's native `webview/context` menu from a click on the button (bw-hnwp). There is no API to open it
 * programmatically; the webview host listens for `contextmenu` on the page, walks up from the event target to the
 * nearest `data-vscode-context` and posts `did-context-menu` with the event's clientX/clientY -- and does not check
 * `isTrusted` (resources/app/out/vs/workbench/contrib/webview/browser/pre/index.html, checked in VS Code 1.144.0).
 * So a synthetic, bubbling `contextmenu` at the button opens the same menu, positioned at the button, with no
 * message from the page (bw-jxcp's "native, no messages").
 */
export function openNativeMenu(button: HTMLElement): void {
  const r = button.getBoundingClientRect();
  button.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.left + r.width / 2), clientY: Math.round(r.bottom), button: 2 }));
}

/**
 * The visible "⋯" overflow button on a bead card. A sibling of the card's own button, never inside it (no nested
 * interactive elements). It carries the card's `data-vscode-context` itself, so the menu is the card's, whatever the
 * markup around it. Shown on hover, focus-within and selection by the surface's CSS (`.more-actions`, `.shown`).
 */
export function MoreActions(props: { context: { 'data-vscode-context': string }; shown?: boolean; tabIndex?: number; class?: string; style?: Record<string, string> }) {
  const onClick = (e: MouseEvent) => {
    // The card's own click (open / select) and the canvas's close-Peek click must not also fire.
    e.stopPropagation();
    openNativeMenu(e.currentTarget as HTMLElement);
  };
  return (
    <button
      type="button"
      class={`more-actions${props.shown ? ' shown' : ''}${props.class ? ` ${props.class}` : ''}`}
      title={MORE_ACTIONS_LABEL}
      aria-label={MORE_ACTIONS_LABEL}
      aria-haspopup="menu"
      tabIndex={props.tabIndex}
      style={props.style}
      {...props.context}
      onClick={onClick}
    >
      <span class="codicon codicon-ellipsis" aria-hidden="true" />
    </button>
  );
}
