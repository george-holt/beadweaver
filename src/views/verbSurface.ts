/**
 * Which surface sent a verb (bw-ysaa AC3). A command carries no sender, so the log line gets the best evidence the
 * extension host has: a verb run by the Dispatch webview's own `execute` is tagged at that call; anything else is a tree
 * menu, an inline action or the palette, and the line then says which tree views were visible and what each had selected.
 */
export const WEBVIEW_SURFACE_WINDOW_MS = 1000;

export interface SurfaceTree {
  id: string;
  visible(): boolean;
  selected(): string | undefined;
}

export class VerbSurface {
  private webview: { panel: string; at: number } | undefined;

  constructor(
    private readonly trees: readonly SurfaceTree[],
    private readonly now: () => number = Date.now,
  ) {}

  /** A webview panel is about to run a command through `execute`. */
  markWebview(panel: string): void {
    this.webview = { panel, at: this.now() };
  }

  describe(): string {
    if (this.webview && this.now() - this.webview.at <= WEBVIEW_SURFACE_WINDOW_MS) {
      return `webview:${this.webview.panel}`;
    }
    const views = this.trees.map((t) => `${t.id}${t.visible() ? '(visible' : '(hidden'}${t.selected() ? `,sel=${t.selected()}` : ''})`);
    return `tree-or-palette views=[${views.join(',')}]`;
  }
}
