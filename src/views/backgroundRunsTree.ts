/**
 * The Checks view (bw-caxn, renamed bw-ubrt; formerly the Background runs pane): a native tree in the Beadweaver sidebar listing the test-slot runs nobody is
 * watching -- shadow and post-merge validations, the merge queue's rerun, verify, interval / cron / condition / manual
 * validations -- while they run, while they wait for a slot, and for a while after they finish. The model
 * (`backgroundRunsModel.ts`) is pure; this reads the slot files and run log on a timer and shows the rows. A run whose
 * failure is new with its bead raises one notification (`RunFailureNotifier`).
 */

import * as vscode from 'vscode';
import { FINISHED_RETENTION_MS, ClassifiedFailure, RunFailureNotifier, RunRow, backgroundRunRows, failureLabel, rowDescription } from './backgroundRunsModel';
import { readFinishedRuns, readSlotEntries, slotDirectory, slotPriority } from '../dispatch/backgroundRuns';
import { listRuns } from '../dispatch/runRecord';

export const BACKGROUND_RUNS_VIEW_ID = 'beadweaver.backgroundRuns';
export const OPEN_RUN_LOG_COMMAND = 'beadweaver.openRunLog';

type Node = RunRow | { row: RunRow; failure: ClassifiedFailure } | { row: RunRow; waitingOn: string };

export interface BackgroundRunsSources {
  /** The project's name in the slot files (the main checkout's directory name). */
  project(): string | undefined;
  /** The shared run log. */
  logFile(): string | undefined;
  /** The directory of the run records and logs (`runsDir`, bw-tbws); absent where there is no repo. */
  runsDir?(): Promise<string | undefined>;
  /** Test titles named by open red-main beads. */
  redMainTests(): Promise<ReadonlySet<string>>;
  /** Shows a notification; the tree raises at most one per finished run. */
  notify(message: string): void;
  now?(): number;
}

export class BackgroundRunsProvider implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private rows: RunRow[] = [];
  private digest = '';
  private readonly notifier = new RunFailureNotifier();
  private timer: NodeJS.Timeout | undefined;

  constructor(private readonly sources: BackgroundRunsSources, private readonly pollMs = 3000) {
    void this.refresh();
    this.timer = setInterval(() => void this.refresh(), pollMs);
  }

  /** The rows as of the last refresh (a test seam). */
  current(): readonly RunRow[] {
    return this.rows;
  }

  async refresh(): Promise<void> {
    const project = this.sources.project();
    const logFile = this.sources.logFile();
    if (!project) {
      return;
    }
    const now = this.sources.now?.() ?? Date.now();
    const slots = await readSlotEntries(slotDirectory(), project);
    const runsFolder = await this.sources.runsDir?.().catch(() => undefined);
    this.rows = backgroundRunRows({
      now,
      slots,
      records: runsFolder ? await listRuns(runsFolder) : [],
      finished: logFile ? readFinishedRuns(logFile, now, FINISHED_RETENTION_MS) : [],
      redMainTests: await this.sources.redMainTests().catch(() => new Set<string>()),
      priority: slotPriority(project),
    });
    for (const message of this.notifier.next(this.rows)) {
      this.sources.notify(message);
    }
    // Elapsed times move every poll; the tree is redrawn only while something is live, or when the rows themselves changed.
    const digest = this.rows.map((r) => `${r.id}:${r.state}`).join('|');
    if (digest !== this.digest || this.rows.some((r) => r.state === 'running' || r.state === 'waiting')) {
      this.digest = digest;
      this.changed.fire(undefined);
    }
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      return this.rows;
    }
    if ('state' in node) {
      return [
        ...(node.waitingOn ? [{ row: node, waitingOn: node.waitingOn }] : []),
        ...(node.failures ?? []).map((failure) => ({ row: node, failure })),
      ];
    }
    return [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (!('state' in node)) {
      if ('failure' in node) {
        const item = new vscode.TreeItem(failureLabel(node.failure));
        item.iconPath = new vscode.ThemeIcon(node.failure.status === 'new' ? 'warning' : 'circle-slash');
        item.id = `${node.row.id}/fail/${node.failure.test}`;
        return item;
      }
      const item = new vscode.TreeItem(node.waitingOn);
      item.iconPath = new vscode.ThemeIcon('clock');
      item.id = `${node.row.id}/waiting`;
      return item;
    }
    const expandable = node.state === 'waiting' || (node.failures?.length ?? 0) > 0;
    const item = new vscode.TreeItem(node.bead ? `${node.kind} · ${node.bead}` : node.kind, expandable ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
    item.id = node.id;
    item.description = rowDescription(node);
    item.iconPath = new vscode.ThemeIcon(
      node.state === 'running' ? 'sync~spin' : node.state === 'waiting' ? 'clock' : node.state === 'passed' ? 'check' : node.state === 'stopped' ? 'debug-stop' : 'error',
    );
    // A row with a log opens it on click and offers Open Log in its menu (bw-ubrt).
    item.contextValue = `backgroundRun.${node.state}${node.logPath ? '.log' : ''}`;
    if (node.logPath) {
      item.command = { command: OPEN_RUN_LOG_COMMAND, title: 'Open Log', arguments: [node] };
    }
    return item;
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.changed.dispose();
  }
}
