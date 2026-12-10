export interface ViewEntry {
  label: string;
  command: string;
  /** A codicon name. */
  icon: string;
}

/**
 * One icon button per Beadweaver panel, the top row of the Dispatch sidebar view (webview/dispatch/strip.tsx); the full
 * name is the hover text and the accessible name. A test (viewsTree.test.ts) fails when a contributed `beadweaver.open*`
 * command is missing from here or from the overflow menus, so a new view cannot ship without an entry point.
 * Pure (no `vscode` import) so the webview bundle can import it.
 */
export const VIEW_ENTRIES: readonly ViewEntry[] = [
  { label: 'Dispatch', command: 'beadweaver.openDispatch', icon: 'layout' },
  { label: 'Slot Planner', command: 'beadweaver.openPlanner', icon: 'layers' },
  { label: 'Planning', command: 'beadweaver.openPlanning', icon: 'graph-line' },
  { label: 'Issues List', command: 'beadweaver.openIssuesList', icon: 'list-flat' },
  // Not a panel: it asks which check, then opens that run's log in a tab (bw-tcqa).
  { label: 'Check Log', command: 'beadweaver.openRunLog', icon: 'output' },
];
