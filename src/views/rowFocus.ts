/**
 * The Active Beads row the user last focused (bw-xcza). A tree verb run from a row's context menu gets the row as its
 * arg; when VS Code could not resolve the menu's handle back to a row the arg is `undefined` and the verb would fall
 * through to a bead picker. A right-click selects the row first, so the last selection, if recent, is the row the
 * user meant. The window keeps a Command Palette call minutes later from acting on a row nobody is pointing at.
 */
export const ROW_FOCUS_WINDOW_MS = 15_000;

export class RowFocus {
  private id: string | undefined;
  private at = 0;

  constructor(
    private readonly windowMs: number = ROW_FOCUS_WINDOW_MS,
    private readonly now: () => number = Date.now,
    /**
     * The row a visible tree currently has selected, with no time limit (bw-ysaa). An inline action, or a right-click
     * on an already selected row, fires no selection change, so `note` never hears of it; the selection itself is still
     * the row the human is pointing at. Accepted trade-off (human, bw-ysaa): a Command Palette call whose arg is
     * undefined acts on that selected row instead of showing the picker.
     */
    private readonly selected: () => string | undefined = () => undefined,
  ) {}

  /** `recent()`, else the row selected in a visible tree: what an undefined-arg tree verb should act on. */
  focused(): string | undefined {
    return this.recent() ?? this.selected();
  }

  /** Records that the user focused (selected) `id`'s row now; `undefined` (a group header, an emptied selection) forgets it. */
  note(id: string | undefined): void {
    this.id = id;
    this.at = this.now();
  }

  /** The bead id focused within the window, else undefined. */
  recent(): string | undefined {
    return this.id !== undefined && this.now() - this.at <= this.windowMs ? this.id : undefined;
  }
}
