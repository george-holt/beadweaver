/**
 * The Checks view (bw-caxn, renamed bw-ubrt; formerly the Background runs pane): a native tree in the Beadweaver sidebar listing the test-slot runs nobody is
 * watching -- shadow and post-merge validations, the merge queue's rerun, verify, interval / cron / condition / manual
 * validations -- while they run, while they wait for a slot, and for a while after they finish. The model
 * (`backgroundRunsModel.ts`) is pure; this reads the slot files and run log on a timer and shows the rows. A run whose
 * failure is new with its bead raises one notification (`RunFailureNotifier`).
 */

import * as vscode from 'vscode';
import { FINISHED_RETENTION_MS, ClassifiedFailure, RunFailureNotifier, RunRow, backgroundRunRows, failureLabel, moreFailedWords, rowDescription, splitFailed, stepDescription } from './backgroundRunsModel';
import { MAIN_LABEL, MainCondition, RedMainBead, mainCondition, mainDescription, redTestDescription } from './mainCondition';
import type { RunStep } from '../dispatch/runSteps';
import { readFinishedRuns, readSlotEntries, slotDirectory, slotPriority } from '../dispatch/backgroundRuns';
import { listRuns, type RunRecord } from '../dispatch/runRecord';
import { readAgentLogs } from '../dispatch/liveAgentRuns';
import type { CiReading } from '../dispatch/githubCi';
import { githubCiRows, isCiStep } from './githubCiModel';
import { parseStack } from '../dispatch/failureDetail';
import { SHOW_FAILED_TEST_COMMAND, type FailedTestArg } from './failedTestResults';

export const BACKGROUND_RUNS_VIEW_ID = 'beadweaver.backgroundRuns';
export const OPEN_RUN_LOG_COMMAND = 'beadweaver.openRunLog';
/** A Checks row's verb: opens its bead's panel at the Runs list (bw-vezu). */
export const SHOW_BEAD_RUNS_COMMAND = 'beadweaver.showBeadRuns';

export const REFRESH_CI_COMMAND = 'beadweaver.refreshCi';
export const OPEN_CI_RUN_COMMAND = 'beadweaver.openCiRun';
export const OPEN_CI_JOB_LOG_COMMAND = 'beadweaver.openCiJobLog';

/** The one row that says GitHub CI cannot be read (gh missing or signed out): a row, never an error message. */
type CiNotice = { notice: string };
type StepChild = { row: RunRow; step: RunStep; test: ClassifiedFailure } | { row: RunRow; step: RunStep; more: number } | { row: RunRow; step: RunStep; noResults: string };
/** The Checks view's nodes: `main`'s row (and each failing test under it), the Failed group, the run rows and the CI notice. */
type Node =
  | RunRow
  | { row: RunRow; failure: ClassifiedFailure }
  | { row: RunRow; waitingOn: string }
  | { row: RunRow; step: RunStep }
  | StepChild
  | CiNotice
  | { main: MainCondition }
  | { main: MainCondition; test: RedMainBead }
  | { group: 'failed'; rows: RunRow[] };

export interface BackgroundRunsSources {
  /** The project's name in the slot files (the main checkout's directory name). */
  project(): string | undefined;
  /** The shared run log. */
  logFile(): string | undefined;
  /** The directory of the run records and logs (`runsDir`, bw-tbws); absent where there is no repo. */
  runsDir?(): Promise<string | undefined>;
  /** Test titles named by open red-main beads. */
  redMainTests(): Promise<ReadonlySet<string>>;
  /** The commit main is at (the merge queue's last landed tip): what `main`'s row compares the last check with. */
  mainHead?(): Promise<string | undefined>;
  /** The open Red main beads, with their culprits. */
  redMainBeads?(): Promise<readonly RedMainBead[]>;
  /** Beads that are merged or closed: a failed run of one leaves the Failed group. */
  settledBeads?(): Promise<ReadonlySet<string>>;
  /** Shows a notification; the tree raises at most one per finished run. */
  notify(message: string): void;
  now?(): number;
  /** GitHub CI (bw-uwjy): what the watcher last read, and the branch that is main. Absent where there is no GitHub CI to show. */
  ci?: {
    snapshot(): CiReading | undefined;
    mainBranch(): string | Promise<string>;
    /** bw-pwhm: why main's CI is not being watched (gh missing or signed out), or undefined while it is. Shown as the notice. */
    mainWatch?(): string | undefined;
  };
}

