/**
 * One colour per state (bw-hfze.7), in the model layer so the presentation tables here and the views both read it: the single table every surface reads for the colour of a bead state, a
 * relationship, an outcome, an engine alert or an error. The same table is printed as "State colours" in
 * docs/design/conventions.md; `stateColours.test.ts` fails when the two disagree, and
 * `scripts/check-state-colours.js` fails when a file in `webview/` or `src/views/` uses a state-family VS Code
 * theme token that is not listed here.
 *
 * Rules: a token appears on exactly one row (no colour means two things); every row also has a non-colour cue (a
 * codicon) so colour-blind and high-contrast users read the same state; tokens are VS Code theme colours, so
 * light, dark and high-contrast themes (bw-qzpx) each supply their own value.
 */

export type StateColourKind = 'state' | 'relationship' | 'outcome' | 'engine' | 'error';

export interface StateColour {
  /** Stable key, also the CSS custom property suffix: `--st-<key>`. */
  key: string;
  kind: StateColourKind;
  /** The row's on-screen name; for a state, the tier-1 word from the Vocabulary table. */
  word: string;
  /** The VS Code theme colour id, as `new vscode.ThemeColor(token)` takes it. */
  token: string;
  /** The non-colour cue: a codicon name. */
  icon: string;
  /** Where the colour appears. */
  surfaces: string;
}

export const STATE_COLOURS: readonly StateColour[] = [
  { key: 'needs-user', kind: 'state', word: 'Needs the user', token: 'charts.orange', icon: 'bell', surfaces: 'Sidebar rows and group, Dispatch strip, Now/Graph/Board cards, state bar, status bar count, decision and close-out headers' },
  { key: 'working', kind: 'state', word: 'Working', token: 'charts.blue', icon: 'pulse', surfaces: 'Sidebar rows, strip, Now/Graph cards, state bar, session slots' },
  { key: 'queued', kind: 'state', word: 'Queued', token: 'charts.purple', icon: 'clock', surfaces: 'Sidebar rows, strip, state bar, Now/Graph cards' },
  { key: 'ready', kind: 'state', word: 'Ready', token: 'charts.green', icon: 'circle-large-outline', surfaces: 'Sidebar rows, strip, state bar, cards, planner' },
  { key: 'waiting', kind: 'state', word: 'Waiting on other beads', token: 'descriptionForeground', icon: 'circle-slash', surfaces: 'Sidebar rows, state bar, cards, Graph and Lanes' },
  { key: 'needs-setup', kind: 'state', word: 'Needs acceptance criteria / Needs + a gate label', token: 'charts.yellow', icon: 'checklist', surfaces: 'Sidebar rows, state bar, cards, Gates and planner' },
  { key: 'human-only', kind: 'state', word: 'Human only', token: 'list.deemphasizedForeground', icon: 'account', surfaces: 'Sidebar rows, state bar, cards (the user’s, in progress outside the dispatcher)' },
  { key: 'later', kind: 'state', word: 'Later', token: 'disabledForeground', icon: 'calendar', surfaces: 'Sidebar rows, Beads list, Board' },
  { key: 'done', kind: 'state', word: 'Done', token: 'foreground', icon: 'check', surfaces: 'Sidebar rows, cards, Graph, ledger, close-out' },
  { key: 'wont-do', kind: 'state', word: 'Won’t do', token: 'charts.lines', icon: 'close', surfaces: 'Beads list, Graph (a bead set aside)' },
  { key: 'unblocks', kind: 'relationship', word: 'Unblocks', token: 'textLink.foreground', icon: 'arrow-right', surfaces: 'Graph and Dependencies highlight, minimap, planner' },
  { key: 'critical', kind: 'relationship', word: 'Critical path', token: 'charts.red', icon: 'flame', surfaces: 'Graph card outline, Dependencies edges, minimap' },
  { key: 'met', kind: 'outcome', word: 'Met / passed', token: 'testing.iconPassed', icon: 'pass', surfaces: 'Decision and close-out criteria, bead panel, file add' },
  { key: 'unmet', kind: 'outcome', word: 'Not met / failed', token: 'testing.iconFailed', icon: 'error', surfaces: 'Decision and close-out criteria, bead panel, file delete, conflicts' },
  { key: 'engine', kind: 'engine', word: 'Engine alert', token: 'editorWarning.foreground', icon: 'warning', surfaces: 'Status bar background (capacity, tool version, main behind, push pending), capacity meters, planner full' },
  { key: 'error', kind: 'error', word: 'Error', token: 'errorForeground', icon: 'error', surfaces: 'Form errors, Delete and Close buttons, a refused sling' },
];

const BY_KEY = new Map(STATE_COLOURS.map((c) => [c.key, c]));

export type StateColourKey = 'needs-user' | 'working' | 'queued' | 'ready' | 'waiting' | 'needs-setup' | 'human-only' | 'later' | 'done' | 'wont-do' | 'unblocks' | 'critical' | 'met' | 'unmet' | 'engine' | 'error';

/** The theme colour id for a key (`new vscode.ThemeColor(stateToken('needs-user'))`). */
export function stateToken(key: StateColourKey): string {
  const row = BY_KEY.get(key);
  if (!row) {
    throw new Error(`no state colour ${key}`);
  }
  return row.token;
}

/** The CSS custom property name each page's stylesheet defines for a row: `--st-needs-user`. */
export function stateCssVar(key: string): string {
  return `--st-${key}`;
}

/** The webview CSS value for a theme colour id: `charts.orange` is `var(--vscode-charts-orange)`. */
export function tokenCss(token: string): string {
  return `var(--vscode-${token.replace(/\./g, '-')})`;
}

/**
 * The `:root` block a page's stylesheet carries, generated from the table so no page can pick its own hue. Pasted
 * verbatim at the top of dispatch.css and strip.css (and checked by `stateColours.test.ts`).
 */
export function stateCssBlock(): string {
  return STATE_COLOURS.map((c) => `  ${stateCssVar(c.key)}: ${tokenCss(c.token)};`).join('\n');
}