export class BackgroundRunsProvider implements vscode.TreeDataProvider<Node>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<Node | undefined>();
  readonly onDidChangeTreeData = this.changed.event;
  private rows: RunRow[] = [];
  private notice: CiNotice | undefined;
  private failed: RunRow[] = [];
  private rest: RunRow[] = [];
  private condition: MainCondition = { state: 'unchecked' };
  private readonly mainChanged = new vscode.EventEmitter<MainCondition>();
  /** Fires when what `main`'s row says changes (the status bar follows it). */
  readonly onDidChangeMain = this.mainChanged.event;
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

  /** `main`'s condition as of the last refresh. */
  mainConditionNow(): MainCondition {
    return this.condition;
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
    const records: RunRecord[] = runsFolder ? await listRuns(runsFolder) : [];
    const reading = this.sources.ci?.snapshot();
    const mainBranch = (await this.sources.ci?.mainBranch()) ?? 'main';
    const ci = githubCiRows(reading, mainBranch, now);
    const unwatched = this.sources.ci?.mainWatch?.();
    const notice = unwatched ?? ci.notice;
    this.notice = notice ? { notice } : undefined;
    const finished = logFile ? readFinishedRuns(logFile, now, FINISHED_RETENTION_MS) : [];
    // What the agent's session saw of a failed test (bw-dnek): read only the logs of beads that have a failure listed.
    const sessionLogs = await readAgentLogs(records, new Set(finished.filter((f) => f.failed > 0).flatMap((f) => f.beads)));
    this.rows = backgroundRunRows({
      now,
      ciRows: ci.rows,
      slots,
      records,
      readSessionLog: (p) => sessionLogs.get(p),
      finished,
      redMainTests: await this.sources.redMainTests().catch(() => new Set<string>()),
      priority: slotPriority(project),
    });
    for (const message of this.notifier.next(this.rows)) {
      this.sources.notify(message);
    }
    const split = splitFailed(this.rows, await this.sources.settledBeads?.().catch(() => undefined));
    this.failed = split.failed;
    this.rest = split.rest;
    const before = mainDescription(this.condition);
    this.condition = mainCondition({
      now,
      head: await this.sources.mainHead?.().catch(() => undefined),
      records,
      redMain: [...((await this.sources.redMainBeads?.().catch(() => undefined)) ?? [])],
      ...(reading?.ok ? { ci: { runs: reading.runs, branch: mainBranch } } : {}),
    });
    if (mainDescription(this.condition) !== before) {
      this.mainChanged.fire(this.condition);
    }
    // Elapsed times move every poll; the tree is redrawn only while something is live, or when the rows themselves changed.
    const digest =
      `${mainDescription(this.condition)}#` + this.rows.map((r) => `${r.id}:${r.state}:${this.failed.includes(r) ? 'f' : ''}:${r.steps?.map((s) => s.state).join(',') ?? ''}`).join('|') + (this.notice?.notice ?? '');
    if (digest !== this.digest || this.rows.some((r) => r.state === 'running' || r.state === 'waiting')) {
      this.digest = digest;
      this.changed.fire(undefined);
    }
  }

  getChildren(node?: Node): Node[] {
    if (!node) {
      return [{ main: this.condition }, ...(this.failed.length > 0 ? [{ group: 'failed' as const, rows: this.failed }] : []), ...this.rest, ...(this.notice ? [this.notice] : [])];
    }
    if ('group' in node) {
      return node.rows;
    }
    if ('main' in node) {
      return !('test' in node) && node.main.state === 'red' ? node.main.tests.map((test) => ({ main: node.main, test })) : [];
    }
    if ('state' in node) {
      return [
        ...(node.waitingOn ? [{ row: node, waitingOn: node.waitingOn }] : []),
        ...(node.steps ?? []).map((step) => ({ row: node, step })),
        // Failed tests hang under the step that ran them (bw-nabw); the run's own list stays for a run with no step to hold them.
        ...(Object.keys(node.stepTests ?? {}).some((n) => (node.stepTests?.[Number(n)]?.failures.length ?? 0) > 0)
          ? []
          : (node.failures ?? []).map((failure) => ({ row: node, failure }))),
      ];
    }
    if ('step' in node && !('test' in node) && !('more' in node) && !('noResults' in node)) {
      const t = node.row.stepTests?.[node.step.n];
      return t
        ? [
            ...t.failures.map((test): StepChild => ({ row: node.row, step: node.step, test })),
            ...(t.more > 0 ? [{ row: node.row, step: node.step, more: t.more }] : []),
            ...(t.noResults ? [{ row: node.row, step: node.step, noResults: t.noResults }] : []),
          ]
        : [];
    }
    return [];
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if ('group' in node) {
      const item = new vscode.TreeItem(`Failed (${node.rows.length})`, vscode.TreeItemCollapsibleState.Expanded);
      item.id = 'group.failed';
      item.description = 'still wrong';
      item.iconPath = new vscode.ThemeIcon('error');
      return item;
    }
    if ('main' in node) {
      if ('test' in node) {
        const item = new vscode.TreeItem(node.test.test);
        item.id = `main/test/${node.test.test}`;
        item.description = redTestDescription(node.test);
        item.iconPath = new vscode.ThemeIcon('warning');
        item.contextValue = 'mainRedTest';
        return item;
      }
      const c = node.main;
      const item = new vscode.TreeItem(MAIN_LABEL, c.state === 'red' && c.tests.length > 0 ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
      item.id = 'main';
      item.description = mainDescription(c);
      item.iconPath = new vscode.ThemeIcon(c.state === 'green' ? 'pass' : c.state === 'red' ? 'error' : c.state === 'checking' ? 'sync~spin' : 'question');
      item.contextValue = `mainCondition.${c.state}`;
      return item;
    }
    if (!('state' in node)) {
      if ('notice' in node) {
        const item = new vscode.TreeItem(node.notice);
        item.id = 'ci/notice';
        item.iconPath = new vscode.ThemeIcon('info');
        item.contextValue = 'backgroundRunNotice.ci';
        return item;
      }
      if ('test' in node || 'more' in node || 'noResults' in node) {
        const id = `${node.row.id}/step/${node.step.n}`;
        if ('test' in node) {
          const item = new vscode.TreeItem(failureLabel(node.test));
          item.id = `${id}/fail/${node.test.test}`;
          item.iconPath = new vscode.ThemeIcon(node.test.status === 'new' ? 'warning' : 'circle-slash');
          if (node.test.message) {
            item.tooltip = node.test.message;
          }
          // Click opens the failure in Test Results (bw-hxaa); Go to Test is offered when the record kept a stack, Copy Failure always.
          const arg: FailedTestArg = { failure: node.test, runId: node.row.id, runName: `${node.row.bead ? `${node.row.kind} · ${node.row.bead}` : node.row.kind}`, command: node.step.command };
          item.command = { command: SHOW_FAILED_TEST_COMMAND, title: 'Show in Test Results', arguments: [arg] };
          item.contextValue = `backgroundFailure${parseStack(node.test.stack).length > 0 ? '.source' : ''}`;
          return item;
        }
        const item = new vscode.TreeItem('more' in node ? moreFailedWords(node.more) : node.noResults);
        item.id = `${id}/${'more' in node ? 'more' : 'no-results'}`;
        item.iconPath = new vscode.ThemeIcon('more' in node ? 'ellipsis' : 'info');
        return item;
      }
      if ('step' in node) {
        const { step, row } = node;
        const item = new vscode.TreeItem(
          `${step.n}. ${step.command}`,
          row.stepTests?.[step.n] ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
        );
        item.id = `${row.id}/step/${step.n}`;
        item.description = stepDescription(step);
        item.iconPath = new vscode.ThemeIcon(
          step.state === 'running' ? 'sync~spin' : step.state === 'waiting' ? 'clock' : step.state === 'done' ? 'check' : step.state === 'failed' ? 'error' : 'circle-slash',
        );
        // A step opens the run's log at the step's first line (bw-gtzc); one that has not started opens the top.
        if (row.logPath) {
          item.command = { command: OPEN_RUN_LOG_COMMAND, title: 'Open Log at Step', arguments: [{ logPath: row.logPath, line: step.logLine }] };
        }
        // A GitHub CI job (bw-uwjy): a failed one opens its failed log, fetched when asked; any other opens its page.
        if (row.ci && isCiStep(step)) {
          item.command = { command: step.state === 'failed' ? OPEN_CI_JOB_LOG_COMMAND : OPEN_CI_RUN_COMMAND, title: step.state === 'failed' ? 'Open Log' : 'Open on GitHub', arguments: [{ runId: row.ci.runId, name: row.what, url: step.url ?? row.ci.url, job: { id: step.jobId, name: step.command } }] };
        }
        item.contextValue = `backgroundRunStep.${step.state}${row.ci ? '.ci' : ''}`;
        return item;
      }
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
    const state = expandable ? vscode.TreeItemCollapsibleState.Expanded : (node.steps?.length ?? 0) > 0 ? vscode.TreeItemCollapsibleState.Collapsed : vscode.TreeItemCollapsibleState.None;
    const item = new vscode.TreeItem(node.bead ? `${node.kind} · ${node.bead}` : node.kind, state);
    item.id = node.id;
    item.description = rowDescription(node);
    item.iconPath = new vscode.ThemeIcon(
      node.state === 'running' ? 'sync~spin' : node.state === 'waiting' ? 'clock' : node.state === 'passed' ? 'check' : node.state === 'stopped' ? 'debug-stop' : node.state === 'no-runner' ? 'debug-disconnect' : 'error',
    );
    // A row with a log opens it on click and offers Open Log in its menu (bw-ubrt).
    // `.bead` (the run names a bead: Show All Runs for This Bead, bw-vezu) precedes `.log`, which the Open Log entry's pattern ends on.
    item.contextValue = `backgroundRun.${node.state}${node.bead ? '.bead' : ''}${node.logPath ? '.log' : ''}${node.ci ? '.ci' : ''}`;
    if (node.logPath) {
      item.command = { command: OPEN_RUN_LOG_COMMAND, title: 'Open Log', arguments: [node] };
    } else if (node.ci) {
      item.command = { command: OPEN_CI_RUN_COMMAND, title: 'Open on GitHub', arguments: [{ runId: node.ci.runId, name: node.what, url: node.ci.url }] };
    }
    return item;
  }

  dispose(): void {
    if (this.timer) {
      clearInterval(this.timer);
    }
    this.changed.dispose();
    this.mainChanged.dispose();
  }
}
