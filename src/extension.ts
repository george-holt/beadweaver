import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as vscode from 'vscode';
import { BdBackend, BdRunner, execBd } from './backend/bdBackend';
import { killAllBd } from './backend/bdProcess';
import { appendLocalEvent } from './backend/localEvents';
import { pruneDemoMedia, prunedEventText } from './dispatch/demoMedia';
import { BdServeSupervisor, cliActor, serveRunner } from './backend/bdServe';
import { configureTrace, traceAsync } from './metrics/trace';
import { setSpanValidation } from './metrics/tracing';
import { gatherEvidenceFromMain, RawBead, sourceFromBeads } from './closeout/evidence';
import { gitMainFiles, MainFiles } from './dispatch/mainFiles';
import { resolveBeadsRoot } from './backend/repositoryPath';
import { findCollisions, readStorageProfile, StorageIdentity } from './backend/storageCollision';
import { enableExport, notingWrites, readExportConfig, SnapshotFileReader } from './backend/snapshotFile';
import { checkStore, ensureReady, mainCheckoutOf, profileFor, setDoltPassword, withEnv, workspaceEnv } from './backend/storageProfile';
import { findPluginCommandProblems, nodeCommandFs } from './dispatch/commandShadow';
import { DISPATCH_COMMAND, DISPATCH_STEALTH_COMMAND, isDispatchLabel } from './dispatch/conventions';
import { ConfigFinding, detectConfigConflicts, signInFinding } from './dispatch/configConflicts';
import { EventLog, StoredEvent } from './dispatch/events';
import { BranchFilesCache, footprintOf } from './dispatch/footprintSource';
import { hotspots } from './dispatch/hotspots';
import { ActionLatency, jsonlSink, LatencySink } from './metrics/actionLatency';
import { buildIdentity, recordActivation } from './metrics/deployLog';
import { createEventLoopRecorder, EventLoopRecorder } from './metrics/eventLoop';
import { createFreezeProfiler, FreezeProfiler } from './metrics/freezeProfiler';
import { startHostCollector } from './metrics/hostCollector';
import { CommandStallMonitor, setCommandStallMonitor } from './metrics/commandStalls';
import { doltTarget, probeDisk, probeDolt } from './metrics/stallProbes';
import { Admission } from './dispatch/admission';
import { recentBdLatencies } from './metrics/bdLatency';
import { FormLatency } from './metrics/formLatency';
import { CatalogueLatency, setCatalogueLatency, timedCommand } from './metrics/catalogueLatency';
import { ACTION_CATALOGUE } from './views/actionCatalogue';
import { modelReader, setStateLatency, StateLatency, StateViewRegistration, stateDigestFor } from './metrics/stateLatency';
import { LatencyTreeProvider, TreeExpansion } from './metrics/treeLatency';
import { SelfHealingTreeProvider } from './views/treeSelfHeal';
import { activeBeadsStateView, epicsStateView, panelStateViews, treeModelReader, treeRowDigest } from './views/stateViews';
import { setPaintListener, setResponsiveListener } from './metrics/paintTrace';
import { fileBeads, frictionAlert, GuardFrictionAlert, GuardFrictionDeps, nodeScriptRunner, readLastRun, runIfDue } from './metrics/guardFriction';
import { installCommands, planInstall, SHIPPED_COMMANDS } from './dispatch/installCommands';
import { ActionsBackend, ActionsLauncher, DispatchActions } from './dispatch/actions';
import { launchHoldReader, launchHoldReaderAsync } from './gates/launchGate';
import { agentCloseReader } from './gates/closeGate';
import { mergeGateReader } from './gates/mergeGate';
import { worktreeReviewer } from './dispatch/aiReviewRun';
import { worktreeRemovalJudge } from './dispatch/removalJudge';
import { worktreeRerunAdvisor } from './dispatch/rerunAdvisor';
import { checkEligibility } from './dispatch/eligibility';
import { launchApprovalRows, timedOutActionRows, type NeedsYouChild } from './views/needsYouModel';
import { gitBeadWorkspaces } from './dispatch/beadWorkspaces';
import { CapacitySource, CapacityStore, liveCapacitySource, makeCapacityQueryOpener } from './dispatch/capacity';
import { classifyBilling, hasApiKeyHelper } from './dispatch/billingMode';
import { validPriceMultiplier } from './dispatch/apiBudget';
import { peerBaselineOf } from './dispatch/estimate';
import { SESSION_END_LOG_FILE, SessionEndLog, nodeSessionEndLogFile } from './dispatch/sessionEndLog';
import { CAPACITY_HISTORY_FILE, CapacityHistory, capacityHistoryFor, nodeCapacityHistoryFile } from './dispatch/capacityHistory';
import { capacitySourceFromEnv } from './dispatch/demoCapacity';
import { CapacityAsk, GateAnswer, GateChoice } from './dispatch/capacityGate';
import { beadRunsOf, CapacityCost, capacityCostOf, usesPlanCapacity, planShareOf, typicalBeadCostUsd } from './dispatch/capacityCost';
import { fileKeptRateStore, KEPT_RATE_FILE, resolveCapacityCost } from './dispatch/keptRate';
import { capacityOutlook, DEFAULT_CAPACITY_RESERVE } from './dispatch/capacityOutlook';
import { LABEL_QUEUED, META_DISPATCH_WAIT_REASON } from './dispatch/conventions';
import { resolveClaudeExecutableAsync } from './dispatch/claudeExecutable';
import { getMissingPrerequisites, probePrerequisites, setMissingPrerequisites } from './prerequisites';
import { preflightFinding, preflightMessage } from './dispatch/preflight';
import { readToolVersionGap, ToolGapNotifier, ToolVersionGap } from './dispatch/toolVersion';
import { bdBackupPorts, codeRemoteBackupNotice, describeAttempt, describeBackupNotice, describeBackupStatus, StoreBackup } from './dispatch/storeBackup';
import { bdCompactionPorts,compactStore, DEFAULT_KEEP_DAYS, describeConfirm, describeResult } from './dispatch/storeCompaction';
import { bdRestorePorts, isRemoteBackup, describeConfirm as describeRestoreConfirm, describeResult as describeRestoreResult, RestorePorts, RestoreResult, restoreStore, undoRestore } from './dispatch/storeRestore';
import { describeUpdateMain, gitLocalMainGit, LocalMainBehind, noticeAfterLand, readLocalMainBehind, updateMain } from './dispatch/localMainBehind';
import { BreachesFile, metricsReportCommand, readBreaches, registerMetricsStatus } from './views/metricsStatus';
import type { SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { EnqueueManyResult, Launcher, LaunchResult, StopBeadResult } from './dispatch/launcher';
import { carryTrust, claudeJsonPath, ensureFolderTrusted } from './dispatch/folderTrust';
import { SessionEndChain } from './dispatch/sessionEndChain';
import { readVerifyClaim } from './dispatch/verifyClaimFile';
import { currentBackend, mergeBatchSize, mergeFixRetries, mergeLandRetries, readPreferences, sessionCommandOverride, SettingReader, verifyStartMs, withProjectRankMode, withUserScopeCap } from './dispatch/preferences';
import { sendMergeFix } from './dispatch/retry';
import { openProjectSettings } from './settings/openProjectSettings';
import { recordOwnSettingsWrites } from './settings/ownWrites';
import { EXPLAINER_VALIDATIONS } from './dispatch/explainerValidations';
import { adoptProject, findAdoptableProjects, migrateLegacyProjectFile, migrateLegacyStore, recordProjectLocation } from './settings/projectFolder';
import { activateDisabled, registerDisableCommands } from './disabledMode';
import { activateOrDisabled } from './settings/disabledGate';
import { currentTable } from './settings/setValidations';
import { RootMemo } from './backend/rootMemo';
import { projectSettingsGeneration, addProjectValidations, beadweaverHome, defaultProjectSettings, mainCheckoutRoot, migrateProjectSettings, migrationNotice, projectName, ProjectSettings, readProjectSettings, validationsOf } from './settings/projectSettings';
import { editBeadGatesFlow, gatesEditDeps, type GatesEditEnv } from './views/gatesEditHost';
import { GatesPanel } from './views/gatesPanel';
import { LayeredSettings, makeRepoLayerCache, readSettings, resolveSettings } from './settings/settingsLayers';
import * as cp from 'child_process';
import { beadBackend, gasCitySlingGate, META_DISPATCH_BACKEND } from './backend/backendSelection';
import { isolationSettingsJson } from './dispatch/isolation';
import { createHash } from 'crypto';
import { BoundarySettings, isLinuxBoundary, LINUX_BOUNDARY, LinuxBoundary } from './dispatch/boundary';
import { confinedConfigDir, confinedSignedIn, prepareWindows, readLaunchError, WINDOWS_BOUNDARY, WindowsBoundary, wrappable } from './dispatch/windowsBoundary';
import { META_SESSION_BOUNDARY } from './dispatch/conventions';
import { liteSessionFlags } from './dispatch/permissions';
import { AgentSlingOutcome, AgentSlingServer, DISPATCHED_SESSION_ENV, slingPipe } from './dispatch/agentSling';
import { HANDOFF_MISSING_MESSAGE, refreshStagedScripts, resolveHandoffScript, stagedScriptsDir } from './dispatch/stableScripts';
import { verificationMissing, verificationSetupCommand } from './dispatch/verificationSetup';
import { pluginMissingBlocker, shippedPluginDir } from './dispatch/pluginDir';
import { PendingAsk } from './dispatch/permissionBroker';
import { SessionOutputViews, claudeConfigDir } from './views/sessionOutputView';
import { registerSessionOutputLinks } from './views/sessionOutputLinks';
import { lastAssistantText, transcriptPath } from './views/sessionOutput';
import { TranscriptFs, whyReadsOf } from './dispatch/costExplanation';
import { extraUsageOfIssue } from './dispatch/extraUsage';
import { readCostTimeline } from './dispatch/costTimeline';
import { fromTail } from './dispatch/fileTail';
import { appendSkippedRun, liveTestProgress, readFailingHistory, runLogFile, testRunsFor } from './dispatch/testRuns';
import { liveAgentRuns } from './dispatch/liveAgentRuns';
import { META_RED_TEST } from './dispatch/conventions';
import { BACKGROUND_RUNS_VIEW_ID, BackgroundRunsProvider, OPEN_CI_JOB_LOG_COMMAND, OPEN_CI_RUN_COMMAND, OPEN_RUN_LOG_COMMAND, REFRESH_CI_COMMAND, SHOW_BEAD_RUNS_COMMAND } from './views/backgroundRunsTree';
import { settledBeadsOf } from './views/backgroundRunsModel';
import { readBeadRuns } from './views/beadRunsSource';
import { CiWatcher, ghCiHost, readCommitRuns, writeJobLog } from './dispatch/githubCi';
import { MAIN_CI_TIER, MainCiWatch, recordSoleCulprit } from './dispatch/mainCiWatch';
import { ciOfCommit, mergeCiVerdict, requiredCiJobs, requiredCiJobsVerdict } from './dispatch/ciGate';
import { RUN_LOG_SCHEME, RunLogProvider, openRunLog } from './views/runLogDocument';
import { runLogPicks } from './views/backgroundRunsModel';
import { COPY_FAILURE_COMMAND, FailedTestResults, GO_TO_TEST_COMMAND, SHOW_FAILED_TEST_COMMAND, type FailedTestArg } from './views/failedTestResults';
import { WhyDeps } from './views/whyHost';
import { AskFormPanel } from './views/askFormPanel';
import { resolveBead } from './views/beadMentions';
import { AskAnswerer, AskPrompter, AskUi } from './views/askPrompt';
import { DispatchStore } from './dispatch/store';
import { SlingProgressBroadcaster } from './dispatch/slingProgress';
import { ClaudeSessionReader } from './dispatch/claudeSessions';
import { StartupWatch } from './dispatch/startupStuck';
import { nodeSessionFiles } from './dispatch/claudeSessionFiles';
import { claudeSessionsDir, useConfinedConfigDir } from './dispatch/claudeConfigDir';
import { transcriptOnDisk } from './dispatch/sessionTranscriptOnDisk';
import { outsideKit } from './dispatch/outsideChanges';
import { beadIdOfTerminalName, SessionRegistry, TerminalWindow } from './dispatch/sessions';
import { OutputTail, writeSessionLog } from './dispatch/sessionTail';
import { META_DISPATCH_STARTED_AT, META_HANDOFF_AT } from './dispatch/conventions';
import { watchBeadsFolder } from './dispatch/beadsWatch';
import { SnapshotReader, SnapshotSource, snapshotBackend } from './dispatch/snapshot';
import { CHECK_EVERY_MS, StallMonitor } from './dispatch/stall';
import { SessionActivityWatcher } from './dispatch/sessionActivity';
import { SessionEventTracker } from './dispatch/sessionEvents';
import { MergeQueueController } from './dispatch/mergeQueueController';
import { attributeSessions } from './dispatch/claudeSessions';
import { sessionAskedFromDisk } from './dispatch/sessionAsked';
import { notificationActions, SHOW_SESSION_ACTION } from './views/needsYouModel';
import { MergeBatch } from './dispatch/mergeBatch';
import { bootstrapLandedRef, catchUpLandedRef, type CatchUp, describeCatchUp, readLandedRef } from './dispatch/landedRef';
import { conflictHoldReason } from './dispatch/conflictOrder';
import { LABEL_MERGING, LABEL_NEEDS_MERGE, LABEL_WAITING } from './dispatch/conventions';
import { CatchUpTimer, catchUpMinutes } from './dispatch/catchUpTimer';
import { filesChanged } from './dispatch/filesChanged';
import { registerGitContent } from './views/gitContent';
import { defaultBranchOfAsync, recordedTarget, resolveMainRefAsync } from './dispatch/mainBranch';
import { landingBranches, setTargetBranch } from './dispatch/targetBranch';
import { gitBatchGit, gitMergeGit, gitQueueGit, gitRevertGit, runGit } from './dispatch/mergeGit';
import { CHECKS_POLL_SECONDS, DEFAULT_CHECKS_TIMEOUT_MINUTES, ghChecksHost, type ChecksGate } from './dispatch/landChecks';
import { MergeQueue, type QueueGit } from './dispatch/mergeQueue';
import { acquireQueueSlot } from './dispatch/queueSlot';
import { ghPrHost } from './dispatch/prLanding';
import { RecordingWatch, unwatchedSettingOf } from './dispatch/recordingWatch';
import { WaitQueue } from './dispatch/waitQueue';
import { liveSessionIds } from './dispatch/slots';
import { MergeWatch } from './dispatch/mergeWatcher';
import { branchTipMs, listRunning, readTranscript, transcriptStat, worktreeActivityMs } from './dispatch/stallAdapters';
import { commitChangedFiles, ensureWorktreeDependencies,gitVerifyWorkspace, processTable, runInCleanCheckout, runsDir } from './dispatch/verifyWorkspace';
import { ShadowRuns } from './dispatch/shadowRuns';
import { FullPass, knownFailureTitles, passCategoriesOf } from './dispatch/fullPass';
import { gitCommits, locateCulprits } from './dispatch/culprit';
import { withCulpritSearch } from './dispatch/culpritSearch';
import { redMainBeadsOf } from './views/mainCondition';
import { mainStatusSegment } from './views/mainStatus';
import { respondToRedMain, revertMergedBead } from './dispatch/autoRevert';
import { closeFixedRedMain, fileIntervalStateStore, fileRedMain, FilingRun, intervalGreen, IntervalRun, tierOfTest } from './dispatch/intervalChecks';
import { landedRun, testGone } from './dispatch/redMainEvidence';
import { redMainRunIds } from './dispatch/runProtection';
import { listRuns, setRunProtection } from './dispatch/runRecord';
import { liveRunStepWords } from './dispatch/runSteps';
import { gateCommandsOf, mergedTiersOf, Validations } from './dispatch/validations';
import { gitCiPorts, gitValidatePorts } from './dispatch/validateRequest';
import { requiredCi } from './dispatch/verifyCi';
import type { RequiredCi } from './dispatch/verify';
import { knownFlaky } from './dispatch/failureCauses';
import type { ValidationReuse } from './dispatch/validationReuse';
import { listValidationResults, lookupValidationResult, recordValidationResult } from './dispatch/validationResults';
import { fileMainBaselineStore, mainBaselineGate } from './dispatch/mainBaseline';
import { BackendError, CreateIssueInput, Issue } from './backend/types';
import { CityConfig, CityNotConfiguredError, cityConfigFromSettings, CityStore, execWsl, supervisorUrl } from './backend/cityStore';
import { createGasCitySessionController, createGasCityWriter, cityNameOf } from './backend/gasCityWriter';
import { answerCityAsk, BridgeDeps, cityAskTargets, gasCityAbandon, gasCityCancel, GasCityAskPoller, gasCitySling, routeByBackend } from './dispatch/cityBridge';
import { BeadPanel } from './views/beadPanel';
import { bindAsking, bindLabelConflict, bindMergedUnverified, bindSessionShown } from './views/beadContext';
import { IssuesListPanel } from './views/issuesListPanel';
import { labelPickItems } from './views/labelsModel';
import { messageFor } from './views/backendMessages';
import { DispatchPanel } from './views/dispatchPanel';
import { webviewErrors } from './views/webviewErrors';
import { PlannerPanel } from './views/plannerPanel';
import { PlanningPanel } from './views/planningPanel';
import { DISPATCH_STATE_KEY, DispatchPanelState, PLANNING_STATE_KEY, PlanningPanelState } from './views/panelState';
import { DISPATCH_STRIP_VIEW_ID, DispatchStripProvider } from './views/dispatchStrip';
import { openWalkthroughOnce } from './views/firstRunWalkthrough';
import { runBeadSearch } from './views/beadSearch';
import { selectRepository } from './views/selectRepository';
import { dispatchCommandName, installCommandsOffered } from './dispatch/stealthCommands';
import { configuredRepositoryPath, initializeBeadStore, isStealth, originUrlOf, outsideStoreDir, refreshOriginUrl, repoMode, beadsTrackedAsync, stealthLanding, storeEnv } from './backend/stealth';
import { KEEP_SYNCING, keepSyncing, keptKey, moveToBackup, MOVE_TO_BACKUP, storeSyncRemote, syncNoticeForRepo, type KeptChoices, type SyncNotice } from './backend/syncNotice';
import { dismissForMe, dismissScopes, promptText, shouldPrompt } from './backend/snapshotPrompt';
import { classifyFolder } from './backend/folderState';
import { MODE_CHOSEN_CONTEXT, SetupPage } from './views/setupPage';
import { readSetupGitDetails } from './views/setupGit';
import { ACTIVE_BEADS_VIEW_ID, activeBeadsTree, AskSource, cleanupHandlers, epicsTree, EPICS_VIEW_ID, JUMP_TO_NOW_COMMAND, registerIssueFilterCommands, retryCleanupHandler, revertBeadHandler, SHOW_QUEUE_COMMAND, WorkingReveal } from './views/dispatchTrees';
import { registerDispatchStatus, STATUS_CLICK_COMMAND } from './views/dispatchStatus';
import { registerStatusBarHub } from './views/statusBarHub';
import { capacityWarning } from './views/capacityWarning';
import { runCommand } from './dispatch/prLanding';
import { TargetBranchChecks, TargetBranchWatch } from './views/targetBranchAlert';
import { BACKUP_ALERT_KEY, backupAlert, CAPACITY_ALERT_KEY, capacityAlert, PersistentAlerts } from './views/persistentAlerts';
import { CloseoutPanel } from './views/closeoutPanel';
import { DecisionPanel } from './views/decisionPanel';
import { PendingActions } from './dispatch/pendingActions';
import { openActionsInJournal } from './dispatch/pendingJournal';
import { gitBranchDiff } from './dispatch/branchDiff';
import { diffIfAwaitingMerge } from './views/beadMenuActions';
import { openBeadWorktree } from './dispatch/openWorktree';
import { actOnBead, BEAD_VERBS_COMMAND, commandTitles, pickAnyBead } from './views/beadVerbPicker';
import { BeadTerminalLinkProvider } from './views/terminalBeadLinks';
import { answerAskCommand, ASK_GONE, openBeadCommand, openSetupCommand } from './views/formCommands';
import { idOf, registerDispatchCommands, reportSlingEpic, vscodeActionsUi } from './views/dispatchCommands';
import { RowFocus } from './views/rowFocus';
import { VerbSurface } from './views/verbSurface';
import { registerLoggedCommand, setActiveVerbLog, vscodeVerbLog } from './views/verbLog';
import { SlingPreviewPanel } from './views/slingPreview';
import { IssueActions, IssueActionsBackend } from './views/issueActions';
import { registerIssueCommands, vscodeIssueActionsUi } from './views/issueCommands';

/** Where bd runs for `folder`: its `beadweaver.repository.path` (a `.beads` folder, resource scope) if set, else the folder itself. */
function rootOf(folder: vscode.WorkspaceFolder): vscode.Uri {
  const setting = vscode.workspace.getConfiguration('beadweaver', folder.uri).get<string>('repository.path');
  // bw-caec: this runs on every refresh from 125 call sites; the project settings file is read once per change, not per call.
  const root = beadsRootMemo.get(`${folder.uri.fsPath}|${setting ?? ''}|${projectSettingsGeneration()}`, () =>
    resolveBeadsRoot(configuredRepositoryPath(beadweaverHome(), folder.uri.fsPath, setting), folder.uri.fsPath),
  );
  return vscode.Uri.file(root);
}
const beadsRootMemo = new RootMemo();

/** The project whose `.beads` every surface reads: the first workspace folder, or where its `beadweaver.repository.path` points (multi-root is otherwise an open question in docs/design/architecture.md). */
function beadsFolder(): { uri: vscode.Uri } | undefined {
  const folder = vscode.workspace.workspaceFolders?.[0];
  return folder && { uri: rootOf(folder) };
}

/** Watches `.beads` for changes made outside VS Code (a terminal, an AI agent), minus bead worktrees. Re-created when the folder changes. */
function watchBeads(source: SnapshotSource): vscode.Disposable {
  const folder = beadsFolder();
  return folder ? watchBeadsFolder(folder.uri, () => source.requestRefresh()) : new vscode.Disposable(() => {});
}

/** The `beadweaver.*` settings the dispatcher reads, validated; read fresh each time so a change applies without a restart.
 * The session cap is `lite.maxSessions` read at user scope only (bw-yava): what VS Code Settings shows is what applies,
 * and a repo's .vscode/settings.json cannot change it.
 * Plus the project's verify commands, which a Verifying row names while its rerun runs (bw-xncg.5). */
const prefs = () => {
  const project = currentProjectSettings();
  const config = vscode.workspace.getConfiguration('beadweaver');
  const read = withUserScopeCap(withProjectRankMode((key) => config.get(key), project.rankMode), (key) => config.inspect(key));
  return { ...readPreferences(read), verifyCommands: gateCommandsOf(validationsOf(project)) };
};

/** `vscode.window` as the session registry's port. */
const vscodeTerminalWindow: TerminalWindow<vscode.Terminal> = {
  get terminals() {
    return vscode.window.terminals;
  },
  create: (o) =>
    vscode.window.createTerminal({
      ...o,
      env: {
        ...storeEnv(beadweaverHome(), vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? ''),
        // A `bead <id>` session is a dispatched session: the agent sling pipe refuses its requests (bw-gebv).
        ...(beadIdOfTerminalName(o.name) === undefined ? {} : { [DISPATCHED_SESSION_ENV]: o.name }),
      },
      location: prefs().terminalLocation === 'editor' ? vscode.TerminalLocation.Editor : vscode.TerminalLocation.Panel,
    }),
  onDidClose: (cb) =>
    vscode.window.onDidCloseTerminal((t) => cb(t, t.exitStatus?.code === undefined ? undefined : { code: t.exitStatus.code })),
  onDidEndCommand: (cb) =>
    vscode.window.onDidEndTerminalShellExecution((e) => {
      const id = beadIdOfTerminalName(e.terminal.name);
      const tail = sessionOutputTails.get(e.execution);
      const log = id !== undefined && sessionLogDir !== undefined && tail !== undefined ? writeSessionLog(sessionLogDir, id, tail.text()) : undefined;
      cb(e.terminal, { code: e.exitCode, ...(log === undefined ? {} : { log }) });
    }),
};

/** The Sling verb's handler (dispatchCommands.ts `slingBead`), once commands are registered; what the agent sling pipe runs (bw-gebv). */
let agentSlingHandler: ((id: string) => Promise<AgentSlingOutcome>) | undefined;

/**
 * Binds this workspace's agent sling pipe (src/dispatch/agentSling.ts). The first window on the workspace owns it; another
 * window's bind fails and leaves it be. The setting is read on each request, so turning it on or off applies at once.
 */
function agentSlingServer(root: string | undefined, handler: () => ((id: string) => Promise<AgentSlingOutcome>) | undefined): vscode.Disposable {
  if (!root) {
    return new vscode.Disposable(() => {});
  }
  const server = new AgentSlingServer({
    pipe: slingPipe(root, process.platform, os.tmpdir()),
    enabled: () => vscode.workspace.getConfiguration('beadweaver.dispatch').get<boolean>('allowAgentSling', false) === true,
    sling: async (id) => {
      const sling = handler();
      return sling ? sling(id) : { ok: false, message: 'Beadweaver is still starting; try again in a moment.' };
    },
  });
  void server.listen();
  return new vscode.Disposable(() => server.dispose());
}

/** Where a session's last output is saved when its command ends (bw-anmf); set at activation, from globalStorage. */
let sessionLogDir: string | undefined;
/** The output tail of each running session command, filled from its shell execution stream (bw-anmf). */
const sessionOutputTails = new WeakMap<vscode.TerminalShellExecution, OutputTail>();

/** Starts keeping the tail of a `bead <id>` terminal's command output, so its end can leave a log (bw-anmf). */
function captureSessionOutput(e: vscode.TerminalShellExecutionStartEvent): void {
  if (beadIdOfTerminalName(e.terminal.name) === undefined) {
    return;
  }
  const tail = new OutputTail();
  sessionOutputTails.set(e.execution, tail);
  void (async () => {
    for await (const chunk of e.execution.read()) {
      tail.append(chunk);
    }
  })().catch(() => undefined);
}

/**
 * The open workspace's project settings (src/settings/projectSettings.ts), migrated out of its
 * `.vscode/settings.json` the first time they're needed, then read fresh from `~/.beadweaver/projects/<name>.json`
 * each call so a hand edit of that file applies without a restart. No workspace folder: the defaults.
 */
function currentProjectSettings(): ProjectSettings {
  return currentLayeredSettings();
}

const loggedSettingsWarnings = new Set<string>();
/** The repo layer for `prefs()`, which every store refresh asks for: one sync read, then async refreshes (bw-btnm). */
const repoLayerCache = makeRepoLayerCache();

/**
 * The same, resolved per field over the local, repo and global layers (bw-mjzh.9, docs/design/main-authority.md 4.11);
 * the repo layer is read from the landed ref, never the checkout. Each ignored or fallen-back value is logged once.
 */
function currentLayeredSettings(): LayeredSettings {
  const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!workspace) {
    return resolveSettings({}).settings;
  }
  const home = beadweaverHome();
  const name = projectName(workspace);
  migrateLegacyProjectFile(home, workspace);
  if (migrateProjectSettings(home, name, path.join(workspace, '.vscode', 'settings.json')).migrated) {
    void vscode.window.showInformationMessage(migrationNotice(home, name), 'Open Project Settings').then((choice) => {
      if (choice) {
        void vscode.commands.executeCommand('beadweaver.projectSettings');
      }
    });
  }
  const report = readSettings({ home, name, repoRoot: workspace, showRepo: repoLayerCache });
  for (const w of report.warnings) {
    if (!loggedSettingsWarnings.has(w)) {
      loggedSettingsWarnings.add(w);
      console.warn(`[beadweaver] ${w}`);
    }
  }
  return report.settings;
}

/** The queue's git port with the project's `landStrategy` read fresh at each land (bw-mjzh.7), so a flip applies from the next one. */
function queueGitFor(repo: string): QueueGit {
  return gitQueueGit(repo, undefined, undefined, undefined, () => currentLayeredSettings().landStrategy, () => landsLocally(repo), () => checksGateOf(currentProjectSettings(), repo));
}

/** bw-vbsy.11: the wait for GitHub's checks, when this project's local settings require it (`requireChecks`); undefined otherwise. */
function checksGateOf(settings: ProjectSettings, repo: string): ChecksGate | undefined {
  return settings.requireChecks === true
    ? { host: ghChecksHost(() => repo), timeoutMs: (settings.checksTimeoutMinutes ?? DEFAULT_CHECKS_TIMEOUT_MINUTES) * 60_000, pollMs: CHECKS_POLL_SECONDS * 1000 }
    : undefined;
}

/** Whether `repo` is a Stealth repo whose beads land locally (bw-perw): the recorded choice, else origin's host. Read fresh each call. */
function landsLocally(repo: string): boolean {
  const home = beadweaverHome();
  if (!isStealth(home, repo)) {
    return false;
  }
  const chosen = readProjectSettings(home, projectName(repo)).landing;
  return (chosen ?? stealthLanding(home, repo, originUrlOf(repo))) === 'local';
}

/** `beadweaver.lite.verifyCommands`, migrated once into the per-user project settings file (docs/decisions.md, "Tool and workpiece"). */
/** Whether the user's or the workspace's Claude Code settings configure `apiKeyHelper` (bw-stxq.1): such a session bills the API. Unreadable files count as no. */
function claudeSettingsHaveApiKeyHelper(workspace: string | undefined): boolean {
  const files = [path.join(claudeConfigDir(), 'settings.json'), ...(workspace ? [path.join(workspace, '.claude', 'settings.json'), path.join(workspace, '.claude', 'settings.local.json')] : [])];
  return files.some((f) => {
    try {
      return hasApiKeyHelper(fs.readFileSync(f, 'utf8'));
    } catch {
      return false;
    }
  });
}

/** bw-tfwx.10, bw-tfwx.12: the kept validation results, read fresh each time. Handoff verify and the merge queue's Re-check skip a required validation that already passed on the exact code. */
function validationReuse(): ValidationReuse {
  return {
    table: () => validationsOf(currentProjectSettings()),
    lookup: async (name, tree) => {
      const root = beadsFolder()?.uri.fsPath;
      return root === undefined ? undefined : lookupValidationResult(await gitValidatePorts(() => []).resultsDir(root), name, tree);
    },
  };
}

/**
 * bw-tfwx.11: the GitHub CI validations the gate requires, awaited by handoff verify (verifyCi.ts). `gh` runs from the main checkout,
 * the push is Beadweaver's plain push of the bead's own branch, and a result is kept for the tip's tree where `bw validate` keeps its own.
 */
function requiredCiForVerify(): RequiredCi | undefined {
  const root = beadsFolder()?.uri.fsPath;
  if (root === undefined) {
    return undefined;
  }
  const git = gitValidatePorts(() => []);
  return requiredCi({
    table: () => validationsOf(currentProjectSettings()),
    lookup: async (name, tree) => lookupValidationResult(await git.resultsDir(root), name, tree),
    record: async (input) => void (await recordValidationResult(await git.resultsDir(root), input)),
    ports: (progress) => gitCiPorts(root, progress),
    head: async (worktree) => {
      const { commit, tree } = await git.inspect(worktree);
      return { commit, tree };
    },
    flakyOf: async (name, failing) => knownFlaky(await listValidationResults(await git.resultsDir(root)), name, failing),
  });
}

function verifyCommands(): string[] {
  return gateCommandsOf(validationsOf(currentProjectSettings()));
}

/** `beadweaver.lite.allowedCommands`: commands a dispatched session may run beyond the defaults (bw-urfw), migrated the same way. */
function allowedCommands(): string[] {
  return currentProjectSettings().allowedCommands;
}

const DEFAULT_STALL_MINUTES = 30;

/** `beadweaver.lite.stallMinutes`, read each tick; anything that is not a positive integer falls back to the default. */
function stallMinutes(): number {
  const n = vscode.workspace.getConfiguration('beadweaver.lite').get<number>('stallMinutes', DEFAULT_STALL_MINUTES);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_STALL_MINUTES;
}

const DEFAULT_SPEND_ALERT_USD = 15;
const DEFAULT_NO_COMMIT_MINUTES = 60;

/** `beadweaver.lite.spendAlertUsd` (bw-jbnb.8), read each tick; 0 turns the warning off, anything not a non-negative number falls back to the default. */
function spendAlertUsd(): number {
  const n = vscode.workspace.getConfiguration('beadweaver.lite').get<number>('spendAlertUsd', DEFAULT_SPEND_ALERT_USD);
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : DEFAULT_SPEND_ALERT_USD;
}

const DEFAULT_RUNAWAY_MULTIPLE = 5;
const DEFAULT_RUNAWAY_FLOOR_USD = 2;

/** `beadweaver.cost.runawayMultiple` (bw-stxq.6), read each tick: live spend this many times the expected cost raises Over spend limit; 0 turns the relative alert off. */
function runawayMultiple(): number {
  const n = vscode.workspace.getConfiguration('beadweaver').get<number>('cost.runawayMultiple', DEFAULT_RUNAWAY_MULTIPLE);
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : DEFAULT_RUNAWAY_MULTIPLE;
}

/** `beadweaver.cost.runawayFloorUsd` (bw-stxq.6), read each tick: the relative alert never fires below this much list-price spend. */
function runawayFloorUsd(): number {
  const n = vscode.workspace.getConfiguration('beadweaver').get<number>('cost.runawayFloorUsd', DEFAULT_RUNAWAY_FLOOR_USD);
  return typeof n === 'number' && Number.isFinite(n) && n >= 0 ? n : DEFAULT_RUNAWAY_FLOOR_USD;
}

/** `beadweaver.lite.noCommitMinutes` (bw-jbnb.8), read each tick; 0 turns the warning off, anything not a non-negative integer falls back to the default. */
function noCommitMinutes(): number {
  const n = vscode.workspace.getConfiguration('beadweaver.lite').get<number>('noCommitMinutes', DEFAULT_NO_COMMIT_MINUTES);
  return Number.isInteger(n) && n >= 0 ? n : DEFAULT_NO_COMMIT_MINUTES;
}

const DEFAULT_RECONCILE_GRACE_SECONDS = 120;

/** `beadweaver.lite.reconcileGraceSeconds`, read each pass; anything that is not a non-negative integer falls back to the default. */
function reconcileGraceMs(): number {
  const n = vscode.workspace.getConfiguration('beadweaver.lite').get<number>('reconcileGraceSeconds', DEFAULT_RECONCILE_GRACE_SECONDS);
  return (Number.isInteger(n) && n >= 0 ? n : DEFAULT_RECONCILE_GRACE_SECONDS) * 1000;
}

/** A `beadweaver.*` setting, read fresh. */
const readBeadweaver: SettingReader = (key) => vscode.workspace.getConfiguration('beadweaver').get(key);

/** What the host-level tests can reach: the real provider, wired to the real watcher and bd. */
export interface BeadweaverApi {
  snapshot: SnapshotSource;
  openIssuesList(): IssuesListPanel;
  openBead(id: string): BeadPanel;
  stallMonitor: StallMonitor;
  dispatchStore: DispatchStore;
  openDispatch(): DispatchPanel;
  openPlanning(): PlanningPanel;
  openPlanner(): PlannerPanel;
  /** bw-eekz: every Dispatch webviewError this extension recorded; the test suite and the demos assert none. */
  webviewErrors: typeof webviewErrors;
  /** bw-pjwd.1/.4: the action latency recorder; a test swaps where samples go (the test host never writes the real home). */
  actionLatency: { recorder: ActionLatency; forms: FormLatency; setSink(sink: LatencySink): void };
}

/** `vscode.commands.registerCommand`, timed when the command has a latency definition (bw-pjwd.8, metrics/catalogueLatency.ts). */
const registerTimed = (command: string, fn: (...args: any[]) => unknown): vscode.Disposable => registerLoggedCommand(command, timedCommand(command, fn));

/**
 * bw-thax.3, bw-smtx: opens the setup session, an interactive Claude session in the main checkout that agrees the project's
 * verification with the user and writes it through scripts/set-gate-commands.js, the only thing it may write. `rerun` starts it from
 * the project's current validations table: the table is written to a file under the extension's storage (an agent cannot be handed
 * JSON on a command line) and the file's path rides in the prompt. Settings are read fresh at each launch, so no reload follows.
 */
function launchSetupSession(context: vscode.ExtensionContext, title: string, rerun: boolean): void {
  const folder = beadsFolder()?.uri.fsPath;
  const root = folder ? mainCheckoutRoot(folder) : undefined;
  const script = path.join(context.extensionUri.fsPath, 'scripts', 'set-gate-commands.js').split(path.sep).join('/');
  const plugin = shippedPluginDir(context.extensionUri.fsPath);
  let tableFile: string | undefined;
  if (rerun && root !== undefined) {
    const home = beadweaverHome();
    const file = path.join(context.globalStorageUri.fsPath, 'current-validations.json');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(currentTable(home, projectName(root)), null, 2) + '\n');
    tableFile = file.split(path.sep).join('/');
  }
  const command = plugin === undefined ? undefined : verificationSetupCommand(script, plugin.split(path.sep).join('/'), tableFile);
  if (root === undefined || command === undefined) {
    void vscode.window.showWarningMessage(
      root === undefined ? `${title}: open a folder first.` : `${title}: the extension install path has a space or its plugin is missing, so the setup session cannot be started. Set the validations in the project settings file by hand instead.`,
    );
    return;
  }
  const terminal = vscode.window.createTerminal({ name: title, cwd: root });
  terminal.show();
  terminal.sendText(command);
}

/**
 * bw-egej.5: takes in the old `<name>.json` once, keeps the project folder's recorded location current, and, when this folder has no
 * settings but a same-named project folder's checkout is gone (the repo moved), asks the user whether to use that folder.
 */
function takeInProjectSettings(): void {
  const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!workspace) {
    return;
  }
  const home = beadweaverHome();
  try {
    migrateLegacyProjectFile(home, workspace);
    migrateLegacyStore(home, workspace);
    recordProjectLocation(home, workspace);
    const [found] = findAdoptableProjects(home, workspace);
    if (found) {
      const use = 'Use them here';
      void vscode.window
        .showInformationMessage(`Beadweaver has settings for a repo of this name that used to be at ${found.was}, which is gone. Use them for this folder?`, use, 'Not now')
        .then((choice) => {
          if (choice === use) {
            adoptProject(home, workspace, found.key);
            void vscode.window.showInformationMessage('Beadweaver is using those settings. Reload the window to open the bead store that went with them.', 'Reload Window').then((c) => {
              if (c) {
                void vscode.commands.executeCommand('workbench.action.reloadWindow');
              }
            });
          }
        });
    }
  } catch (err) {
    console.warn(`[beadweaver] could not take in project settings: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * bw-aztk (docs/design/disable.md): a project the user switched off never reaches `activateEnabled`, where every poll, the reconciler,
 * the merge queue, catch-up fetches, validations, the setup page, kit installs and sessions start. It gets no API (`undefined`).
 */
export function activate(context: vscode.ExtensionContext): BeadweaverApi | undefined {
  // bw-hsaj: before anything writes a setting, so no running bead is held for Beadweaver's own write.
  const saves = recordOwnSettingsWrites(beadweaverHome);
  context.subscriptions.push(
    vscode.workspace.onWillSaveTextDocument((e) => saves.willSave(e.document.uri.fsPath)),
    vscode.workspace.onDidSaveTextDocument((d) => saves.didSave(d.uri.fsPath)),
  );
  registerDisableCommands(context);
  return activateOrDisabled(
    { home: beadweaverHome(), workspace: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath },
    () => activateEnabled(context),
    () => {
      activateDisabled(context);
      return undefined;
    },
  );
}

function activateEnabled(context: vscode.ExtensionContext): BeadweaverApi {
  void vscode.commands.executeCommand('setContext', 'beadweaver.disabled', false);
  takeInProjectSettings();
  // Opt-in wall-clock trace (bw-dkuz): off unless the env var or setting names an output file.
  configureTrace(process.env.BEADWEAVER_TRACE || vscode.workspace.getConfiguration('beadweaver').get<string>('trace.path') || undefined);
  context.subscriptions.push({ dispose: () => configureTrace(undefined) });
  // A down shared Dolt server fails every read until `bd dolt start` runs (bw-gmdc); no-op for
  // every other mode. Fired once per root, not awaited: blocking every spawnedBackend() call on
  // it would stall the common embedded/per-repo case, which never spawns anything.
  const readyRoots = new Set<string>();
  // bw-bjfw: `beadweaver.lite.useBdServe` sends the hot bd calls to one long-lived `bd serve` per workspace instead of a
  // spawn each; the per-call CLI is the fallback whenever serve is down. Off by default.
  const serves = new Map<string, { sup: BdServeSupervisor; run: BdRunner }>();
  const bdServeEnabled = () => vscode.workspace.getConfiguration('beadweaver.lite').get<boolean>('useBdServe', false);
  const serveRunnerFor = (root: string): BdRunner => {
    let entry = serves.get(root);
    if (!entry) {
      const sup = new BdServeSupervisor(root, {
        port: vscode.workspace.getConfiguration('beadweaver.lite').get<number>('bdServePort', 47841),
        env: workspaceEnv(root, context.secrets),
        // bw-rzdq: a serve that has lost its database is replaced, but only while the CLI can still read the store.
        storeReadable: async () =>
          execBd(['list', '--json', '--limit', '1'], root, undefined, await workspaceEnv(root, context.secrets)()).then(
            () => true,
            () => false,
          ),
        log: (line) => output.info(line),
      });
      entry = { sup, run: serveRunner(sup, execBd, bdServeEnabled, cliActor(root)) };
      serves.set(root, entry);
    }
    if (bdServeEnabled()) {
      void entry.sup.start().catch(() => undefined);
    }
    return entry.run;
  };
  sessionLogDir = path.join(context.globalStorageUri.fsPath, 'sessions');
  // bw-egej.11: which of git, bd and Claude Code are missing, so the views can say so (views/backendMessages.ts) instead of only
  // "No Beads workspace". Async and not awaited; the views refresh once the answer is in. `source` is assigned later in
  // activation, and this callback runs after activation returns.
  void probePrerequisites().then((missing) => {
    setMissingPrerequisites(missing);
    // bw-thax.1: the preflight at activation (it runs again before a sling): one logged message naming what is missing.
    const note = preflightMessage({ missing, signedIn: undefined, verifyCommands: verifyCommands() });
    if (note) {
      output.info(note);
    }
    if (missing.length > 0) {
      source.requestRefresh();
    }
  });
  context.subscriptions.push(
    vscode.window.onDidStartTerminalShellExecution(captureSessionOutput),
    { dispose: () => [...serves.values()].forEach((s) => s.sup.stop()) },
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('beadweaver.lite.useBdServe') && !bdServeEnabled()) {
        serves.forEach((s) => s.sup.stop());
      }
    }),
  );
  const spawnedBackend = () => {
    const folder = beadsFolder();
    if (!folder) {
      return undefined;
    }
    const root = folder.uri.fsPath;
    if (!readyRoots.has(root)) {
      readyRoots.add(root);
      const storeBd = withEnv(execBd, workspaceEnv(root, context.secrets));
      void ensureReady(profileFor(root), storeBd).catch(() => undefined);
      // bw-chny: surface a declared/effective store mismatch at activation, not only when a launch is refused
      void checkStore(profileFor(root), storeBd).catch((e: unknown) => {
        if (e instanceof BackendError) {
          void vscode.window.showWarningMessage(`Beadweaver: ${e.message}`);
        }
      });
    }
    return new BdBackend(root, serveRunnerFor(root), workspaceEnv(root, context.secrets));
  };
  // Where bd's JSONL export is, when it keeps one fresh (export.auto); learned once per folder (bw-kyww).
  const exportConfig = new Map<string, { auto: boolean; file: string }>();
  let snapshotFile: { root: string; file: string; reader: SnapshotFileReader } | undefined;
  // Fresh reads, for decisions and writes: launch and verify must not act on a cached snapshot.
  // Every write notes itself, so the snapshot file is not trusted until bd has re-exported past it.
  const getRealBackend = () => {
    const backend = spawnedBackend();
    return backend && notingWrites(backend, () => snapshotFile?.reader.noteWrite());
  };
  // What the shared read goes through: the export file when bd keeps one fresh, spawned bd otherwise.
  const getSnapshotReader = (): SnapshotReader | undefined => {
    const folder = beadsFolder();
    const backend = spawnedBackend();
    const config = folder && exportConfig.get(folder.uri.fsPath);
    if (!folder || !backend || !config?.auto) {
      return backend;
    }
    const root = folder.uri.fsPath;
    if (snapshotFile?.root !== root || snapshotFile.file !== config.file) {
      // Another client can write a remote Dolt store without touching this file: reconcile by spawning now and then.
      const reconcileEveryMs = profileFor(root).mode === 'remote-service' ? 30_000 : undefined;
      snapshotFile = { root, file: config.file, reader: new SnapshotFileReader(config.file, backend, { reconcileEveryMs, log: (line) => output.info(line) }) };
    }
    return snapshotFile.reader;
  };
  // One shared read of the bead store; every view and the stall monitor pull from it (bw-bhmc.1).
  const source = new SnapshotSource(getSnapshotReader);
  const getBackend = () => snapshotBackend(source, getRealBackend());
  // The dispatch state of a bead as the cockpit last derived it, for the webview context menus; an index per model, not a scan per row.
  let indexed: { model: unknown; states: Map<string, string> };
  const stateOf = (id: string): string | undefined => {
    const model = store.model;
    if (!indexed || indexed.model !== model) {
      indexed = { model, states: new Map((model?.items ?? []).map((i) => [i.id, i.state])) };
    }
    return indexed.states.get(id);
  };
  // The hold overlay and recorded session of a bead, so a row's menu offers Release hold (not Hold) on a held one (bw-steg).
  const flagsOf = (id: string): { held: boolean; session: string | undefined } | undefined => {
    const item = store.model?.items.find((i) => i.id === id);
    return item ? { held: Boolean(item.onHold), session: item.session } : undefined;
  };
  // Pages that show the menu re-draw when the cockpit's derived state moves too: it re-derives after the snapshot, so a page drawn on the snapshot alone would carry the old state.
  const stateChanged = new vscode.EventEmitter<void>();
  const openIssuesList = () => IssuesListPanel.show(() => source.get(), stateChanged.event, stateOf, undefined, flagsOf);
  // Browse Labels (bw-mxvu): every user label with its bead count; the pick opens the Issues list filtered to it.
  const browseLabels = async () => {
    let issues: Issue[];
    try {
      issues = await source.get();
    } catch (err) {
      void vscode.window.showErrorMessage(messageFor(err));
      return;
    }
    const items = labelPickItems(issues);
    if (items.length === 0) {
      void vscode.window.showInformationMessage('No bead carries a label yet.');
      return;
    }
    const picked = await vscode.window.showQuickPick(items, { title: 'Beadweaver: Browse Labels', placeHolder: 'Pick a label to list its beads' });
    if (picked) {
      IssuesListPanel.show(() => source.get(), stateChanged.event, stateOf, [picked.label], flagsOf);
    }
  };
  // `issueActionsBackend` and `refresh` are declared further down this function but assigned well before
  // any of these closures can actually be called (a user action, after activation finishes) -- fine in JS.
  // The Timeline's test-run rows (bw-ajwn.9): the shared runs.jsonl beside the open folder's repo (scripts/test-log.js sharedLogFile).
  const beadTestRuns = async (id: string) => {
    const folder = beadsFolder();
    return folder ? testRunsFor(id, { cwd: folder.uri.fsPath }) : [];
  };
  // Editing gates (bw-uvke.6): the Gates page's writers and the bead panel's "Gates for this bead..." share one environment.
  const gatesEnv = (): GatesEditEnv => {
    const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
    return { source: () => ({ home: beadweaverHome(), name: folder ? projectName(folder) : '', ...(folder ? { repoRoot: folder } : {}) }), backend: () => requireRealBackend() };
  };
  // The bead panel's Runs list (bw-vezu): the run records that name the bead, and which commits on main contain the one it merged as.
  const beadRunsRead = (issue: Issue) => {
    const folder = beadsFolder()?.uri.fsPath;
    return readBeadRuns(
      {
        runsDir: async () => (folder ? runsDir(folder) : undefined),
        isAncestor: async (ancestor, commit) => (folder ? (await runGit(folder, ['merge-base', '--is-ancestor', ancestor, commit])).code === 0 : false),
      },
      issue,
    );
  };
  // The git reads a result takes, on the Merge screen and on the bead page's Result group (bw-sjkr).
  const resultReads = {
    // bw-xyyk: the branch's tip now, so a check that tested another tip reads stale. A branch that is gone reads as unknown.
    branchTip: async (branch: string) => {
      const folder = beadsFolder()?.uri.fsPath;
      const r = folder ? await runGit(folder, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]) : undefined;
      return r && r.code === 0 ? r.stdout.trim() || undefined : undefined;
    },
    filesChanged: async (input: { branch?: string; mergedCommit?: string }) => {
      const root = beadsFolder()?.uri.fsPath;
      return root === undefined
        ? { kind: 'unavailable' as const, reason: 'no folder is open' }
        : filesChanged(runGit, root, { ...input, mainRef: recordedTarget(root) ?? (await resolveMainRefAsync(root)) });
    },
  };
  const openBead = (id: string) =>
    BeadPanel.show(id, getBackend, stateChanged.event, {
      backend: issueActionsBackend,
      refresh,
      why: whyDeps,
      testRuns: beadTestRuns,
      runs: beadRunsRead,
      editBeadGates: (beadId) => editBeadGatesFlow(gatesEnv(), beadId),
      result: {
        ...resultReads,
        openDecision: (beadId) => void openDecision(beadId),
        showSession: (beadId) => actions.showSession(beadId),
        repoRoot: () => beadsFolder()?.uri.fsPath,
        mainFiles: () => mainFiles(),
      },
    }, stateOf, (mentioned) => resolveBead(store, mentioned));
  const openCreateForm = (options: { parent?: string; parentLocked?: boolean }) =>
    BeadPanel.showCreate(getBackend, stateChanged.event, { backend: issueActionsBackend, refresh }, options, stateOf);
  // What the reconciler and the session-end paths did, one line each (bw-rzuv.1).
  const output = vscode.window.createOutputChannel('Beadweaver', { log: true });
  // bw-vszm: a leftover verify folder Windows will not release is not a reason to stop verifying, but the user is told.
  const reportStaleCheckout = (dir: string): void => output.appendLine(`verify: could not remove the leftover checkout folder ${dir} (in use); verification went ahead in a fresh folder`);
  context.subscriptions.push(output, registerGitContent(runGit, () => beadsFolder()?.uri.fsPath)); // bw-xjhp.7: the decision page's file diffs
  // Opt-in verb log (bw-estf): beadweaver.log.verbs, read live; off writes nothing.
  const verbLog = vscodeVerbLog((line) => output.info(line));
  context.subscriptions.push(verbLog);
  setActiveVerbLog(verbLog);
  // The deploy log (bw-rnja, docs/design/delivery-metrics.md#deploy): one line per installed build that
  // starts running, in production mode only -- development (F5) and the test host never log a deploy.
  const identity = buildIdentity();
  if (identity) {
    recordActivation(
      beadweaverHome(),
      context.extensionMode === vscode.ExtensionMode.Production,
      identity,
      () => new Date().toISOString(),
      (line) => output.info(line),
    );
  }
  // A span that ends failed with no error.type throws in the test host and warns once per span name elsewhere (bw-xydt).
  setSpanValidation(context.extensionMode === vscode.ExtensionMode.Test ? 'strict' : 'warn', (line) => output.warn(line));
  // Action latency samples (bw-pjwd.1, docs/design/action-latency.md): always on. Written under BEADWEAVER_HOME in
  // production only; the test host and F5 keep samples in memory behind `api.actionLatency.setSink` and never touch the home.
  let latencySink: LatencySink = context.extensionMode === vscode.ExtensionMode.Production ? jsonlSink(beadweaverHome(), (line) => output.warn(line)) : { append: () => undefined, flush: async () => undefined };
  // Every window's extension host appends to the same metrics files, so each line names its window and version (bw-eguh).
  const instance = { session: vscode.env.sessionId, version: String(context.extension.packageJSON.version) };
  // Host freezes belong to a window, so their two records also name its workspace folder (bw-fyuk).
  const hostInstance = { ...instance, workspace: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath };
  const actionLatency = new ActionLatency({ sink: { append: (s) => latencySink.append(s), flush: () => latencySink.flush() }, instance });
  // Extension-host event-loop delay (bw-cztr, docs/design/delivery-metrics.md "Event-loop delay"): production only, like the latency samples.
  eventLoop = createEventLoopRecorder({ enabled: context.extensionMode === vscode.ExtensionMode.Production, home: beadweaverHome(), instance: hostInstance, onError: (line) => output.warn(line) });
  eventLoop.start();
  // A CPU profile kept for every freeze over 3 s, sampled all along (bw-fyuk, bw-axfv, src/metrics/freezeProfiler.ts).
  freezeProfiler = createFreezeProfiler({ enabled: context.extensionMode === vscode.ExtensionMode.Production, home: beadweaverHome(), instance: hostInstance, onError: (line) => output.warn(line) });
  freezeProfiler.start();
  // Memory, CPU and process samples of this machine every 15 s (bw-erfe, src/metrics/hostCollector.ts).
  context.subscriptions.push(
    startHostCollector({ enabled: context.extensionMode === vscode.ExtensionMode.Production, workspace: hostInstance.workspace, home: beadweaverHome(), onError: (line) => output.warn(line) }),
  );
  // A stall that holds up bd and git at once records what it could have been waiting on (bw-gsgx, src/metrics/commandStalls.ts).
  if (context.extensionMode === vscode.ExtensionMode.Production) {
    commandStalls = new CommandStallMonitor({
      home: beadweaverHome(),
      instance: hostInstance,
      onError: (line) => output.warn(line),
      probeDolt: () => probeDolt(doltTarget(beadsFolder()?.uri.fsPath ?? '.')),
      // Beside git's own data, on the repository's disk.
      probeDisk: () => probeDisk(path.join(mainCheckoutOf(beadsFolder()?.uri.fsPath ?? '.'), '.git', 'beadweaver')),
    });
    commandStalls.start();
    setCommandStallMonitor(commandStalls);
  }
  const formLatency = new FormLatency(actionLatency);
  // Sling, Hold and Release hold (bw-pjwd.5): timed to every view that shows the bead's new state. The views are listed
  // once the sidebar's trees and the strip exist (`stateViewRegs`, set below).
  let stateViewRegs: () => readonly StateViewRegistration[] = () => [];
  const stateLatency = new StateLatency(actionLatency, () => stateViewRegs());
  setStateLatency(stateLatency);
  // Every other catalogue verb (bw-pjwd.8): timed generically by the command registrations; the pending-action registry is wired below.
  let catalogueLatency: CatalogueLatency | undefined;
  setPaintListener((e) => {
    formLatency.onPaint(e.panel, e.digest);
    stateLatency.onPaint(e.panel, e.digest);
  });
  setResponsiveListener((e) => formLatency.onResponsive(e.panel));
  context.subscriptions.push({
    dispose: () => {
      setStateLatency(undefined);
      setCatalogueLatency(undefined);
      setPaintListener(undefined);
      setResponsiveListener(undefined);
    },
  });
  // The cockpit event log (events.ts, bw-vayz.1): `events.record(id, event)` never rejects, so a call site just awaits (or voids) it.
  // Resolved per call against the real backend, since the workspace folder can change after activation. Written in
  // the background (bw-vzhd.14), so a launch or a merge never waits on its own display-only events; deactivate flushes.
  const events = new EventLog(
    { addComment: async (id, text) => void (await getRealBackend()?.addComment(id, text)) },
    { log: (line) => output.info(line), now: () => Date.now(), background: true },
  );
  flushEvents = () => events.flush();
  // Consumers: human verbs (DispatchActions, bw-vayz.2); system events (bw-vayz.3): Launcher, Reconciler, verifyFinishedSession, MergeQueue, MergeWatch.
  // The session-end chain (bw-auda.3): verify a dispatched session's end, retrying a failed verify in the same
  // session first; vscode-free (src/dispatch/sessionEndChain.ts), wired here to config reads and notifications.
  // `terminals` and `sessionPermissionFlags` are declared further down; these thunks defer to them until actually
  // called, by which point activate() has finished wiring (the same pattern the rest of this function uses).
  // bw-dhns.1: a worktree whose own session is running now (its terminal, or any live Claude session with its id) is left
  // out. Verify runs it, and the merge queue again (bw-dhns.2).
  const compareOutside = async (issue: Issue) => {
    const worktree = issue.metadata?.git_worktree_path;
    return typeof worktree === 'string' && worktree.trim() !== ''
      ? outsideKit.outsideChanges({ ...outsidePlaces(), bead: issue.id, worktree, isLive: (bead, session) => terminals.isLive(bead) || claudeSessions.sessions().some((s) => s.sessionId === session) })
      : undefined;
  };
  const sessionEndChain = new SessionEndChain({
    backend: getRealBackend,
    root: () => beadsFolder()?.uri.fsPath,
    read: (key) => vscode.workspace.getConfiguration('beadweaver').get(key),
    verifyCommands,
    outsideChanges: compareOutside,
    onOutsideWrite: () => currentProjectSettings().onOutsideWrite,
    permissionFlags: (beadId, resume) => sessionPermissionFlags(beadId, resume),
    message: (id, text) => terminals.message(id, text),
    openTerminal: (id, command, cwd) => terminals.open(id, command, cwd),
    hasTranscript: transcriptOnDisk(),
    launchError: (id) => readLaunchError(beadweaverHome(), id),
    // bw-erbt: a plan bead's share of the week and window, fixed when its spend is recorded.
    planShare: async (tokens) => planShareOf(tokens, await planCapacityCost()),
    events,
    notify: {
      info: (m) => void vscode.window.showInformationMessage(m),
      warning: (m) => void vscode.window.showWarningMessage(m),
      error: (m) => void vscode.window.showErrorMessage(m),
    },
    requestRefresh: () => source.requestRefresh(),
    log: (line) => output.info(line),    // bw-xncg.2: this window's verify claim (a file under <beads dir>/bw-coord/, bw-akqa), refreshed at half the takeover time so a running verify never goes stale.
    verifyClaim: () => {
      const root = beadsFolder()?.uri.fsPath;
      return root ? { root, windowId: vscode.env.sessionId, refreshMs: verifyStartMs(readBeadweaver) / 2 } : undefined;
    },
    // bw-uvke.7: the Merge gate decides whether a verified bead waits at Ready to merge or is queued with no human.
    mergeGate: () => {
      const folder = beadsFolder()?.uri.fsPath;
      return folder ? mergeGateReader({ home: beadweaverHome(), name: projectName(folder), repoRoot: folder }, worktreeReviewer()) : undefined;
    },
    // bw-xrxu: a removed test no tests_touched entry matches goes to an independent read-only model before it fails test-integrity.
    judgeRemoval: () => worktreeRemovalJudge(),
    // bw-tfwx.10: handoff runs only the required validations with no passing result on the merged code.
    validationReuse,
    // bw-tfwx.11: a GitHub CI validation the gate requires is awaited with the bead Verifying; red goes back to the session.
    requiredCi: requiredCiForVerify,
    // bw-vbsy.4: folders the media rule allows beyond its built-in list.
    mediaFolders: () => currentProjectSettings().mediaFolders,
    // bw-dfsv.4: in Stealth, verify also checks the branch for anything that shows Beads or Beadweaver.
    stealth: () => {
      const repoRoot = beadsFolder()?.uri.fsPath;
      return repoRoot !== undefined && isStealth(beadweaverHome(), repoRoot);
    },
  });
  // A dispatched session ended: verify it (a no-op unless the bead is still dispatch-running).
  const verifySession = sessionEndChain.verifySession;
  /** `ended` is given when a session's own end triggers this (its exit, or undefined for a terminal end, is recorded first, bw-rdcs.18); a manual verify passes none and leaves the record alone. One session end per bead at a time (InFlightGuard inside the chain), whichever path starts it: the terminal exit, Hand back to system, the reconciler. */
  const endSession = sessionEndChain.endSession;
  // bw-aqmr: every dispatched session runs the plugin's command (Stealth: its variant), loaded from the extension's own
  // bundled plugin/; nothing in the repo or its bead branches can be missing or shadowed, so this checks the build only.
  const commandProblems = () => {
    const workspace = beadsFolder()?.uri.fsPath;
    if (!workspace) {
      return [];
    }
    const stealth = isStealth(beadweaverHome(), vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? workspace);
    return findPluginCommandProblems(path.join(context.extensionUri.fsPath, 'plugin'), stealth ? DISPATCH_STEALTH_COMMAND : DISPATCH_COMMAND, nodeCommandFs());
  };
  // Global-config preflight (bw-memb, clean-install.md section 5): read-only. Notices are logged once per distinct
  // finding; a signed-in result is remembered for this window so the probe runs once, a failure is probed again.
  const reportedConfigFindings = new Set<string>();
  let signedIn = false;
  let toolsFound = false;
  const globalConfigFindings = async (): Promise<ConfigFinding[]> => {
    const findings = detectConfigConflicts(
      { configDir: claudeConfigDir(), configDirOverridden: !!process.env.CLAUDE_CONFIG_DIR, managedDir: path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'ClaudeCode') },
      nodeCommandFs(),
    );
    // bw-thax.1: the one preflight. PATH is probed again until every tool has been found once; a Claude Code the
    // launcher resolves itself (a configured or scripted one) counts as present even when `claude` is not on PATH.
    const exe = await resolveClaudeExecutableAsync();
    let signedOut = false;
    if (!toolsFound) {
      const absent = (await probePrerequisites()).filter((p) => !(p === 'claude' && exe));
      setMissingPrerequisites(absent);
      toolsFound = absent.length === 0;
    }
    if (!signedIn) {
      if (exe) {
        const probe = await new Promise<string>((resolve) => {
          try {
            cp.execFile(exe, ['-p', 'Reply with OK', '--model', 'haiku'], { timeout: 60_000, windowsHide: true }, (_err, stdout, stderr) => resolve(`${stdout}\n${stderr}`));
          } catch {
            // Node 22 throws `spawn EINVAL` at once for a `.cmd` shim (the demos' scripted claude): no output, so no finding.
            resolve('');
          }
        });
        const f = signInFinding(probe);
        if (f) {
          signedOut = true;
        } else {
          signedIn = true;
        }
      }
    }
    const pre = preflightFinding({ missing: getMissingPrerequisites(), signedIn: signedOut ? false : undefined, verifyCommands: verifyCommands() });
    if (pre) {
      findings.push(pre);
    }
    for (const f of findings) {
      const key = `${f.code}:${f.file}`;
      if (!reportedConfigFindings.has(key)) {
        reportedConfigFindings.add(key);
        output.info(`[${f.severity}] ${f.message}`);
      }
    }
    return findings;
  };
  /** The handoff script shipped inside the extension, forward-slashed, for the launch prompt (bw-rdcs.16); undefined if not packaged. */
  // bw-czub: staged under globalStorage, not the versioned extension directory an update deletes under a live session.
  const shippedHandoffScript = (): string | undefined =>
    resolveHandoffScript(context.extensionUri.fsPath, stagedScriptsDir(context.globalStorageUri.fsPath));
  // bw-cjus: mirror on activate too, so a Reload Window after an update refreshes the copy before any launch.
  refreshStagedScripts(context.extensionUri.fsPath, context.globalStorageUri.fsPath);
  // A gasCity-backed bead's pending interaction (bw-hs8.15 AC2), polled: `pollCityAsks` (below, once
  // `requireRealBackend`/`gasCityConfig` exist) drives it on a timer. A Lite session asks in its own terminal
  // (bw-eptd.7), so these are the only asks the cockpit shows.
  const cityAskPoller = new GasCityAskPoller();
  /** Shaped to fit `AskPrompter`'s existing AskUserQuestion-form machinery (bw-kahf) unchanged: every Gas City
   * interaction, approval or question alike, is framed as one question with its own options -- a faithful
   * mapping (an approval already IS a question with options), not a repurposing of Lite's shell-prefix/session-grant
   * semantics, which never fire here since `toolName` is never a shell tool. */
  const cityAskToPendingAsk = (ask: ReturnType<GasCityAskPoller['pending']>[number]): PendingAsk => ({
    beadId: ask.beadId,
    sessionId: ask.sessionId,
    toolUseId: ask.interaction.requestId,
    toolName: 'AskUserQuestion',
    input: { questions: [{ question: ask.interaction.prompt, options: ask.interaction.options.map((o) => ({ label: o.label })) }] },
  });
  // Needs You and the ask notifications read Gas City's asks in the one interaction shape (bw-nqdy).
  const cityAsks: AskSource = {
    pending: () => cityAskPoller.pending().map(cityAskToPendingAsk),
    onDidChange: (cb) => cityAskPoller.onDidChange(cb),
  };
  /** The generated `--settings` file (bw-ymry), rewritten per launch outside the worktree; forward slashes for the command line. */
  const isolationSettingsFile = (boundary?: BoundarySettings): string => {
    // One file per store for a sandboxed session: another window's project must not overwrite it before it is read.
    const name = boundary ? `isolation-${createHash('sha1').update(JSON.stringify(boundary)).digest('hex').slice(0, 12)}.json` : 'isolation.json';
    const file = path.join(context.globalStorageUri.fsPath, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    // The user's own settings, read only for their `tui` renderer (bw-rxvd); a missing file carries nothing.
    let userSettings: string | undefined;
    try {
      userSettings = fs.readFileSync(path.join(claudeConfigDir(), 'settings.json'), 'utf8');
    } catch {
      userSettings = undefined;
    }
    fs.writeFileSync(file, isolationSettingsJson(os.homedir(), userSettings, boundary));
    return file.split(path.sep).join('/');
  };
  /** The extension's own plugin/, built from kit/ (bw-jhhv.1); undefined in a dev checkout that has not run the plugin build. */
  const pluginDir = (): string | undefined => shippedPluginDir(context.extensionUri.fsPath);
  /** The permission flags for a bead's interactive session (bw-tcpd: auto mode); it asks in its own terminal, so no ask config (bw-eptd.7). */
  // bw-dhns.7: the OS boundary, on Linux and WSL2.
  const boundaryProject = () => {
    const folder = beadsFolder()?.uri.fsPath;
    // bw-dhns.12: the write gate is staged with the dispatch scripts (at activation and every launch), so an update does
    // not take it from under a live session.
    const staged = path.join(stagedScriptsDir(context.globalStorageUri.fsPath), 'scripts', 'dispatch', 'write-gate.js');
    const writeGate = fs.existsSync(staged) ? staged : path.join(context.extensionUri.fsPath, 'scripts', 'dispatch', 'write-gate.js');
    return folder ? { beadsDir: outsideStoreDir(beadweaverHome(), folder) ?? path.join(folder, '.beads'), beadweaverHome: beadweaverHome(), hiddenPaths: currentProjectSettings().sandboxHiddenPaths, writeGate, off: currentProjectSettings().sessionBoundary === 'off' } : undefined;
  };
  const boundary = new LinuxBoundary(boundaryProject);
  // bw-dhns.6: and on Windows, with its own config folder for the confined sessions.
  const windowsBoundary = new WindowsBoundary(boundaryProject, {
    prepare: () => prepareWindows(beadweaverHome(), context.extensionUri.fsPath),
    shell: () => vscode.env.shell,
    carryTrust: (cwd, configDir) => carryTrust(cwd, claudeJsonPath(), path.join(configDir, '.claude.json')),
    run: (launcher, args) => void cp.execFile(launcher, args, { windowsHide: true }, () => {}),
    // bw-rjhq: the sign-in of the confined sessions happens before the first one starts, not inside it.
    signIn: {
      ask: async () => {
        const SIGN_IN = 'Sign in';
        const pick = await vscode.window.showInformationMessage(
          'Sign in to Claude Code for Beadweaver sessions',
          {
            modal: true,
            detail: `On Windows a bead's session can write only in its worktree, so Beadweaver's sessions keep a Claude Code sign-in of their own (${confinedConfigDir(beadweaverHome())}), separate from the user's. Beadweaver opens a terminal that runs Claude Code's sign-in, once for this computer; the bead starts when it is done. Cancel starts nothing.`,
          },
          SIGN_IN,
        );
        return pick === SIGN_IN;
      },
      open: (claude, env) => {
        const terminal = vscode.window.createTerminal({ name: 'Beadweaver: sign in to Claude Code', shellPath: claude, shellArgs: ['auth', 'login'], env, isTransient: true });
        terminal.show();
        const ended = new Promise<void>((resolve) => {
          const sub = vscode.window.onDidCloseTerminal((closed) => {
            if (closed === terminal) {
              sub.dispose();
              resolve();
            }
          });
        });
        return { ended, close: () => terminal.dispose() };
      },
    },
  });
  if (process.platform === 'win32') {
    useConfinedConfigDir(confinedConfigDir(beadweaverHome()));
    // A session resumed after a window reload needs the launcher ready; built already on a computer that has had one.
    if (fs.existsSync(path.join(beadweaverHome(), 'sandbox', 'git'))) {
      void windowsBoundary.unavailable();
    }
  }
  boundary.keepRelay();
  const relayTimer = setInterval(() => boundary.keepRelay(), 10_000);
  relayTimer.unref();
  context.subscriptions.push({
    dispose: () => {
      clearInterval(relayTimer);
      boundary.close();
    },
  });
  // `recorded`: what the launcher wrote for this start, which the snapshot may not show yet (bw-dhns.8).
  const sessionPermissionFlags = (beadId: string, resume = false, recorded?: string): string => {
    const bound = recorded ?? source.current().find((i) => i.id === beadId)?.metadata?.[META_SESSION_BOUNDARY];
    return liteSessionFlags({
      verifyCommands: verifyCommands(),
      handoffScript: shippedHandoffScript(),
      allowedCommands: allowedCommands(),
      isolationSettings: isolationSettingsFile(boundary.settings(isLinuxBoundary(bound), resume, beadId)),
      boundary: typeof bound === 'string' ? bound : undefined,
      pluginDir: pluginDir(),
      // The Close gate (bw-kcwr): read fresh at each launch, so editing it on the Gates page applies to the next session.
      agentClose: (() => {
        const folder = beadsFolder()?.uri.fsPath;
        return folder ? agentCloseReader({ home: beadweaverHome(), name: projectName(folder), repoRoot: folder })() : 'ask';
      })(),
    });
  };
  // Each pending ask raises one notification (the attention signal) and stands as a Needs You entry until answered or its
  // session is gone (bw-qjxw.2). Closing the notification answers nothing.
  const askUi: AskUi = {
    warn: (message, ...buttons) => vscode.window.showWarningMessage(message, ...buttons),
    info: (message) => void vscode.window.showInformationMessage(message),
    // bw-kahf: every question of an AskUserQuestion ask in one editor tab, not a quick pick per question.
    // bw-jmqz.6: a Scope ask (header Scope, the three fixed options) forks to the decision screen when a
    // real backend is available to read the bead and create its follow-up; otherwise it keeps the plain form.
    questionForm: (ask, questions) => {
      const backend = getRealBackend();
      return AskFormPanel.show(ask, questions, backend ? { backend, capacityCost: (issue) => (usesPlanCapacity(issue) ? planCapacityCost() : Promise.resolve(undefined)) } : undefined, (id) => resolveBead(store, id));
    },
    // bw-wubr: a permission ask's choices and session prefixes in the same tab, not a pick list and an input box.
    permissionForm: (ask, offer) => AskFormPanel.showPermission(ask, offer),
  };
  /**
   * `AskPrompter`'s single `answer` call (bw-hs8.15): a city ask is picked out of `cityAskPoller` by the picked option's
   * own label (the only shape a Gas City `respond` takes -- there is no free-text "deny", so a bare deny with no option
   * picked returns `false`, same as an ask no longer pending, and `AskPrompter` says so). The actual `POST .../respond`
   * runs in the background: `take` already removed it optimistically, and a failed respond is reported directly
   * rather than through `AskPrompter`'s synchronous contract, which has no room for an async failure.
   */
  const cityAskAnswerer: AskAnswerer = {
    answer: (beadId, toolUseId, decision) => {
      if (decision.behavior !== 'allow') {
        return false;
      }
      const answers = (decision.updatedInput as { answers?: Record<string, string> } | undefined)?.answers;
      const label = answers ? Object.values(answers)[0] : undefined;
      if (label === undefined) {
        return false;
      }
      const held = cityAskPoller.take(beadId, toolUseId);
      if (!held) {
        return false;
      }
      const config = gasCityConfig();
      if (!config) {
        return false;
      }
      void answerCityAsk(held, { action: label }, config, cityNameOf(config)).catch((err) => {
        void vscode.window.showErrorMessage(`${beadId}: could not send the answer to Gas City: ${err instanceof Error ? err.message : String(err)}`);
      });
      return true;
    },
  };
  const asker = new AskPrompter(cityAskAnswerer, askUi);
  const unsubscribeAsks = cityAsks.onDidChange(() => {
    asker.sync(cityAsks.pending());
    AskFormPanel.closeGone(cityAsks.pending());
  });
  context.subscriptions.push({ dispose: unsubscribeAsks }, { dispose: () => AskFormPanel.disposeAll() });
  const pendingAsk = (a: unknown, b?: unknown): PendingAsk | undefined => {
    const ref = typeof a === 'string' ? { beadId: a, toolUseId: String(b) } : (a as { ask?: { beadId: string; toolUseId: string } } | undefined)?.ask;
    if (ref) {
      return cityAsks.pending().find((p) => p.beadId === ref.beadId && p.toolUseId === ref.toolUseId);
    }
    // bw-cmmw: a graph bead (`BeadContext`) or a sidebar bead row carries only the bead's id: its oldest pending ask.
    const id = (a as { id?: unknown } | undefined)?.id;
    return typeof id === 'string' ? cityAsks.pending().find((p) => p.beadId === id) : undefined;
  };
  const withAsk = (act: (ask: PendingAsk) => Promise<void>) => async (a?: unknown, b?: unknown) => {
    const ask = pendingAsk(a, b);
    if (ask) {
      await act(ask);
    } else {
      void vscode.window.showInformationMessage(ASK_GONE);
    }
  };
  context.subscriptions.push(
    // bw-rdcs.18: a failed session's saved output, from its Needs You row (the row carries the path); nothing is guessed from the id.
    registerTimed('beadweaver.viewSessionLog', async (node?: { id?: string; sessionLog?: string }) => {
      // bw-cmmw: a graph bead or an All Issues row carries only the id; the model item records the same path.
      const log = node?.sessionLog ?? store.model?.items.find((i) => i.id === node?.id)?.sessionLog;
      if (!log || !fs.existsSync(log)) {
        void vscode.window.showInformationMessage(`No saved session output${node?.id ? ` for ${node.id}` : ''}${log ? ` (${log} is gone)` : ''}.`);
        return;
      }
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(log)), { preview: true });
    }),
    // bw-fgum: a failed verify's full-output log, from its Needs You row (the row carries the path).
    registerTimed('beadweaver.viewVerifyLog', async (node?: { id?: string; verifyLog?: string }) => {
      const log = node?.verifyLog ?? store.model?.items.find((i) => i.id === node?.id)?.verifyLog;
      if (!log || !fs.existsSync(log)) {
        void vscode.window.showInformationMessage(`No saved verify output${node?.id ? ` for ${node.id}` : ''}${log ? ` (${log} is gone)` : ''}.`);
        return;
      }
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(vscode.Uri.file(log)), { preview: true });
    }),
    // Timed (bw-pjwd.4): the form's view is 'askForm'; an ask that is gone shows its message at once and ends the sample failed.
    registerTimed(
      'beadweaver.answerAsk',
      answerAskCommand({
        latency: formLatency,
        pendingAsk,
        isOpen: (ask) => AskFormPanel.of(ask) !== undefined,
        respond: (ask) => asker.respond(ask),
        gone: (message) => void vscode.window.showInformationMessage(message),
      }),
    ),
    registerTimed('beadweaver.denyAsk', withAsk((ask) => asker.deny(ask))),
  );
  const INSTALL_COMMANDS = 'beadweaver.installCommands';
  const INSTALL_LABEL = 'Install Commands';
  /** Warn, offering to install the shipped command files when one is missing from the workspace. */
  const warnWithInstall = (message: string, problems: string[]) => {
    const offer = problems.some((p) => p.includes(' is missing: '));
    void vscode.window.showWarningMessage(message, ...(offer ? [INSTALL_LABEL] : [])).then((pick) => {
      if (pick === INSTALL_LABEL) {
        void vscode.commands.executeCommand(INSTALL_COMMANDS);
      }
    });
  };
  // Say so at startup, once, rather than only when the first launch is refused.
  const startupProblems = commandProblems();
  if (startupProblems.length > 0) {
    warnWithInstall(`Beadweaver commands may not run as shipped: ${startupProblems.join('; ')}`, startupProblems);
  }
  // bw-dfsv.1: how Beadweaver lives in this repo (Shared or Stealth) is the user's recorded choice, made on the setup page.
  const setupDeps = () => {
    const repoRoot = beadsFolder()?.uri.fsPath;
    return repoRoot
      ? { home: beadweaverHome(), repoRoot, syncKept: (remote: string) => keptSync.has(keptKey(repoRoot, remote)), onChosen: () => {
            void vscode.commands.executeCommand('setContext', MODE_CHOSEN_CONTEXT, true);
            // bw-yqgh: the save may just have created the store, outside the checkout where the file watcher looks: read it now, no reload.
            void source.invalidate();
            warnStealthSyncRemote();
          },
        }
      : undefined;
  };
  const markModeChosen = (): void => {
    const deps = setupDeps();
    void vscode.commands.executeCommand('setContext', MODE_CHOSEN_CONTEXT, deps ? repoMode(deps.home, deps.repoRoot).recorded : false);
  };
  markModeChosen();
  // bw-uang: a store that syncs to the code remote (Stealth or not) gets one notice, shared with a backup destination that is
  // that remote. Keep syncing is remembered per repo and remote; the notice informs and never refuses.
  const KEPT_SYNC_KEY = 'beadweaver.keptSyncRemotes';
  const keptSync: KeptChoices = {
    has: (k) => (context.globalState.get<string[]>(KEPT_SYNC_KEY) ?? []).includes(k),
    add: (k) => void context.globalState.update(KEPT_SYNC_KEY, [...new Set([...(context.globalState.get<string[]>(KEPT_SYNC_KEY) ?? []), k])]),
  };
  /** Set by the backup block below: backs up to a destination the user names, then stops the sync. */
  let moveSyncToBackup: (() => Promise<void>) | undefined;
  const showSyncNotice = (notice: SyncNotice, remote: string): void => {
    const repoRoot = beadsFolder()?.uri.fsPath;
    void vscode.window.showWarningMessage(notice.text, ...notice.choices).then((choice) => {
      if (choice === KEEP_SYNCING && repoRoot) {
        keepSyncing(repoRoot, remote, keptSync);
      } else if (choice === MOVE_TO_BACKUP) {
        void moveSyncToBackup?.();
      }
    });
  };
  const syncNoticeShown = new Set<string>();
  const warnStealthSyncRemote = (): void => {
    const deps = setupDeps();
    const notice = deps && syncNoticeForRepo(deps.home, deps.repoRoot, originUrlOf(deps.repoRoot), keptSync);
    const remote = deps && notice ? storeSyncRemote(deps.home, deps.repoRoot) : undefined;
    // Once per session while the user has not chosen; Keep syncing ends it for good.
    if (notice && remote && !syncNoticeShown.has(remote)) {
      syncNoticeShown.add(remote);
      showSyncNotice(notice, remote);
    }
  };
  // origin's URL is read once, off the host thread, before anything asks for it synchronously (bw-qmry).
  const primeOriginUrl = (): Promise<string | undefined> => {
    const root = beadsFolder()?.uri.fsPath;
    return root ? refreshOriginUrl(root) : Promise.resolve(undefined);
  };
  void primeOriginUrl();
  if (context.extensionMode !== vscode.ExtensionMode.Test) {
    void primeOriginUrl().then(warnStealthSyncRemote);
  }
  // bw-whwv: the tab is drawn at once from what needs no git; what git says (suggested mode, branches, identity) is read off the
  // host thread and posted to it afterwards (bw-dmyj's facts included). Timed from the command to the page being drawn.
  const openSetup = openSetupCommand({
    latency: formLatency,
    isOpen: () => SetupPage.current !== undefined,
    open: () => {
      const deps = setupDeps();
      if (!deps) {
        void vscode.window.showWarningMessage('Setup: open a folder first.');
        return false;
      }
      SetupPage.show({
        ...deps,
        gitDetails: () => readSetupGitDetails(deps.repoRoot),
        // bw-huzd: Change... saves the new store (the same command as Select Bead Repository...), then the page is shown again with fresh deps.
        changeStore: () => selectRepository(vscode.window, vscode.workspace, { home: beadweaverHome(), onSaved: rebind }),
        reopen: () => void vscode.commands.executeCommand('beadweaver.chooseSetup'),
      });
      return true;
    },
  });
  // First open of a repo with no recorded choice: show the page. Not under the extension-host tests, and a setting turns it off.
  const firstOpenDeps = setupDeps();
  if (
    firstOpenDeps &&
    context.extensionMode !== vscode.ExtensionMode.Test &&
    vscode.workspace.getConfiguration('beadweaver').get<boolean>('setup.promptOnOpen', true) &&
    fs.existsSync(path.join(firstOpenDeps.repoRoot, '.beads')) &&
    !repoMode(firstOpenDeps.home, firstOpenDeps.repoRoot).recorded
  ) {
    openSetup();
  }
  // The walkthrough opens once per machine, on first activation (bw-thax.5); it stays reachable from Welcome: Open Walkthrough….
  void openWalkthroughOnce({
    state: context.globalState,
    inTestHost: context.extensionMode === vscode.ExtensionMode.Test,
    run: (command, ...args) => vscode.commands.executeCommand(command, ...args),
  });
  const shellPids = {
    get: (id: string) => context.workspaceState.get<number>(`beadweaver.shellPid.${id}`),
    set: (id: string, pid: number | undefined) => void context.workspaceState.update(`beadweaver.shellPid.${id}`, pid),
  };
  // bw-vwjf: every session end is logged with its cause under globalStorage; the log prunes itself.
  const sessionEndLog = new SessionEndLog(nodeSessionEndLogFile(path.join(context.globalStorageUri.fsPath, SESSION_END_LOG_FILE)), undefined, (m) => output.appendLine(m));
  // bw-dhns.6: the Windows boundary wraps the line every bead session is typed as; on Linux, bw-dhns.12's seal does.
  const launchLine = (beadId: string, command: string, cwd: string | undefined): string => {
    const bound = source.current().find((i) => i.id === beadId)?.metadata?.[META_SESSION_BOUNDARY];
    const line = windowsBoundary.command(beadId, boundary.command(command, cwd, isLinuxBoundary(bound), bound === LINUX_BOUNDARY), cwd, bound === WINDOWS_BOUNDARY);
    if (line.includes(' --plan ') && !confinedSignedIn(beadweaverHome())) {
      void vscode.window
        .showInformationMessage(`${beadId}: sign in to Claude Code in its terminal. Sessions on Windows can write only in their worktree, and share one sign-in of their own.`, 'Show session')
        .then((pick) => (pick === undefined ? undefined : terminals.show(beadId)));
    }
    return line;
  };
  const terminals: SessionRegistry<vscode.Terminal> = new SessionRegistry(vscodeTerminalWindow, () => beadsFolder()?.uri.fsPath, shellPids, (end) => {
    void source
      .get()
      .then(
        (issues) => issues.find((i) => i.id === end.bead)?.metadata?.dispatch_session,
        () => undefined,
      )
      .then((session) => sessionEndLog.record({ ...end, session: typeof session === 'string' ? session : undefined }));
  }, launchLine);
  terminals.onSessionEnded((id) => windowsBoundary.closed(id));
  // A session ended (its terminal's command finished or closed): push its branch, then verify.
  terminals.onSessionEnded((id, exit, reason) => {
    // reason 'stopped' (bw-vbvr): the human's Stop verb already ended this session; endSession is a no-op for it.
    void endSession(id, { exit, reason });
  });
  // An interactive terminal session does not exit when it finishes: its handoff record is what is pushed and verified
  // (bw-zfkb.3). The session itself stays alive, hidden, until the bead lands or is set aside (bw-eptd.2).
  const endHandedOffTerminals = () =>
    void source.get().then(
      (issues) => {
        for (const i of issues) {
          if (terminals.isLive(i.id)) {
            const m = i.metadata ?? {};
            const str = (v: unknown) => (typeof v === 'string' ? v : undefined);
            if (terminals.handoffWritten(i.id, str(m[META_HANDOFF_AT]), str(m[META_DISPATCH_STARTED_AT]))) {
              void endSession(i.id, {});
            }
          }
        }
      },
      () => undefined,
    );
  context.subscriptions.push(source.onDidChange(endHandedOffTerminals));
  // After a window reload, `bead <id>` terminals persist; re-associate them (docs/design/lite-v0.md#session-persistence-across-reload-bw-bhmc3).
  void terminals.adopt();
  // One Launcher per workspace folder: its queue is what serializes launches.
  let shared: Launcher | undefined;
  const sharedLauncher = () => {
    const backend = getRealBackend();
    return (shared ??= backend ? new Launcher(backend, terminals, () => prefs().cap, () => {
        const problems = commandProblems();
        if (problems.some((p) => p.includes(' is missing: '))) {
          warnWithInstall(`Not launched: ${problems.join('; ')}`, problems);
        }
        return problems;
      }, () => sessionCommandOverride((key) => vscode.workspace.getConfiguration('beadweaver').get(key)), gitBeadWorkspaces(beadsFolder()?.uri.fsPath ?? '', () => outsideStoreDir(beadweaverHome(), beadsFolder()?.uri.fsPath ?? ''), () => isStealth(beadweaverHome(), beadsFolder()?.uri.fsPath ?? '')), undefined, sessionPermissionFlags, shippedHandoffScript, async () => {
      // bw-chny: before each dispatch, bd's effective store must be the declared one and openable
      const root = beadsFolder()?.uri.fsPath;
      if (root) {
        await checkStore(profileFor(root), withEnv(execBd, workspaceEnv(root, context.secrets)));
      }
    }, events, ensureWorktreeDependencies, () => prefs().pools ?? {}, () =>
      classifyBilling({ env: process.env, apiKeyHelper: claudeSettingsHaveApiKeyHelper(beadsFolder()?.uri.fsPath), reading: capacityStore.latest() }),
    globalConfigFindings, () => dispatchCommandName(beadweaverHome(), vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? ''), () => {
      const folder = beadsFolder()?.uri.fsPath;
      return folder ? launchHoldReader({ home: beadweaverHome(), name: projectName(folder), repoRoot: folder }) : undefined;
    }, (cwd) =>
      // bw-znky: a folder Claude Code does not trust would stop the session at its trust dialog; ask first, never trust silently.
      ensureFolderTrusted(cwd, claudeJsonPath(), async (dir) => {
        const TRUST = 'Trust this folder';
        const pick = await vscode.window.showWarningMessage(
          'Claude Code does not trust this folder yet',
          { modal: true, detail: `${dir}\n\nA bead session runs Claude Code with file and command access here. Trusting it records the folder in Claude Code's own settings (.claude.json). Cancel starts nothing.` },
          TRUST,
        );
        return pick === TRUST ? 'trust' : 'cancel';
      }), () => (shippedHandoffScript() === undefined
      ? HANDOFF_MISSING_MESSAGE
      // bw-jqva: a Stealth session's command lives only in the plugin; a removed install folder must not launch a broken session.
      : pluginMissingBlocker(isStealth(beadweaverHome(), beadsFolder()?.uri.fsPath ?? ''), pluginDir())), transcriptOnDisk(), () => verificationMissing(verifyCommands()),
      (bead, worktree, session, keep) => outsideKit.recordBaseline({ ...outsidePlaces(), bead, worktree, session, keep }), {
        // bw-dhns.7, bw-dhns.6: macOS has no boundary yet.
        off: () => currentProjectSettings().sessionBoundary === 'off',
        onUnavailable: () => currentProjectSettings().onNoBoundary,
        ...(process.platform === 'win32'
          ? { whyUnavailable: () => windowsBoundary.unavailable(), name: WINDOWS_BOUNDARY, carries: (override: string) => override.includes('{permissions}') && wrappable(override), signIn: () => windowsBoundary.signIn() }
          : { whyUnavailable: () => boundary.unavailable(), name: () => boundary.recordedName() }),
      }) : undefined);
  };
  // bw-dhns.1: where the baseline of each session looks and is kept.
  const outsidePlaces = () => ({ home: os.homedir(), claudeDir: claudeConfigDir(), beadweaverHome: beadweaverHome() });
  // The shared model every cockpit surface reads; it re-derives on a snapshot, a session or a settings change.
  // Claude Code's own session files say which sessions are alive and working; polled, since a status flip rewrites a file.
  const claudeSessions = new ClaudeSessionReader(nodeSessionFiles(claudeSessionsDir(), ...(process.platform === 'win32' ? [claudeSessionsDir(confinedConfigDir(beadweaverHome()))] : [])));
  claudeSessions.refresh();
  // bw-jaqs: which bead a launch that never wrote a status file belongs to.
  const startupWatch = new StartupWatch({ unstarted: () => claudeSessions.unstarted(), started: () => claudeSessions.sessions(), shells: () => terminals.shellPids(), parents: processTable });
  const claudePoll = setInterval(() => claudeSessions.refresh(), 2000);
  context.subscriptions.push({ dispose: () => clearInterval(claudePoll) });
  // Capacity (window/week rate-limit utilization, bw-hjrn.1): independent of any bead's session, via the Agent
  // SDK's experimental usage control request. A never-yielding streaming-input generator opens the Query without
  // ever sending a turn (no tokens spent, no transcript written) purely to reach that control method.
  const CAPACITY_POLL_MS = 2 * 60 * 1000;
  async function* noCapacityProbeInput(): AsyncGenerator<SDKUserMessage> {
    await new Promise<never>(() => {});
  }
  // A test or recorded demo can set the reading instead (bw-tgnf, BW_DEMO_CAPACITY): same store, same meters.
  // A set reading costs nothing to re-read, so it is polled every second, for a stepped file's next step to show on time.
  const DEMO_CAPACITY_POLL_MS = 1000;
  // Resolved once, by the live source only: a demo source never spawns claude, so it never reports it missing (bw-hjrn.15).
  let claudeNotFound = false;
  const capacity = capacitySourceFromEnv(
    process.env,
    () => {
      // The PATH search is an async child process (bw-qmry): resolved at the first probe, then kept, so activation never waits on it.
      let live: Promise<CapacitySource> | undefined;
      return async () => {
        live ??= resolveClaudeExecutableAsync().then((claudePath) => {
          claudeNotFound = claudePath === undefined;
          return liveCapacitySource(makeCapacityQueryOpener(noCapacityProbeInput, context.extensionUri.fsPath, claudePath));
        });
        return (await live)();
      };
    },
    (file) => fs.readFileSync(file, 'utf8'),
    undefined,
    (message) => output.appendLine(message),
  );
  // About 8 days of readings, kept across reloads (bw-hjrn.8); a set (demo) source gets none, so a take never writes the real file.
  const capacityHistory = capacityHistoryFor(capacity, () =>
    new CapacityHistory(nodeCapacityHistoryFile(path.join(context.globalStorageUri.fsPath, CAPACITY_HISTORY_FILE)), undefined, (message) => output.appendLine(message)),
  );
  // The last learned capacity rate (bw-erbt), beside the history. Unlike the history it is read in a demo too, so a take gets its figure from a seeded kept rate.
  const keptRateStore = fileKeptRateStore(path.join(context.globalStorageUri.fsPath, KEPT_RATE_FILE));
  /** The week's and window's rate now: learned from the readings when they give one (and kept), else the kept one. */
  const planCapacityCost = async (): Promise<CapacityCost> => {
    let learned: CapacityCost | undefined;
    try {
      const readings = capacityHistory?.readings();
      learned = readings ? capacityCostOf(readings, beadRunsOf(await requireRealBackend().list())) : undefined;
    } catch {
      learned = undefined;
    }
    return resolveCapacityCost(learned, keptRateStore);
  };
  const capacityStore = new CapacityStore(capacity.source, capacityHistory, () => (claudeNotFound ? 'claude-not-found' : undefined));
  // The capacity reading changed, not the beads: redraw from the cached snapshot, no bd read (same as the stall monitor).
  // Persistent alerts (bw-cbxp, docs/design/notifications.md): error notifications that stay until dismissed, one per occurrence.
  const persistentAlerts = new PersistentAlerts({
    showError: (message, ...buttons) => vscode.window.showErrorMessage(message, ...buttons),
    showInfo: (message) => void vscode.window.showInformationMessage(message),
  });
  const syncCapacityAlert = (): void => {
    const reading = capacityStore.latest();
    const apiMode = classifyBilling({ env: process.env, apiKeyHelper: claudeSettingsHaveApiKeyHelper(beadsFolder()?.uri.fsPath), reading }) === 'api';
    const warning = capacityWarning(capacityOutlook(reading, prefs().capacityReserve ?? DEFAULT_CAPACITY_RESERVE, Date.now()));
    persistentAlerts.sync(CAPACITY_ALERT_KEY, capacityAlert(warning, apiMode, () => void vscode.commands.executeCommand(STATUS_CLICK_COMMAND)));
  };
  const refreshCapacity = () =>
    void capacityStore.refresh().then(() => {
      source.notify();
      syncCapacityAlert();
    });
  refreshCapacity();
  const capacityPoll = setInterval(refreshCapacity, capacity.demo ? DEMO_CAPACITY_POLL_MS : CAPACITY_POLL_MS);
  context.subscriptions.push({ dispose: () => clearInterval(capacityPoll) });
  // Tool-version gap (bw-jhhv.4): how far origin/main has moved past the commit `npm run promote` last
  // installed, read from ~/.beadweaver/tool.json via a couple of `git rev-list` calls. Independent of any
  // bead's session, so it is polled the same way capacity is, off the current workspace's repo root.
  const TOOL_VERSION_POLL_MS = 5 * 60 * 1000;
  let toolVersionGap: ToolVersionGap | undefined;
  // The warning is about the installed tool, so only an installed (Production) build raises it (bw-cajp); the status bar's own gap text is unchanged.
  const toolGapNotifier = new ToolGapNotifier(context.extensionMode === vscode.ExtensionMode.Production);
  let toolVersionReading = false;
  const refreshToolVersion = async (): Promise<void> => {
    if (toolVersionReading) {
      return; // one read at a time: a slow git must not stack polls behind it (bw-qmry)
    }
    toolVersionReading = true;
    void primeOriginUrl(); // keeps the remote's memoised URL fresh on the same slow timer
    const root = beadsFolder()?.uri.fsPath; // only where the Promote terminal opens; the gap itself reads the checkout tool.json names (bw-ywkp)
    try {
      toolVersionGap = await readToolVersionGap();
    } finally {
      toolVersionReading = false;
    }
    const escalation = toolGapNotifier.next(toolVersionGap);
    if (escalation) {
      void vscode.window.showWarningMessage(escalation.message, escalation.action).then((pick) => {
        if (pick === escalation.action) {
          const terminal = vscode.window.createTerminal({ name: 'Promote', cwd: root });
          terminal.show();
          terminal.sendText('npm run promote');
        }
      });
    }
    source.notify();
  };
  void refreshToolVersion();
  const toolVersionPoll = setInterval(() => void refreshToolVersion(), TOOL_VERSION_POLL_MS);
  context.subscriptions.push({ dispose: () => clearInterval(toolVersionPoll) });
  // The human's main behind what landed (bw-mjzh.8, design 4.6): the queue never touches the human's main, so it is
  // read against the integration ref on a short poll -- local refs only, never a fetch -- and shown in the status bar.
  const LOCAL_MAIN_POLL_MS = 30 * 1000;
  let localMainBehind: LocalMainBehind | undefined;
  const refreshLocalMain = async (): Promise<void> => {
    const root = beadsFolder()?.uri.fsPath;
    const next = root ? await readLocalMainBehind(gitLocalMainGit(runGit, root, await resolveMainRefAsync(root)),(m) => output.appendLine(m)) : undefined;
    if (JSON.stringify(next) !== JSON.stringify(localMainBehind)) {
      localMainBehind = next;
      source.notify();
    }
  };
  void refreshLocalMain();
  // The merge queue's target branch failing (bw-ycay): a persistent alert from GitHub's checks on the head the queue last landed
  // (gh, once per head: no call while idle) and from an open Red main bead at that head. Head and beads are read from memory/local refs.
  const targetBranchWatch = new TargetBranchWatch(
    {
      branch: () => {
        const root = beadsFolder()?.uri.fsPath;
        return root ? resolveMainRefAsync(root) : undefined;
      },
      head: async (branch) => {
        const root = beadsFolder()?.uri.fsPath;
        return root ? gitLocalMainGit(runGit, root, branch).landedTip() : undefined;
      },
      issues: () => source.get(),
    },
    new TargetBranchChecks(
      (() => {
        const root = beadsFolder()?.uri.fsPath;
        return root && !landsLocally(root) ? ghChecksHost(() => root) : undefined;
      })(),
    ),
    persistentAlerts,
    {
      openChecks: (head) => {
        // `gh browse <sha>` opens the commit's page, where its checks are: the same gh the checks were read with.
        const root = beadsFolder()?.uri.fsPath ?? '.';
        void runCommand('gh', ['browse', head], root).then((r) => {
          if (r.code !== 0) {
            void vscode.window.showInformationMessage(`Could not open GitHub's checks for ${head.slice(0, 12)}: ${r.stderr || `gh exit ${r.code}`}`);
          }
        });
      },
      openBead: (id) => void vscode.commands.executeCommand('beadweaver.openBead', id),
    },
  );
  const syncTargetBranch = (): void =>
    void targetBranchWatch.sync().catch((e) => output.appendLine(`[target-branch] check failed: ${e instanceof Error ? e.message : String(e)}`));
  syncTargetBranch();
  const targetBranchPoll = setInterval(syncTargetBranch, LOCAL_MAIN_POLL_MS);
  context.subscriptions.push({ dispose: () => clearInterval(targetBranchPoll) }, source.onDidChange(syncTargetBranch));
  // bw-yqxu: the land path never moves the user's main, so after each land the user is told once if it is behind, and what blocks Update main.
  const raiseMainBehindNotice = async (): Promise<void> => {
    try {
      const root = beadsFolder()?.uri.fsPath;
      if (!root) {
        return;
      }
      const notice = await noticeAfterLand(gitLocalMainGit(runGit, root, await resolveMainRefAsync(root)),(m) => output.appendLine(m));
      await refreshLocalMain();
      if (notice && (await vscode.window.showWarningMessage(notice.message, notice.action)) === notice.action) {
        await vscode.commands.executeCommand('beadweaver.updateMain');
      }
    } catch (e) {
      output.appendLine(`[main-behind] notice after land failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  // The integration ref (bw-mjzh.1, docs/design/main-authority.md 4.2): created at activation, the one fetch of origin
  // main when it is missing. Best effort -- an unreachable origin leaves it for the first read to retry.
  const landedRoot = beadsFolder()?.uri.fsPath;
  if (landedRoot) {
    // Then the catch-up (design 4.4), once: an origin that moved while no window was open is caught up here, not on a read.
    // bw-aakf: a repo that lands locally (Stealth) reads and fetches nothing from origin, whose copy of the target may not exist.
    const localOnly = landsLocally(landedRoot);
    void resolveMainRefAsync(landedRoot)
      .then(async (main): Promise<CatchUp> => {
        await bootstrapLandedRef(runGit, landedRoot, main, { localOnly });
        return localOnly ? { kind: 'local-landing' } : catchUpLandedRef(runGit, landedRoot, main);
      })
      .then((c) => output.appendLine(`[landed-ref] catch-up at activation: ${describeCatchUp(c)}`))
      .then(() => refreshLocalMain())
      .catch((e) => output.appendLine(`[landed-ref] bootstrap or catch-up failed: ${e instanceof Error ? e.message : String(e)}`));
  }
  const localMainPoll = setInterval(() => void refreshLocalMain(), LOCAL_MAIN_POLL_MS);
  context.subscriptions.push({ dispose: () => clearInterval(localMainPoll) });
  // Metric breaches (bw-mqwq, epic bw-zttx): `<home>/metrics/breaches.json`, written by `npm run metrics`
  // once a threshold is configured (scripts/metrics/alerts.js). Independent of any bead's session, so it is
  // polled the same way the tool-version gap is, off BEADWEAVER_HOME rather than the workspace's repo root.
  const METRICS_POLL_MS = 5 * 60 * 1000;
  let metricBreaches: BreachesFile | undefined;
  const refreshMetricBreaches = () => {
    metricBreaches = readBreaches();
    source.notify();
  };
  refreshMetricBreaches();
  const metricsPoll = setInterval(refreshMetricBreaches, METRICS_POLL_MS);
  context.subscriptions.push({ dispose: () => clearInterval(metricsPoll) });
  // Guard friction (bw-vzgs.8): the guard report and the friction dry run, in the background at most once per
  // 24 h (gated on <home>/metrics/last-run.json, so a reload or a second window does not rerun it); checked
  // hourly so a long-lived window still picks up the next day's run. Its alert is a Needs you row.
  const GUARD_FRICTION_CHECK_MS = 60 * 60 * 1000;
  const guardFrictionDeps = (): GuardFrictionDeps | undefined => {
    const workspace = beadsFolder()?.uri.fsPath;
    return workspace ? { home: beadweaverHome(), workspace, now: () => Date.now(), run: nodeScriptRunner } : undefined;
  };
  let guardFrictionAlert: GuardFrictionAlert | undefined = frictionAlert(readLastRun(beadweaverHome()));
  let guardFrictionRunning = false;
  const checkGuardFriction = async () => {
    const deps = guardFrictionDeps();
    if (!deps || guardFrictionRunning) {
      return;
    }
    guardFrictionRunning = true;
    try {
      guardFrictionAlert = frictionAlert(await runIfDue(deps));
      source.notify();
    } catch (err) {
      output.appendLine(`guard friction: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      guardFrictionRunning = false;
    }
  };
  // Demo media pruning (bw-vbsy.3): folders under .beads/bw-media/ older than beadweaver.demoMedia.maxAgeDays go, at
  // activation and at most once a day (globalState stamp, so a reload does not rerun it); a bead still in the model
  // (open, running, waiting) is kept. Unset or 0 removes nothing. Each pruned bead is journaled.
  const DEMO_PRUNE_KEY = 'beadweaver.demoMedia.lastPruneAt';
  const DEMO_PRUNE_EVERY_MS = 24 * 60 * 60 * 1000;
  const pruneDemoMediaIfDue = () => {
    const root = beadsFolder()?.uri.fsPath;
    const maxAgeDays = vscode.workspace.getConfiguration('beadweaver').get<number>('demoMedia.maxAgeDays');
    const now = Date.now();
    if (!root || !maxAgeDays || maxAgeDays <= 0 || !store.model || now - context.globalState.get<number>(DEMO_PRUNE_KEY, 0) < DEMO_PRUNE_EVERY_MS) {
      return;
    }
    try {
      const live = new Set(store.model.items.map((i) => i.id));
      const removed = pruneDemoMedia(root, { maxAgeDays, now, isLive: (id) => live.has(id) });
      void context.globalState.update(DEMO_PRUNE_KEY, now);
      for (const id of removed) {
        appendLocalEvent(root, id, prunedEventText(maxAgeDays, new Date(now).toISOString()));
      }
      if (removed.length > 0) {
        output.appendLine(`[demo-media] removed media older than ${maxAgeDays} days for ${removed.join(', ')}`);
      }
    } catch (err) {
      output.appendLine(`[demo-media] prune failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  void checkGuardFriction();
  const guardFrictionPoll = setInterval(() => void checkGuardFriction(), GUARD_FRICTION_CHECK_MS);
  context.subscriptions.push({ dispose: () => clearInterval(guardFrictionPoll) });
  const stallMonitor = new StallMonitor({
    now: () => Date.now(),
    stallAfterMinutes: stallMinutes,
    listRunning: async () => {
      const backend = getBackend();
      return backend ? listRunning(backend) : [];
    },
    worktreeActivityMs,
    // The stalled set or a runaway alert changed, not the beads: redraw from the snapshot, no read.
    onChange: () => source.notify(),
    setInterval: (fn, ms) => setInterval(fn, ms),
    clearInterval: (h) => clearInterval(h as NodeJS.Timeout),
    // Runaway alerts (bw-jbnb.8): live spend and commits, on the same tick -- no watcher of their own.
    spendAlertUsd,
    // bw-stxq.6: the alert is a multiple of what similar beads cost; spendAlertUsd is the ceiling for real money.
    expectedUsd: async (issue) => {
      const baseline = peerBaselineOf(await source.getAll(), issue.issueType, undefined, issue.id);
      return baseline.judged ? baseline.medianUsd : undefined;
    },
    // bw-stxq.4: one alert when a running bead's calls cross into extra usage (real money at API rates).
    extraUsageUsd: async (issue) =>
      extraUsageOfIssue(issue, capacityHistory?.readings(), whyReadsOf(issue, claudeConfigDir(), beadsFolder()?.uri.fsPath, transcriptFs, (text) => readCostTimeline(text)).costTimelines)?.shownUsd,
    runawayMultiple,
    runawayFloorUsd,
    noCommitMinutes,
    transcriptStat,
    // bw-fwqk: a session waiting at its prompt is Needs you · Question (R8), not Stalled.
    sessionWaiting: (issue) => attributeSessions(claudeSessions.sessions(), [issue], undefined, (s) => sessionAskedFromDisk(s)).waiting.has(issue.id),
    readTranscript,
    branchTipMs,
  });
  stallMonitor.start();
  context.subscriptions.push(
    registerTimed('beadweaver.dismissRunawayBead', (arg?: Parameters<typeof idOf>[0]) => {
      const id = idOf(arg);
      if (id) {
        stallMonitor.dismiss(id);
      }
    }),
  );
  const sessionActivityWatcher = new SessionActivityWatcher(
    { readFileSync: (p) => fs.readFileSync(p, 'utf8'), watchFile: (p, cb) => fs.watchFile(p, { interval: 1000 }, cb), unwatchFile: (p) => fs.unwatchFile(p) },
    { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h as NodeJS.Timeout) },
  );
  context.subscriptions.push({ dispose: () => sessionActivityWatcher.dispose() });
  // Session events (bw-sheg): the store feeds it each refresh; the timer notices a session that just stops writing.
  // Quiet uses the stall setting's threshold, so "quiet" and "stalled" mean the same minutes.
  const sessionEvents = new SessionEventTracker({
    events,
    quietAfterMinutes: stallMinutes,
    pendingAsks: () => new Set(cityAsks.pending().map((a) => a.beadId)),
    capacity: () => capacityStore.latest(),
  });
  const sessionEventsTick = setInterval(() => void sessionEvents.tick(Date.now()), CHECK_EVERY_MS);
  context.subscriptions.push({ dispose: () => clearInterval(sessionEventsTick) });
  // bw-hs8.13: this machine's Gas City config, read fresh at each call (the setting can change without
  // a restart); undefined, never thrown, when it is not configured -- every caller below turns that into
  // its own refusal message rather than an exception. Shared by sling/cancel/abandon (below) and, since
  // bw-hs8.14, the dispatch snapshot's city feed: a bead launched on gasCity keeps finishing there even
  // after beadweaver.backend is switched back to lite (bw-hs8.6), so this is never gated on the current
  // backend choice, only on whether beadweaver.gasCity.* is actually set.
  const gasCityConfig = (): CityConfig | undefined => {
    try {
      return cityConfigFromSettings((key) => vscode.workspace.getConfiguration('beadweaver').get(key));
    } catch (err) {
      if (err instanceof CityNotConfiguredError) {
        return undefined;
      }
      throw err;
    }
  };
  // bw-hs8.14: CityStore.status()/reachable(), read fresh at each refresh through the same gasCityConfig.
  const cityStatus = (): Promise<readonly Issue[]> | undefined => {
    const config = gasCityConfig();
    return config && new CityStore(config, execWsl).status();
  };
  const cityReachable = (): Promise<boolean> | undefined => {
    const config = gasCityConfig();
    return config && new CityStore(config, execWsl).reachable();
  };
  // Where the return copy (cityBridge.ts's returnHandoff) writes `U`: resolved lazily on each call, since
  // the real backend can come and go with the open workspace.
  const cityUser = {
    show: async (id: string) => {
      const backend = getBackend();
      if (!backend) {
        throw new Error('no bead store is open');
      }
      return backend.show(id);
    },
    setMetadata: async (id: string, key: string, value: string) => {
      const backend = getBackend();
      if (!backend) {
        throw new Error('no bead store is open');
      }
      await backend.setMetadata(id, key, value);
    },
  };
  // The reconciler is built after the store (it needs the store's change events); the store reads its offers through this.
  let mergeController: MergeQueueController | undefined;
  // bw-szyr.2: one budget for session starts, verify runs and merge reruns, against the host's own measured headroom.
  const admission = new Admission({ lagMs: () => eventLoop?.recentLagMs(), bdLatenciesMs: recentBdLatencies });
  let agentRunsDir: string | undefined;
  let agentRunsDirFor: string | undefined;
  const store = new DispatchStore(
    source,
    terminals,
    prefs,
    Date.now,
    claudeSessions,
    () => new Set(stallMonitor.stalled()),
    undefined,
    () => mergeController?.offers() ?? new Set(),
    () => capacityStore.latest(),
    cityStatus,
    cityReachable,
    cityUser,
    () => sessionEndChain.inFlightIds(),
    sessionActivityWatcher,
    (id) => getBackend()?.comments(id) ?? Promise.resolve([]),
    sessionEvents,
    () => stallMonitor.runaway(),
    () => capacityStore.unavailable(),
    () => {
      const folder = beadsFolder();
      return folder ? liveTestProgress({ cwd: folder.uri.fsPath }) : new Map();
    },
    transcriptOnDisk(),
    () => admission.isWaiting(),
    () => capacityStore.history(),
    async () => {
      const folder = beadsFolder();
      const dir = folder ? await runsDir(folder.uri.fsPath).catch(() => undefined) : undefined;
      return dir ? liveRunStepWords(await listRuns(dir), Date.now()) : new Map();
    },
    () => {
      // The agent's own runs going, by bead (bw-dnek): the run directory is resolved once (a git call) and then read synchronously.
      const folder = beadsFolder()?.uri.fsPath;
      if (folder && agentRunsDirFor !== folder) {
        agentRunsDirFor = folder;
        agentRunsDir = undefined;
        void runsDir(folder).then((d) => (agentRunsDir = d), () => undefined);
      }
      return liveAgentRuns(agentRunsDir);
    },
    () => startupWatch.current(),
  );
  // bw-szyr.2: the queued rows say "waiting for headroom" the moment admission starts or stops holding starts back.
  context.subscriptions.push(admission.onWaitingChange(() => void store.refresh('headroom changed')));
  context.subscriptions.push(stateChanged, source.onDidChange(() => stateChanged.fire()), store.onDidChange(() => stateChanged.fire()));
  // Pending actions (bw-tjvp): the shared host-side registry behind "Slinging…"/"Merging…"/"Verifying…" on
  // every tree and webview; resolved against the model's own state on every refresh (AC4) -- never a timer.
  const pendingActions = new PendingActions(events);
  // bw-gyke.5: an action the window reload interrupted (a journal that ends in a request) is pending again; the first
  // model refresh then resolves it against the bead's own state like any other.
  const journalRoot = beadsFolder()?.uri.fsPath;
  if (journalRoot) {
    pendingActions.restore(openActionsInJournal(journalRoot));
  }
  catalogueLatency = new CatalogueLatency(actionLatency, (id) => pendingActions.get(id)?.action, undefined, new Set(ACTION_CATALOGUE.filter((e) => !e.withId).map((e) => e.command)));
  setCatalogueLatency(catalogueLatency);
  // A pending Start also moves the bead to Working in the store's own model (bw-gyke.1), so it resolves against the state the bead store shows.
  store.attachPending(pendingActions);
  context.subscriptions.push(store.onDidChange(() => pendingActions.resolveAgainst((id, action) => store.observedState(id, action))));
  // Merge and Verify now have a completed mark: the model refresh that resolves their pending mark (bw-pjwd.8).
  context.subscriptions.push(store.onDidChange(() => catalogueLatency?.snapshot()));
  // The next snapshot is what confirms or contradicts what a view showed of a state action (bw-pjwd.5); an unreadable one says nothing.
  context.subscriptions.push(store.onDidChange(pruneDemoMediaIfDue));
  context.subscriptions.push(store.onDidChange(() => (store.model ? stateLatency.snapshot(modelReader(store.model.items), store.modelReadStartedAt) : undefined)));
  // Connect's enablement (webview menus, bw-mzcx): the ids whose session is already shown, as a global context key.
  bindSessionShown(store, (key, value) => void vscode.commands.executeCommand('setContext', key, value));
  // Resolve Label Conflict…/Confirm Merged…/Answer-Deny Session's Ask (webview menus, bw-eazq.2): the same
  // global-context-key mechanism, for the three conditions orthogonal to `DispatchState`.
  bindLabelConflict(store, (key, value) => void vscode.commands.executeCommand('setContext', key, value));
  bindMergedUnverified(store, (key, value) => void vscode.commands.executeCommand('setContext', key, value));
  bindAsking(cityAsks, (key, value) => void vscode.commands.executeCommand('setContext', key, value));
  // Bring a bead's labels and status in line with its durable facts when an event was missed (docs/design/conventions.md#reconcile-lite).
  // Started after adopt() and the first claudeSessions.refresh(): the first pass is the first sighting, so nothing acts within the grace of activation.
  // The merge queue is built later (it needs the bead backend helpers below); the reconciler reaches it through this.
  mergeController = new MergeQueueController({
    backend: () => getRealBackend(),
    onDidChange: (listener) => store.onDidChange(listener),
    requestRefresh: () => source.requestRefresh(),
    clock: () => Date.now(),
    pollMs: CHECK_EVERY_MS,
    ports: {
    list: () => source.getAll(),
    live: (issues) => liveSessionIds(terminals.liveSessions(), attributeSessions(claudeSessions.sessions(), issues).live),
    // bw-eptd.3: R8 moves a bead to Waiting on you while its live session waits at its prompt, and back on its next turn.
    // bw-cbqz.4: `stopped` (idle for the whole grace) is what lets R8b move a merge-fix session that ended its turn with no handoff.
    sessionStatus: (issues) => attributeSessions(claudeSessions.sessions(), issues, { now: Date.now() }, (s) => sessionAskedFromDisk(s)),
    lastReply: (issue) => {
      const worktree = issue.metadata?.git_worktree_path;
      const session = issue.metadata?.dispatch_session;
      if (typeof worktree !== 'string' || typeof session !== 'string' || worktree === '' || session === '') {
        return undefined;
      }
      try {
        // The tail only (bw-szyr.4): the last reply is in the last rows, and a transcript can be 100 MB.
        return fromTail(transcriptPath(claudeConfigDir(), worktree, session), lastAssistantText);
      } catch {
        return undefined;
      }
    },
    isInFlight: (id) => sessionEndChain.isInFlight(id),
    endSession,
    setStatus: async (id, status) => void (await getRealBackend()?.setStatus(id, status)),
    appendNotes: async (id, text) => void (await getRealBackend()?.appendNotes(id, text)),
    log: (line) => output.info(line),
    now: () => Date.now(),
    graceMs: reconcileGraceMs,
    windowId: () => vscode.env.sessionId,
    verifyStartMs: () => verifyStartMs(readBeadweaver),
    verifyClaim: (id) => {
      const root = beadsFolder()?.uri.fsPath;
      return root ? readVerifyClaim(root, id) : undefined;
    },
    events,
    // The offer set moved (a bead ended without a handoff, or stopped being offered): re-derive so Needs You shows it.
    onOffersChanged: () => void store.refresh(),
    // bw-eptd.9: un-parks a dispatch-parked bead once main moves on from the sha it was parked against.
    mainSha: () => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').mainSha(),
    },
  });
  context.subscriptions.push(mergeController);
  mergeController.start();
  const requireLauncher = (): Launcher => {
    const l = sharedLauncher();
    if (!l) {
      throw new Error('No folder is open');
    }
    return l;
  };
  // bw-hs8.6: the backend chosen right now, stamped on a bead the moment it is slung -- it finishes there even if
  // Switch changes beadweaver.backend before this session ends. Never touched by relaunch/resume/startQueued: those
  // act on a bead that already carries its own record.
  const stampLaunchBackend = async (id: string): Promise<void> => {
    const backend = getRealBackend();
    if (backend) {
      await backend.setMetadata(id, META_DISPATCH_BACKEND, currentBackend((key) => vscode.workspace.getConfiguration('beadweaver').get(key))).catch(() => undefined);
    }
  };
  // bw-hs8.12: construction only -- builds this machine's Gas City config from beadweaver.gasCity.* in
  // production code (not only in tests). `gasCityConfig` above is the same construction, reused by
  // sling/cancel/abandon (bw-hs8.13) and the dispatch snapshot's city feed (bw-hs8.14); this call is
  // only the one-time activation log, so a misconfigured setting is visible without having to sling a bead.
  if (currentBackend((key) => vscode.workspace.getConfiguration('beadweaver').get(key)) === 'gasCity') {
    try {
      const config = cityConfigFromSettings((key) => vscode.workspace.getConfiguration('beadweaver').get(key));
      output.info(`Gas City configured: ${config.path} (supervisor ${supervisorUrl(config)})`);
    } catch (err) {
      if (err instanceof CityNotConfiguredError) {
        output.info(err.message);
      } else {
        throw err;
      }
    }
  }
  // `gc sling`'s target (agent, or rig/agent); beadweaver.gasCity.agent, default 'worker' (gas-lifecycle.md's
  // own demo target -- a rig-scoped agent like the Beadweaver pack's bw-worker needs 'rig/bw-worker' here).
  const gasCityAgent = (): string => {
    const raw = vscode.workspace.getConfiguration('beadweaver').get('gasCity.agent');
    return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : 'worker';
  };
  const gasCityBridgeDeps = (config: CityConfig): BridgeDeps => ({
    city: createGasCityWriter(config, execWsl),
    user: {
      show: (id) => requireRealBackend().show(id),
      setMetadata: (id, key, value) => requireRealBackend().setMetadata(id, key, value),
    },
    session: createGasCitySessionController(config, cityNameOf(config)),
  });
  /**
   * Sling to the city (bw-hs8.13): `not-ready` (no sling attempted) when the setting is missing;
   * `store-unsafe` wraps whatever `gasCitySling`/`slingToCity` threw (a `BackendError` from the
   * writer, or the read-back mismatch check). `routeByBackend` (below) is what actually decides
   * whether a launch reaches this at all.
   */
  const gasCitySlingAction = async (id: string): Promise<LaunchResult> => {
    // bw-hs8.17: refuses by name (the setting, or "start WSL and its supervisor / switch backend")
    // before ever attempting gasCitySling, rather than only finding out from whatever create/sling throws.
    const gate = await gasCitySlingGate(gasCityConfig(), (config) => new CityStore(config, execWsl).status().then(() => true));
    if (!gate.ok) {
      return { launched: false, reason: 'not-ready', message: gate.message };
    }
    const backend = requireRealBackend();
    try {
      await gasCitySling(id, gasCityAgent(), { ...gasCityBridgeDeps(gate.config), backend });
      return { launched: true };
    } catch (err) {
      return { launched: false, reason: 'store-unsafe', message: err instanceof Error ? err.message : String(err) };
    }
  };
  /** Cancel on a city-backed bead (bw-hs8.13 AC3): `gasCityCancel` (cityBridge.ts) does the real work; this only supplies its deps. */
  const gasCityStopAction = async (id: string, u: Issue): Promise<StopBeadResult> => {
    const config = gasCityConfig();
    if (!config) {
      return { stopped: false, reason: 'no-session', message: `${id}'s Gas City is not configured` };
    }
    return gasCityCancel(u, gasCityBridgeDeps(config));
  };
  /**
   * Abandon (bw-hs8.13, Set aside… call site in actions.ts): a no-op for a Lite bead (not
   * gas-city-backed) -- `gasCityAbandon` itself covers "no C" and "C already closed".
   */
  const gasCityAbandonFor = async (id: string): Promise<void> => {
    const config = gasCityConfig();
    if (!config) {
      return;
    }
    const u = await requireRealBackend().show(id);
    if (beadBackend(u.metadata) !== 'gasCity') {
      return;
    }
    await gasCityAbandon(u, gasCityBridgeDeps(config));
  };
  const launcher: ActionsLauncher = {
    launch: async (id, ctx, _onProgress, opts) => {
      const result = await routeByBackend(currentBackend((key) => vscode.workspace.getConfiguration('beadweaver').get(key)), {
        city: () => gasCitySlingAction(id),
        lite: () => requireLauncher().launch(id, ctx, undefined, opts),
      });
      if (result.launched) {
        await stampLaunchBackend(id);
      }
      return result;
    },
    // Sling epic's one-write path (bw-pbhb, bw-szyr.1): without this member DispatchActions.slingEpic falls back to
    // launching every child in turn, so a 300-bead sling is 300 launches. Lite queues in one write; Gas City has no
    // queue to write to, so it keeps its own one-at-a-time sling for each child.
    enqueueMany: async (ids, all) => {
      if (currentBackend((key) => vscode.workspace.getConfiguration('beadweaver').get(key)) !== 'gasCity') {
        return requireLauncher().enqueueMany(ids, all);
      }
      const out: EnqueueManyResult = { enqueued: [], refused: [] };
      for (const id of ids) {
        const r = await gasCitySlingAction(id);
        if (r.launched) {
          await stampLaunchBackend(id);
          out.enqueued.push(id);
        } else {
          out.refused.push({ id, reason: r.reason, message: r.message });
        }
      }
      return out;
    },
    relaunch: (id, opts) => requireLauncher().relaunch(id, opts),
    // Show Session (bw-eptd.7): a Gas City bead's session is Gas City's own, not a Lite terminal to bring forward.
    showSession: async (id, opts) => {
      const u = await requireRealBackend().show(id);
      return routeByBackend(beadBackend(u.metadata), {
        city: async () => ({ shown: false, reason: 'no-session', message: `${id} runs in Gas City: talk to its session there` }),
        lite: () => requireLauncher().showSession(id, opts),
      });
    },
    explainCost: (id) => requireLauncher().explainCost(id, { exists: (dir) => fs.existsSync(dir) }),
    outputTarget: (id) => requireLauncher().outputTarget(id),
    stop: async (id) => {
      const u = await requireRealBackend().show(id);
      return routeByBackend(beadBackend(u.metadata), {
        city: () => gasCityStopAction(id, u),
        lite: () => requireLauncher().stop(id),
      });
    },
  };
  // Polls every held city bead's session for a pending interaction (bw-hs8.15 AC2): a timer, not a push,
  // since the supervisor has no event stream the extension reads yet. Best-effort -- a down city or a bead
  // read failing never throws out of the timer; `cityAskPoller.poll` itself already skips a single bad read.
  const CITY_ASK_POLL_MS = 5000;
  const pollCityAsks = async (): Promise<void> => {
    const config = gasCityConfig();
    if (!config) {
      return;
    }
    let issues: Issue[];
    try {
      issues = await requireRealBackend().list();
    } catch {
      return;
    }
    await cityAskPoller.poll(cityAskTargets(issues), gasCityBridgeDeps(config), config, cityNameOf(config));
  };
  const cityAskTimer = setInterval(() => void pollCityAsks(), CITY_ASK_POLL_MS);
  context.subscriptions.push({ dispose: () => clearInterval(cityAskTimer) });
  void pollCityAsks();
  // The capacity gate's answers (bw-yjdk.4), per period and reset time in globalState; those whose period has reset are dropped on read.
  const CAPACITY_GATE_ANSWERS_KEY = 'beadweaver.capacityGateAnswers';
  const capacityGateAnswers = (now: number): Record<string, GateAnswer> =>
    Object.fromEntries(
      Object.entries(context.globalState.get<Record<string, GateAnswer>>(CAPACITY_GATE_ANSWERS_KEY, {})).filter(([key]) => Date.parse(key.slice(key.indexOf(':') + 1)) > now),
    );
  let capacityAsk: CapacityAsk | undefined;
  const answerCapacityAsk = async (choice: GateChoice) => {
    if (!capacityAsk) {
      return;
    }
    await context.globalState.update(CAPACITY_GATE_ANSWERS_KEY, { ...capacityGateAnswers(Date.now()), [capacityAsk.key]: { choice } });
    capacityAsk = undefined;
    source.notify();
    void checkMerges();
  };
  // The wait queue (waitQueue.ts, bw-hjrn.3): starts the oldest dispatch-queued bead once a session slot frees.
  // Resolved per call like the merge queue's git, since the workspace folder can change after activation.
  // The bead branch's changed files against main (empty before the branch exists), for the footprint's measured source.
  // Cached by branch tip (bw-szyr.1): a pass spawns git for a branch only when its tip moved.
  const branchFilesCache = new BranchFilesCache({
    diff: async (id) => {
      const cwd = beadsFolder()?.uri.fsPath ?? '.';
      const main = await resolveMainRefAsync(cwd);
      return new Promise((resolve) =>
        cp.execFile('git', ['diff', '--name-only', `${main}...bead/${id}`], { cwd, windowsHide: true }, (err, stdout) =>
          resolve(err ? [] : stdout.split('\n').map((l) => l.trim()).filter(Boolean)),
        ),
      );
    },
    tips: () =>
      new Promise((resolve) =>
        cp.execFile('git', ['for-each-ref', '--format=%(objectname) %(refname:short)', 'refs/heads/bead/'], { cwd: beadsFolder()?.uri.fsPath ?? '.', windowsHide: true }, (err, stdout) => {
          const tips = new Map<string, string>();
          for (const line of err ? [] : stdout.split('\n')) {
            const m = /^(\S+) bead\/(\S+)$/.exec(line.trim());
            if (m) {
              tips.set(m[2], m[1]);
            }
          }
          resolve(tips);
        }),
      ),
  });
  // A queued bead has no branch yet, so it costs no git; only a bead that was started has files to measure.
  const beadBranchFiles = (issue: Issue): Promise<string[]> => ((issue.labels ?? []).includes(LABEL_QUEUED) ? Promise.resolve([]) : branchFilesCache.branchFiles(issue.id));
  // Conflict events across recently touched beads, cached briefly so one pass does not re-read every bead's comments.
  const conflictEvents = (): Promise<StoredEvent[]> => mergeController!.conflictEvents();
  const waitQueue = new WaitQueue({
    launcher: { startQueued: (id) => requireLauncher().startQueued(id) },
    maxSessions: () => prefs().cap,
    // bw-nyne: a full pool is decided from the snapshot; the launcher re-reads bd only for a bead that can start.
    pools: { sizes: () => prefs().pools ?? {} },
    // bw-eptd.2: a session kept alive after its handoff (idle, or waiting on the human) still holds its slot.
    liveSessions: () => new Set(terminals.terminalSessions()),
    admission,
    report: (m) => output.info(m),
    // bw-yjdk.8: prefer a queued bead sharing no hot file with running work (advisory; off restores oldest-first).
    overlap: {
      enabled: () => vscode.workspace.getConfiguration('beadweaver').get<boolean>('dispatch.preferNonOverlapping', true),
      beginPass: () => branchFilesCache.beginPass(),
      footprint: async (issue) => footprintOf(issue, await beadBranchFiles(issue)),
      hot: async () => hotspots(await conflictEvents(), Date.now()),
      setReason: (id, reason) => requireRealBackend().setMetadata(id, META_DISPATCH_WAIT_REASON, reason),
    },
    // bw-yjdk.4: ask before a queued start would run a period out; an answer lasts until that period resets.
    gate: {
      input: (issues) => {
        const reading = capacityStore.latest();
        if (!reading) {
          return undefined;
        }
        const now = Date.now();
        const readings = capacityHistory?.readings();
        return {
          outlook: capacityOutlook(reading, prefs().capacityReserve ?? DEFAULT_CAPACITY_RESERVE, now),
          ...(readings ? { cost: capacityCostOf(readings, beadRunsOf(issues)) } : {}),
          now,
          answers: capacityGateAnswers(now),
          // bw-stxq.5: with extra usage on, a start past the limit bills beyond the plan; the ask names the estimate.
          ...(reading.extraUsage?.isEnabled
            ? { extra: { enabled: true, typicalBeadCost: typicalBeadCostUsd(issues), currency: 'USD' } }
            : {}),
        };
      },
      hold: (id, reason) => requireRealBackend().setMetadata(id, META_DISPATCH_WAIT_REASON, reason),
      raiseAsk: (ask) => {
        if (capacityAsk?.key !== ask.key || capacityAsk.waiting !== ask.waiting) {
          capacityAsk = ask;
          source.notify();
        }
      },
      spend: (key) => {
        const all = capacityGateAnswers(Date.now());
        if (all[key]) {
          void context.globalState.update(CAPACITY_GATE_ANSWERS_KEY, { ...all, [key]: { ...all[key], spent: true } });
        }
      },
      clearAsk: () => {
        if (capacityAsk) {
          capacityAsk = undefined;
          source.notify();
        }
      },
    },
  });
  const sessionOutputs = new SessionOutputViews();
  // Fresh reads and writes, resolved per call: the workspace folder can change after activation.
  const requireRealBackend = () => {
    const b = getRealBackend();
    if (!b) {
      throw new Error('No folder is open');
    }
    return b;
  };
  const freshBackend = (): ActionsBackend => ({
    show: (id) => requireRealBackend().show(id),
    addLabel: (id, label) => requireRealBackend().addLabel(id, label),
    removeLabel: (id, label) => requireRealBackend().removeLabel(id, label),
    relabel: (id, add, remove) => requireRealBackend().relabel(id, add, remove),
    defer: (id, until) => requireRealBackend().defer(id, until),
    close: (id, reason) => requireRealBackend().close(id, reason),
    setMetadata: (id, key, value) => requireRealBackend().setMetadata(id, key, value),
    unsetMetadata: (id, key) => requireRealBackend().unsetMetadata(id, key),
    setPriority: (id, priority) => requireRealBackend().setPriority(id, priority),
    appendNotes: (id, text) => requireRealBackend().appendNotes(id, text),
    setStatus: (id, status) => requireRealBackend().setStatus(id, status),
    create: (input) => requireRealBackend().create(input),
    addDependency: (id, dependsOnId, type) => requireRealBackend().addDependency(id, dependsOnId, type),
  });
  const refresh = () => void source.refresh();
  // Pending sling (bw-xuhh): the command layer's own phase/outcome events, broadcast to whichever cockpit
  // surface (Dispatch panel, Planner, the sidebar strip) happens to be open.
  const slingProgress = new SlingProgressBroadcaster();
  // bw-cgns: dispatch's permission policy (git push/merge and bd close always refused; a fixed allowlist
  // runs without asking; everything else asks) is disclosed once per installation, not silently assumed.
  const DISPATCH_POLICY_ACK_KEY = 'beadweaver.dispatchPolicyAcknowledged';
  // bw-czcn.7: what the user has watched of each bead's recording, and what Merge does about the rest.
  const recordingWatch = new RecordingWatch({
    setting: () => unwatchedSettingOf(vscode.workspace.getConfiguration('beadweaver').get('review.unwatchedRecording')),
    memento: context.workspaceState,
    tip: resultReads.branchTip,
    repoRoot: () => beadsFolder()?.uri.fsPath,
  });
  // A change of the setting redraws an open decision page.
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => void (e.affectsConfiguration('beadweaver.review') && stateChanged.fire())));
  const actions = new DispatchActions({
    recordingWatch,
    launcher,
    backend: freshBackend(),
    ui: vscodeActionsUi,
    model: () => store.model,
    verifyFacts: (id) => store.verifyFactsOf(id),
    verify: endSession,
    // bw-eptd.7: Verify now on a bead waiting on you or ready to merge re-checks it as it stands, with no session.
    recheck: (id, rerun) => sessionEndChain.recheck(id, rerun),
    // bw-xbtm: after a failed verify, what Verify now could reuse and what an agent suggests running again.
    planRerun: (id) => sessionEndChain.planRerun(id, worktreeRerunAdvisor()),
    events,
    refresh,
    epicBaseline: () => store.epicBaselineMap(),
    // Sling epic (bw-fuzw) reads the epic's children and their blockers fresh, not from the last snapshot.
    listIssues: () => requireRealBackend().list(),
    // bw-pbhb: ...but enqueues from the snapshot already in memory: the one write is the only bd call it waits on.
    cachedIssues: () => source.get(),
    policyAcknowledged: () => context.globalState.get<boolean>(DISPATCH_POLICY_ACK_KEY, false),
    acknowledgePolicy: () => void context.globalState.update(DISPATCH_POLICY_ACK_KEY, true),
    cityAbandon: gasCityAbandonFor,
    mergeRecoveryGit: {
      findCommitsByMessage: (subject) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').findCommitsByMessage(subject),
    },
    // bw-eptd.2: Set aside… ends the session that stayed alive after its handoff.
    closeSession: (id) => terminals.stop(id),
    // bw-skty: with `githubCi` on, Merge is queued only when GitHub CI on the bead branch's tip is green; off (the default), never asked.
    mergeCiGate: async (bead) => {
      // bw-fqhc: a GitHub CI job the project requires at Merge (a `bead.merge-gate` validation naming a job) is checked on its own,
      // whether or not the whole-workflow switch is on.
      const settings = currentProjectSettings();
      const requiredJobs = requiredCiJobs(validationsOf(settings));
      if (settings.githubCi !== true && requiredJobs.length === 0) {
        return { offered: true };
      }
      const branch = bead.metadata?.git_branch;
      const repo = beadsFolder()?.uri.fsPath;
      if (typeof branch !== 'string' || branch === '' || !repo) {
        return { offered: true }; // no branch recorded: nothing for CI to have run on
      }
      const tip = await new Promise<string | undefined>((resolve) => {
        cp.execFile('git', ['rev-parse', '--verify', `refs/heads/${branch}`], { cwd: repo, windowsHide: true }, (err, out) => resolve(err ? undefined : out.trim()));
      });
      if (!tip) {
        return { offered: false, message: `the branch ${branch} was not found, so its GitHub CI result cannot be read` };
      }
      const reading = await readCommitRuns(ciHost, tip); // by commit, not a window of the repo's newest runs (bw-gnmj)
      const jobs = requiredCiJobsVerdict(validationsOf(settings), reading, tip);
      if (!jobs.offered) {
        return jobs;
      }
      return settings.githubCi === true ? mergeCiVerdict(true, ciOfCommit(reading, tip)) : { offered: true };
    },
  });
  // The Why section's reads and verbs (bw-uzkw.4), shared by the bead panel and the decision screen.
  const transcriptFs: TranscriptFs = {
    list: (dir) => {
      try {
        return fs.readdirSync(dir);
      } catch {
        return [];
      }
    },
    read: (file) => {
      try {
        return fs.readFileSync(file, 'utf8');
      } catch {
        return undefined;
      }
    },
    mtime: (file) => fs.statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0,
  };
  const whyDeps: WhyDeps = {
    keptRate: keptRateStore,
    readings: () => capacityHistory?.readings(),
    // bw-hqqs: the shared snapshot, open and closed. No `bd list` of its own per redraw.
    listIssues: () => source.getAll(),
    reads: (issue) => whyReadsOf(issue, claudeConfigDir(), beadsFolder()?.uri.fsPath, transcriptFs, (text) => readCostTimeline(text)),
    explainCost: (id) => actions.explainCost(id),
    openTranscript: async (issue, session, turn) => {
      const worktree = issue.metadata?.git_worktree_path;
      if (typeof worktree !== 'string' || worktree === '') {
        void vscode.window.showWarningMessage(`Not opened: ${issue.id} records no worktree, so its transcripts cannot be found.`);
        return;
      }
      await sessionOutputs.open(issue.id, transcriptPath(claudeConfigDir(), worktree, session), turn);
    },
    report: (message) => void (message.startsWith('Not ') ? vscode.window.showWarningMessage(message) : vscode.window.showInformationMessage(message)),
  };
  // The main ref's files (bw-axzc.2): merged evidence is read from `main` itself, so the main checkout's branch is
  // irrelevant. One reader per folder, its temp copies removed when the extension deactivates.
  let mainFilesOf: { repo: string; files: MainFiles } | undefined;
  const mainFiles = (): MainFiles | undefined => {
    const repo = beadsFolder()?.uri.fsPath;
    if (repo === undefined) {
      return undefined;
    }
    if (mainFilesOf?.repo !== repo) {
      mainFilesOf?.files.dispose();
      mainFilesOf = { repo, files: gitMainFiles(repo) };
    }
    return mainFilesOf.files;
  };
  context.subscriptions.push({ dispose: () => mainFilesOf?.files.dispose() });
  // The decision screen (bw-btfj): Merge… and the Failed/Stuck Needs-you row both open it directly.
  const openDecision = (id: string) =>
    DecisionPanel.show(
      id,
      {
        backend: { show: (beadId) => requireRealBackend().show(beadId) },
        // Change events fire on every store refresh: read them from the snapshot, not a fresh bd show (bw-mysd.1).
        snapshot: { show: async (beadId) => (await getBackend()?.show(beadId)) ?? requireRealBackend().show(beadId) },
        actions,
        report: (message) => {
          void (message.startsWith('Not ') ? vscode.window.showWarningMessage(message) : vscode.window.showInformationMessage(message));
          refresh();
        },
        pending: pendingActions,
        watch: recordingWatch,
        repoRoot: () => beadsFolder()?.uri.fsPath,
        mainFiles,
        why: whyDeps,
        runsDir: async () => {
          const folder = beadsFolder()?.uri.fsPath;
          return folder ? runsDir(folder) : undefined;
        },
        ...resultReads,
      },
      stateChanged.event,
    );
  // The epic close-out panel (bw-msxj.2): the evidence bundle over one raw `bd list --all --json` read, since the
  // backend's Issue carries no close reason; docs/demos and docs/design are read from the main checkout.
  const openCloseout = (epicId: string) =>
    CloseoutPanel.show(epicId, {
      gather: async (id) => {
        const folder = beadsFolder();
        if (!folder) {
          throw new Error('No folder is open');
        }
        const root = folder.uri.fsPath;
        const { stdout } = await execBd(['list', '--all', '--json'], root, undefined, await workspaceEnv(root, context.secrets)());
        return gatherEvidenceFromMain(id, sourceFromBeads(JSON.parse(stdout) as RawBead[]), { repoRoot: root, mainFiles: mainFiles() });
      },
      // The bundle's paths are relative to the repo (bw-fwnf): Reveal / Copy full path resolve on main first (bw-axzc.2), then here.
      repoRoot: () => beadsFolder()?.uri.fsPath,
      mainFiles,
    });
  // Create / update / close for the plain Issues view (bw-1vx.6); independent of the dispatch state system above.
  const issueActionsBackend: IssueActionsBackend = {
    create: (input: CreateIssueInput) => requireRealBackend().create(input),
    setStatus: (id, status) => requireRealBackend().setStatus(id, status),
    setPriority: (id, priority) => requireRealBackend().setPriority(id, priority),
    setIssueType: (id, issueType) => requireRealBackend().setIssueType(id, issueType),
    setAssignee: (id, assignee) => requireRealBackend().setAssignee(id, assignee),
    close: (id, reason) => requireRealBackend().close(id, reason),
    undefer: (id) => requireRealBackend().undefer(id),
    reopen: (id) => requireRealBackend().reopen(id),
    addComment: (id, text) => requireRealBackend().addComment(id, text),
    addLabel: (id, label) => requireRealBackend().addLabel(id, label),
    removeLabel: (id, label) => requireRealBackend().removeLabel(id, label),
    setParent: (id, parent) => requireRealBackend().setParent(id, parent),
    addDependency: (id, dependsOnId, type) => requireRealBackend().addDependency(id, dependsOnId, type),
    removeDependency: (id, dependsOnId) => requireRealBackend().removeDependency(id, dependsOnId),
    dependents: (id) => requireRealBackend().dependents(id),
    delete: (id) => requireRealBackend().delete(id),
    updateText: (id, field, value) => requireRealBackend().updateText(id, field, value),
    setMetadata: (id, key, value) => requireRealBackend().setMetadata(id, key, value),
    unsetMetadata: (id, key) => requireRealBackend().unsetMetadata(id, key),
  };
  const issueActions = new IssueActions({ backend: issueActionsBackend, ui: vscodeIssueActionsUi, refresh });
  // Merge watcher: each snapshot change (the .beads watcher and the safety poll both feed it) checks held beads' branches against main.
  const mergeWatch = new MergeWatch(
    getBackend,
    // Resolved per call: the workspace folder can change after activation.
    {
      mergeCommit: (branch, tip) => gitMergeGit(beadsFolder()?.uri.fsPath ?? '.').mergeCommit(branch, tip),
      branchTips: () => gitMergeGit(beadsFolder()?.uri.fsPath ?? '.').branchTips!(),
      isOnMain: (commit) => gitMergeGit(beadsFolder()?.uri.fsPath ?? '.').isOnMain!(commit),
    },
    (m) => void vscode.window.showWarningMessage(m),
    undefined,
    events,
    // bw-qyfp: a bead the queue is landing is the queue's to close; read on each pass, after mergeQueue exists.
    { busy: () => mergeQueue.busy() },
    // bw-dfsv.7: a Stealth bead whose pull request is open follows it to Merged (or Waiting on you when closed unmerged).
    ghPrHost(() => beadsFolder()?.uri.fsPath ?? '.'),
  );
  // Shadow heavy-tier runs after merge (bw-atnb): the project file's shadowTiers (none by default) whose paths a merged
  // bead's squash touches, in a clean checkout of it, one merge at a time; never awaited by the queue. A real run, not
  // a pass-cache hit, and long enough for the integration tier; the result goes to the run log and the output channel.
  const SHADOW_RUN_TIMEOUT_MS = 30 * 60 * 1000;
  // bw-ghwn: closes the Red main beads a run on main shows fixed, whatever started the run. `commands` are the ones it ran.
  // Never throws: closing beads is not the run's result.
  const settleRedMain = async (run: IntervalRun, ctx: { tier: string; source: string; sha: string; commands: readonly string[] }): Promise<void> => {
    try {
      const repo = beadsFolder()?.uri.fsPath;
      if (!repo) {
        return;
      }
      const history = await readFailingHistory(runLogFile(repo));
      const tiers = validationsOf(currentProjectSettings());
      const git = (args: string[]) =>
        new Promise<string | undefined>((resolve) => {
          cp.execFile('git', args, { cwd: repo, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, out) => resolve(err ? undefined : out));
        });
      // null only for a file main once had and no longer has; anything git cannot say stays unknown.
      const read = async (file: string): Promise<string | null | undefined> => {
        const listed = await git(['ls-tree', '--name-only', ctx.sha, '--', file]);
        if (listed === undefined) {
          return undefined;
        }
        if (listed.trim() !== '') {
          return git(['show', `${ctx.sha}:${file}`]);
        }
        return (await git(['log', '-1', '--format=%H', ctx.sha, '--', file]))?.trim() ? null : undefined;
      };
      const failed = new Set(run.failedCommands);
      const closed = await closeFixedRedMain(
        requireRealBackend(),
        run,
        { ...ctx, commands: ctx.commands.filter((c) => !failed.has(c)) },
        (test) => tierOfTest(test, history, tiers),
        { lastFailedIn: (test) => [...history].reverse().find((h) => h.failingTests.includes(test))?.command, gone: (test) => testGone(test, read) },
      );
      if (closed.length > 0) {
        output.appendLine(`${ctx.source}: closed fixed red-main beads ${closed.join(', ')}`);
        source.requestRefresh();
      }
    } catch (e) {
      output.appendLine(`red-main beads not checked after ${ctx.source}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  // bw-ghwn: the checks a bead passed just before landing ran on the code that is now main.
  const settleLandedRedMain = async (id: string, sha: string): Promise<void> => {
    const repo = beadsFolder()?.uri.fsPath;
    const log = repo ? await fs.promises.readFile(runLogFile(repo), 'utf8').catch(() => '') : '';
    const landed = landedRun(log, id);
    await settleRedMain({ failingTests: landed.failingTests, failedCommands: [] }, { tier: '', source: `merge of ${id}`, sha, commands: landed.commands });
  };
  const shadowRuns = new ShadowRuns({
    tiers: () => mergedTiersOf(validationsOf(currentProjectSettings())),
    changedFiles: (commit) => commitChangedFiles(beadsFolder()?.uri.fsPath ?? '.', commit),
    run: async (commit, commands, tag) => {
      const run = await runInCleanCheckout(beadsFolder()?.uri.fsPath ?? '.', commit, commands, { timeoutMs: SHADOW_RUN_TIMEOUT_MS }, tag, { BW_NO_CACHE: '1' });
      await settleRedMain(run, { tier: '', source: 'shadow', sha: commit, commands });
      return run;
    },
    report: (m) => output.appendLine(m),
  });
  // The merge queue (bw-rdcs.6): the only thing that lands work on main. Resolved per call like the watcher's git.
  const reportedQueueErrors = new Set<string>();
  const mergeQueue = new MergeQueue({
    admission,
    judgeRemoval: () => worktreeRemovalJudge(),
    landsOn: () => recordedTarget(beadsFolder()?.uri.fsPath ?? '.'), // bw-rjqy: the merge messages name a non-default target
    backend: {
      list: () => requireRealBackend().list(),
      show: (id) => requireRealBackend().show(id),
      addLabel: (id, l) => requireRealBackend().addLabel(id, l),
      removeLabel: (id, l) => requireRealBackend().removeLabel(id, l),
      relabel: (id, add, remove) => requireRealBackend().relabel(id, add, remove),
      setMetadata: (id, k, v) => requireRealBackend().setMetadata(id, k, v),
      close: (id, reason) => requireRealBackend().close(id, reason),
    },
    git: {
      land: async (branch, message, hooks) => {
        const landed = await queueGitFor(beadsFolder()?.uri.fsPath ?? '.').land(branch, message, hooks);
        if (landed.ok) {
          void raiseMainBehindNotice();
        }
        return landed;
      },
      isOnMain: (commit, pass) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').isOnMain(commit, pass),
      worktreeDirty: (dir) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').worktreeDirty(dir),
      worktreeExists: (dir) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').worktreeExists(dir),
      branchExists: (branch) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').branchExists(branch),
      branchMergedTip: (branch, pass) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').branchMergedTip(branch, pass),
      removeWorktree: (dir) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').removeWorktree(dir),
      removeBranch: (branch) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').removeBranch(branch),
      originBranch: (branch) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').originBranch(branch),
      removeVerifyLogs: (id) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').removeVerifyLogs(id),
      mergeRefInto: (branch, dir) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').mergeRefInto(branch, dir),
      mergeInProgress: (dir) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').mergeInProgress(dir),
      abortMerge: (dir) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').abortMerge(dir),
      findCommitsByMessage: (subject) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').findCommitsByMessage(subject),
      branchStats: (branch, landedCommit) => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').branchStats(branch, landedCommit),
      landStrategy: () => currentLayeredSettings().landStrategy,
      mainSha: () => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').mainSha(),
      originUrl: () => (queueGitFor(beadsFolder()?.uri.fsPath ?? '.').originUrl as () => Promise<string | undefined>)(),
      pickPrBranch: (title) => (queueGitFor(beadsFolder()?.uri.fsPath ?? '.').pickPrBranch as (t: string) => Promise<string>)(title),
      pushPrBranch: (branch, prBranch, message) => (queueGitFor(beadsFolder()?.uri.fsPath ?? '.').pushPrBranch as NonNullable<QueueGit['pushPrBranch']>)(branch, prBranch, message),
      localLandProblem: () => (queueGitFor(beadsFolder()?.uri.fsPath ?? '.').localLandProblem as NonNullable<QueueGit['localLandProblem']>)(),
      localTargetTip: () => (queueGitFor(beadsFolder()?.uri.fsPath ?? '.').localTargetTip as NonNullable<QueueGit['localTargetTip']>)(),
      landLocal: (branch, message) => (queueGitFor(beadsFolder()?.uri.fsPath ?? '.').landLocal as NonNullable<QueueGit['landLocal']>)(branch, message),
    },
    // bw-dfsv.6: in Stealth, Merge opens a pull request instead of pushing main.
    pullRequests: {
      stealth: () => {
        const repoRoot = beadsFolder()?.uri.fsPath;
        return repoRoot !== undefined && isStealth(beadweaverHome(), repoRoot);
      },
      // bw-perw: a Stealth repo lands locally (no gh, no push) by choice, or by default when origin is not GitHub.
      local: () => {
        const repoRoot = beadsFolder()?.uri.fsPath;
        return repoRoot !== undefined && landsLocally(repoRoot);
      },
      host: ghPrHost(() => beadsFolder()?.uri.fsPath ?? '.'),
      // The repo's own main branch (bw-ktag), read when a pull request is opened -- a getter so the workspace folder can change.
      get base(): Promise<string> {
        return resolveMainRefAsync(beadsFolder()?.uri.fsPath ?? '.');
      },
    },
    outsideChanges: compareOutside,
    // bw-eptd.9: what main's own tests already fail, cached in the extension's global storage (keyed by main's
    // sha); computed on demand -- a clean checkout of that sha, the configured commands rerun in it -- only on
    // a cache miss.
    mainBaseline: mainBaselineGate(fileMainBaselineStore(path.join(context.globalStorageUri.fsPath, 'main-baseline')), async (sha) => {
      const commands = verifyCommands();
      const run = await runInCleanCheckout(beadsFolder()?.uri.fsPath ?? '.', sha, commands, { commandTimeouts: () => currentProjectSettings().gateTimeouts }, 'baseline');
      await settleRedMain(run, { tier: '', source: 'baseline', sha, commands });
      return [...run.failingTests];
    }),
    workspaceFor: (issue, runTag) => {
      const wt = issue.metadata?.git_worktree_path;
      // bw-unfa: a local land squashes onto the local target branch, so verify merges onto that same tip.
      const repoRoot = beadsFolder()?.uri.fsPath;
      const baseRef = repoRoot !== undefined && landsLocally(repoRoot) ? async () => `refs/heads/${await resolveMainRefAsync(repoRoot)}` : undefined;
      return typeof wt === 'string' && wt.trim() !== '' ? gitVerifyWorkspace(wt, { beadId: issue.id, runTag, onStaleCheckoutSkipped: reportStaleCheckout, mediaFolders: () => currentProjectSettings().mediaFolders, testResultsPaths: () => currentProjectSettings().testResultsPaths, commandTimeouts: () => currentProjectSettings().gateTimeouts, ...(baseRef ? { baseRef } : {}) }) : undefined;
    },
    get commands() {
      return verifyCommands();
    },
    // bw-zgdn: a gate command with paths runs in the queue's rerun only when the bead's diff touches them.
    get commandPaths() {
      return currentProjectSettings().gatePaths;
    },
    events,
    // bw-unfy.1: skip the rerun when the merged tree is the tree verify passed (project setting queueRerun).
    queueRerun: () => currentProjectSettings().queueRerun,
    // bw-tfwx.12: skip each required validation that already passed on the exact merged code, whoever asked for it.
    validationReuse: validationReuse(),
    // bw-unfy.2: what `queueRerun: never` needs -- interval commands covering the gate, a chosen onPostMergeFailure, a green main.
    intervalCommands: () => currentProjectSettings().intervalCommands,
    onPostMergeFailureSet: () => currentProjectSettings().onPostMergeFailureSet === true,
    mainIntervalGreen: async () =>
      intervalGreen(await fileIntervalStateStore(path.join(context.globalStorageUri.fsPath, 'interval-checks', `${projectName(beadsFolder()?.uri.fsPath ?? 'none')}.json`)).get()),
    recordSkippedRun: (entry) => appendSkippedRun(entry, { cwd: beadsFolder()?.uri.fsPath }),
    // bw-vvke: groups of beadweaver.lite.mergeBatchSize ready beads are checked together (1 = one at a time).
    checksRequired: () => currentProjectSettings().requireChecks === true,
    batchSize: () => mergeBatchSize((key) => vscode.workspace.getConfiguration('beadweaver').get(key)),
    // bw-unfy.8: one merging-class test slot per pass, taken before the batch is formed and passed down to the gate commands.
    acquireSlot: () => acquireQueueSlot(beadsFolder()?.uri.fsPath ?? '.', (m) => output.appendLine(`merge queue: ${m}`)),
    batch: {
      process: (issues, env) =>
        new MergeBatch({
          backend: requireRealBackend(),
          git: gitBatchGit(beadsFolder()?.uri.fsPath ?? '.', undefined, undefined, () => currentLayeredSettings().landStrategy),
          workspaceFor: (issue) => {
            const wt = issue.metadata?.git_worktree_path;
            return typeof wt === 'string' && wt.trim() !== '' ? gitVerifyWorkspace(wt, { beadId: issue.id, onStaleCheckoutSkipped: reportStaleCheckout, mediaFolders: () => currentProjectSettings().mediaFolders, testResultsPaths: () => currentProjectSettings().testResultsPaths }) : undefined;
          },
          commands: verifyCommands(),
          commandPaths: currentProjectSettings().gatePaths,
          commandTimeouts: currentProjectSettings().gateTimeouts,
          judgeRemoval: worktreeRemovalJudge(),
        }).process(issues, env),
    },
    // bw-eptd.2: the session stayed alive, hidden, after its handoff; the bead landing is its end.
    closeSession: (id) => terminals.stop(id),
    afterMerge: (id, commit) => {
      shadowRuns.enqueue(id, commit);
      void settleLandedRedMain(id, commit);
    },
    // bw-gevp: a merged bead's branch has no use for its queued or running GitHub CI runs; the queue cancels them.
    ci: ghCiHost(() => beadsFolder()?.uri.fsPath ?? process.cwd()),
    // bw-hvjk AC1: how many times a land rejected because main moved is retried before the bead is Stuck.
    landRetries: () => mergeLandRetries((key) => vscode.workspace.getConfiguration('beadweaver').get(key)),
    // bw-wdea: beads whose branches conflict with each other are fixed one at a time, the smallest conflict first.
    conflictHold: async (issue) => {
      const root = beadsFolder()?.uri.fsPath;
      if (!root) {
        return undefined;
      }
      const mainRef = recordedTarget(root) ?? (await resolveMainRefAsync(root));
      const target = (await readLandedRef(runGit, root, mainRef)) ?? (await runGit(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${mainRef}^{commit}`])).stdout;
      if (!target) {
        return undefined;
      }
      return conflictHoldReason(runGit, root, target, issue, await requireRealBackend().list());
    },
    // bw-eptd.8: a merge conflict or a post-merge test failure goes back to the bead's own session, under its own
    // budget; a custom session command cannot be resumed, so it gets none (same rule as a verify retry).
    fixInSession: (issue, failure) =>
      sendMergeFix(issue.id, failure, {
        backend: requireRealBackend(),
        retries: () => {
          const read = (key: string) => vscode.workspace.getConfiguration('beadweaver').get(key);
          return sessionCommandOverride(read) === undefined ? mergeFixRetries(read) : 0;
        },
        permissionFlags: (beadId, resume) => sessionPermissionFlags(beadId, resume),
        message: (id, text) => terminals.message(id, text),
        openTerminal: (id, command, cwd) => terminals.open(id, command, cwd),
        hasTranscript: transcriptOnDisk(),
        // bw-xgua: a conflict after the target moved is a fresh attempt, not a spent one.
        targetTip: async () => queueGitFor(beadsFolder()?.uri.fsPath ?? '.').targetTip?.(),
      }),
    // The reconciler re-runs a failed pass every tick (bw-rzuv.4): tell the human about a failure once, not every minute.
    report: (m) => {
      if (m.startsWith('Merge queue:')) {
        if (reportedQueueErrors.has(m)) {
          return;
        }
        reportedQueueErrors.add(m);
      }
      void vscode.window.showInformationMessage(m);
    },
  });
  mergeController.setQueue(mergeQueue);
  // The catch-up (bw-mjzh.3, design 4.4): the slow timer while a session is live, and the Sync with origin verb. Both
  // run the one catch-up; a land's rejected push and activation run it from their own places.
  const runCatchUp = async (): Promise<CatchUp | undefined> => {
    const root = beadsFolder()?.uri.fsPath;
    return root ? queueGitFor(root).catchUp?.() : undefined;
  };
  const catchUpTimer = new CatchUpTimer({
    // Declared through the settings layers (bw-mjzh.9); a value set explicitly in VS Code Settings still wins.
    minutes: () => {
      const set = vscode.workspace.getConfiguration('beadweaver').inspect('git.catchUpMinutes');
      const explicit = set?.workspaceFolderValue ?? set?.workspaceValue ?? set?.globalValue;
      return explicit === undefined ? currentLayeredSettings().catchUpMinutes : catchUpMinutes(explicit);
    },
    live: () => terminals.terminalSessions().length > 0,
    catchUp: async () => {
      const c = await runCatchUp();
      if (c && c.kind !== 'nothing' && c.kind !== 'no-origin') {
        output.appendLine(`[landed-ref] catch-up: ${describeCatchUp(c)}`);
      }
    },
  });
  catchUpTimer.start();
  // bw-egej.9: one run of a restore or an undo, with the host's busy check and confirmation dialog.
  const runStoreRestore = async (root: string, run: (ports: RestorePorts) => Promise<RestoreResult>): Promise<void> => {
    const env = workspaceEnv(root, context.secrets);
    const ports = bdRestorePorts(root, async (args) => (await execBd(args, root, undefined, await env())).stdout, {
      bdIn: async (args, cwd, extra) => (await execBd(args, cwd, undefined, { ...(await env()), ...extra })).stdout,
      busyReason: () =>
        terminals.terminalSessions().length > 0 ? 'a session is running. Restore when no session is running.' : mergeQueue.busy() ? 'a merge is in progress. Restore when it finishes.' : undefined,
      confirm: async (plan) => (await vscode.window.showWarningMessage(describeRestoreConfirm(plan), { modal: true }, plan.kind === 'undo' ? 'Undo restore' : 'Replace the store')) !== undefined,
    });
    const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Restoring the bead store…' }, () => run(ports)).then(undefined, (e: unknown) => ({ kind: 'failed' as const, message: `The restore failed: ${e instanceof Error ? e.message : String(e)}` }));
    output.appendLine(`[store-restore] ${describeRestoreResult(result)}`);
    void (result.kind === 'restored' || result.kind === 'declined' ? vscode.window.showInformationMessage(describeRestoreResult(result)) : vscode.window.showWarningMessage(describeRestoreResult(result)));
    source.requestRefresh();
  };
  context.subscriptions.push(
    { dispose: () => catchUpTimer.dispose() },
    registerTimed('beadweaver.syncWithOrigin', async () => {
      const c = await runCatchUp();
      const text = c ? describeCatchUp(c) : 'Nothing to do: no workspace folder.';
      void (c && (c.kind === 'refused' || c.kind === 'conflict' || c.kind === 'unreachable') ? vscode.window.showWarningMessage(text) : vscode.window.showInformationMessage(text));
      await refreshLocalMain();
    }),
    // Update main (bw-mjzh.8, design 4.6): fast-forwards the human's main to the integration ref; refused with the dirty paths.
    registerTimed('beadweaver.updateMain', async () => {
      const root = beadsFolder()?.uri.fsPath;
      if (!root) {
        void vscode.window.showInformationMessage('Nothing to do: no workspace folder.');
        return;
      }
      const main = await resolveMainRefAsync(root);
      const u = await updateMain(gitLocalMainGit(runGit, root, main), main);
      const text = describeUpdateMain(u);
      void (u.kind === 'level' || u.kind === 'updated' ? vscode.window.showInformationMessage(text) : vscode.window.showWarningMessage(text));
      await refreshLocalMain();
    }),
    // Compact store (bw-dsca, docs/design/store-compaction.md): only the user starts it, only after a confirmation, and the
    // backup force push runs here in the extension host, never in a session or hook.
    registerTimed('beadweaver.compactStore', async () => {
      const root = beadsFolder()?.uri.fsPath;
      if (!root) {
        void vscode.window.showInformationMessage('Nothing to do: no workspace folder.');
        return;
      }
      const env = workspaceEnv(root, context.secrets);
      const ports = bdCompactionPorts(root, async (args) => (await execBd(args, root, undefined, await env())).stdout, {
        busyReason: () =>
          terminals.terminalSessions().length > 0 ? 'a session is running. Compact when no session is running.' : mergeQueue.busy() ? 'a merge is in progress. Compact when it finishes.' : undefined,
        confirm: async (plan) => (await vscode.window.showWarningMessage(describeConfirm(plan), { modal: true }, 'Compact')) === 'Compact',
        now: () => Date.now(),
      });
      const result = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'Compacting the bead store…' }, () => compactStore(ports, DEFAULT_KEEP_DAYS)).then(undefined, (e: unknown) => ({ kind: 'failed' as const, message: `Compaction failed: ${e instanceof Error ? e.message : String(e)}` }));
      output.appendLine(`[store-compaction] ${describeResult(result)}`);
      void (result.kind === 'compacted' || result.kind === 'declined' ? vscode.window.showInformationMessage(describeResult(result)) : vscode.window.showWarningMessage(describeResult(result)));
      source.requestRefresh();
    }),
    // Restore store from backup / Undo restore (bw-egej.9, docs/design/store-restore.md): replaces the whole store, never merges;
    // the current store is saved first, and neither starts while a session or a merge is running.
    registerTimed('beadweaver.restoreStore', async () => {
      const root = beadsFolder()?.uri.fsPath;
      if (!root) {
        void vscode.window.showInformationMessage('Nothing to do: no workspace folder.');
        return;
      }
      // bw-wwvx: Back up store pushes to a Dolt remote, so that is the first thing offered; a `bd backup` folder still works.
      const destination = vscode.workspace.getConfiguration('beadweaver').get<string>('backup.destination', '').trim();
      const fromDestination = destination !== '' && isRemoteBackup(destination) ? `Restore from the backup destination (${destination})` : undefined;
      const fromRemote = 'Restore from a backup address…';
      const fromFolder = 'Restore from a backup folder…';
      const way = await vscode.window.showQuickPick([...(fromDestination ? [fromDestination] : []), fromRemote, fromFolder], { title: 'Restore the bead store from…' });
      if (way === undefined) {
        return;
      }
      let from: string | undefined;
      if (way === fromDestination) {
        from = destination;
      } else if (way === fromRemote) {
        from = (await vscode.window.showInputBox({ title: 'Backup address', prompt: 'The address Back up store pushes to (a Dolt or git remote).', value: destination, ignoreFocusOut: true }))?.trim();
      } else {
        from = (await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, canSelectMany: false, openLabel: 'Restore from this backup', title: 'Choose the bead store backup folder' }))?.[0]?.fsPath;
      }
      if (!from) {
        return;
      }
      const picked = from;
      await runStoreRestore(root, (ports) => restoreStore(ports, picked));
    }),
    registerTimed('beadweaver.undoRestoreStore', async () => {
      const root = beadsFolder()?.uri.fsPath;
      if (!root) {
        void vscode.window.showInformationMessage('Nothing to do: no workspace folder.');
        return;
      }
      await runStoreRestore(root, (ports) => undoRestore(ports));
    }),
  );
  // Store backup (bw-egej.8, docs/design/store-backup.md): optional, off until the user names a destination, pushed on a
  // schedule only while no session runs, never forced. A rejected push pauses it and leaves a standing status bar notice.
  // The one status bar item (bw-gtxu): off by default; dispatch, metric alerts and Backup paused are its segments.
  const statusBarHub = registerStatusBarHub();
  context.subscriptions.push(statusBarHub);
  {
    const backupRoot = beadsFolder()?.uri.fsPath;
    const backupCfg = () => vscode.workspace.getConfiguration('beadweaver');
    if (backupRoot) {
      const env = workspaceEnv(backupRoot, context.secrets);
      const backup = new StoreBackup(
        bdBackupPorts(async (args) => execBd(args, backupRoot, undefined, await env()), {
          destination: () => backupCfg().get<string>('backup.destination', '').trim() || undefined,
          codeRemote: async () => {
            try {
              const r = await runGit(backupRoot, ['remote', 'get-url', 'origin']);
              return r.code === 0 ? r.stdout.trim() || undefined : undefined;
            } catch {
              return undefined;
            }
          },
          busyReason: () => (mergeQueue.busy() ? 'a merge is in progress' : undefined),
          idle: () => terminals.terminalSessions().length === 0,
          // bw-uang: the same notice a syncing store gets, not a second one; it counts as shown for this remote.
          warnCodeRemote: (d) => {
            syncNoticeShown.add(d);
            if (!keptSync.has(keptKey(backupRoot, d))) {
              showSyncNotice(codeRemoteBackupNotice(d), d);
            }
          },
          now: () => Date.now(),
        }),
        () => Math.max(5, backupCfg().get<number>('backup.intervalMinutes', 30)) * 60_000,
      );
      let failureNoticed = false;
      const show = (): void => {
        const state = backup.getState();
        const notice = describeBackupNotice(state);
        // bw-cbxp: the pause is a persistent error alert (once per pause), not the one-time warning it was.
        persistentAlerts.sync(
          BACKUP_ALERT_KEY,
          backupAlert(notice, state.kind === 'paused', {
            choose: () => void vscode.commands.executeCommand('beadweaver.backupStore'),
            stop: () => void backupCfg().update('backup.destination', '', vscode.ConfigurationTarget.Workspace),
          }),
        );
        if (!notice) {
          statusBarHub.set('backup', undefined);
          failureNoticed = false;
          return;
        }
        statusBarHub.set('backup', {
          text: '$(cloud-upload) Backup paused',
          tooltip: `${notice.text}\n\nChoices: ${notice.choices.join('; ')}.`,
          actions: [{ label: 'Choose a backup destination', run: () => vscode.commands.executeCommand('beadweaver.backupStore') }],
        });
        // A failed (not paused) backup keeps its one-time warning: it retries by itself, so it is not an alert.
        if (state.kind !== 'paused' && !failureNoticed) {
          failureNoticed = true;
          void vscode.window.showWarningMessage(notice.text, 'Choose another destination', 'Stop backing up').then((c) => {
            if (c === 'Choose another destination') {
              void vscode.commands.executeCommand('beadweaver.backupStore');
            } else if (c === 'Stop backing up') {
              void backupCfg().update('backup.destination', '', vscode.ConfigurationTarget.Workspace);
            }
          });
        }
      };
      const run = async (now: boolean): Promise<void> => {
        const attempt = await (now ? backup.backupNow() : backup.tick()).catch((e: unknown) => ({ kind: 'failed' as const, message: e instanceof Error ? e.message : String(e) }));
        if (attempt.kind !== 'skipped' && attempt.kind !== 'off') {
          output.appendLine(`[store-backup] ${describeAttempt(attempt)}`);
        }
        show();
        if (now) {
          void vscode.window.showInformationMessage(describeAttempt(attempt));
        }
      };
      moveSyncToBackup = async (): Promise<void> => {
        const url = await vscode.window.showInputBox({ title: 'Move to a backup', prompt: 'Where to back the bead store up: a Dolt remote URL or a folder as file:///... . Syncing to the code remote stops once this backup succeeds.', ignoreFocusOut: true });
        if (!url?.trim()) {
          return;
        }
        const stopped = await moveToBackup(
          {
            backUpTo: async (destination) => {
              await backupCfg().update('backup.destination', destination, vscode.ConfigurationTarget.Workspace);
              backup.resume();
              // Naming the destination also starts the change handler's own run; wait that one out rather than call it a failure.
              let attempt = await backup.backupNow();
              for (let i = 0; i < 150 && attempt.kind === 'skipped' && /already running/.test(attempt.reason); i++) {
                await new Promise((r) => setTimeout(r, 2000));
                attempt = await backup.backupNow();
              }
              show();
              return attempt.kind === 'pushed' || attempt.kind === 'up-to-date';
            },
            clearSyncRemote: async () => void (await execBd(['config', 'unset', 'sync.remote'], backupRoot, undefined, await env())),
          },
          url.trim(),
        ).catch((e: unknown) => {
          output.appendLine(`[store-backup] Move to a backup failed: ${e instanceof Error ? e.message : String(e)}`);
          return false;
        });
        void (stopped
          ? vscode.window.showInformationMessage('The bead store is backed up and no longer syncs to the code remote.')
          : vscode.window.showWarningMessage('The backup did not succeed, so the store still syncs to the code remote. Nothing was changed there.'));
      };
      const tick = setInterval(() => void run(false), 5 * 60_000);
      context.subscriptions.push(
        { dispose: () => clearInterval(tick) },
        vscode.workspace.onDidChangeConfiguration((e) => {
          if (e.affectsConfiguration('beadweaver.backup.destination')) {
            backup.resume();
            show();
            void run(false);
          }
        }),
        registerTimed('beadweaver.backupStore', async () => {
          const state = backup.getState();
          const pick = await vscode.window.showQuickPick(
            [
              ...(backupCfg().get<string>('backup.destination', '').trim() ? [{ label: 'Back up now', id: 'now' }] : []),
              { label: 'Choose a destination…', id: 'choose' },
              ...(backupCfg().get<string>('backup.destination', '').trim() ? [{ label: 'Stop backing up', id: 'stop' }] : []),
            ],
            { title: describeBackupStatus(state, Date.now()) },
          );
          if (pick?.id === 'now') {
            await run(true);
          } else if (pick?.id === 'choose') {
            const url = await vscode.window.showInputBox({ title: 'Backup destination', prompt: 'A Dolt remote URL or a folder as file:///... . Only work items are pushed; media and the journal stay here.', ignoreFocusOut: true });
            if (url?.trim()) {
              await backupCfg().update('backup.destination', url.trim(), vscode.ConfigurationTarget.Workspace);
            }
          } else if (pick?.id === 'stop') {
            await backupCfg().update('backup.destination', '', vscode.ConfigurationTarget.Workspace);
          }
        }),
      );
      void run(false);
    } else {
      context.subscriptions.push(registerTimed('beadweaver.backupStore', async () => void vscode.window.showInformationMessage('Nothing to do: no workspace folder.')));
    }
  }
  // bw-gyke.10: both mark the bead pending at once (Delete only once its modal is confirmed).
  const cleanup = cleanupHandlers({
    queue: mergeQueue,
    pending: pendingActions,
    // Deletes commits origin holds that nothing local has: ask first.
    confirmDelete: async (id) =>
      (await vscode.window.showWarningMessage(`Delete origin's bead branch for ${id}? It holds commits nothing local has and none that reached main.`, { modal: true }, 'Delete origin branch')) !== undefined,
    info: (m) => void vscode.window.showInformationMessage(m),
    warn: (m) => void vscode.window.showWarningMessage(m),
    refresh: () => source.requestRefresh(),
  });
  context.subscriptions.push(registerTimed('beadweaver.retryCleanup', (arg?: Parameters<typeof idOf>[0]) => cleanup.retryCleanup(idOf(arg))));
  // bw-mjzh.5 (R9): the two verbs on a Needs You row whose cleanup ended terminal.
  const deleteOriginAnyway = cleanup.deleteOriginBranchAnyway;
  const forgetCleanup = retryCleanupHandler({
    retryCleanup: (id) => mergeQueue.forgetCleanup(id),
    info: (m) => void vscode.window.showInformationMessage(m),
    warn: (m) => void vscode.window.showWarningMessage(m),
    refresh: () => source.requestRefresh(),
  });
  context.subscriptions.push(
    registerTimed('beadweaver.deleteOriginBranchAnyway', (arg?: Parameters<typeof idOf>[0]) => deleteOriginAnyway(idOf(arg))),
    registerTimed('beadweaver.forgetCleanup', (arg?: Parameters<typeof idOf>[0]) => forgetCleanup(idOf(arg))),
  );
  // Revert… (bw-jktu): a human reverts a merged bead and sends it back to its agent, in one action.
  const revertBead = revertBeadHandler({
    show: async (id) => {
      const backend = getRealBackend();
      if (!backend) {
        throw new Error('no bead store is open');
      }
      return backend.show(id);
    },
    prompt: (prefill) => Promise.resolve(vscode.window.showInputBox({ title: 'Revert this bead', prompt: 'Why is it being reverted? The agent sees this when the bead comes back.', value: prefill, ignoreFocusOut: true })),
    revert: async (id, reason) => {
      const backend = getRealBackend();
      const repo = beadsFolder()?.uri.fsPath;
      if (!backend || !repo) {
        throw new Error('no bead store is open');
      }
      return revertMergedBead({ backend, git: gitRevertGit(repo), worktreeDir: (wid) => path.join(repo, '.beads', 'worktrees', wid).split(path.sep).join('/'), now: () => new Date() }, id, reason);
    },
    info: (m) => void vscode.window.showInformationMessage(m),
    warn: (m) => void vscode.window.showWarningMessage(m),
    refresh: () => source.requestRefresh(),
  });
  context.subscriptions.push(registerTimed('beadweaver.revertBead', (arg?: Parameters<typeof idOf>[0]) => revertBead(idOf(arg))));
  // Validations (bw-djaj): the project file's declared table (the older gateCommands / intervalCommands / shadowTiers
  // keys read as aliases into it). The cooldown, cron and condition triggers tick here once a minute against main's tip
  // in a clean checkout; each failing test files or updates a red-main bead (bw-ebra's filing, bisect and revert
  // unchanged). The event triggers are wired above (the queue's gate, shadowRuns); manual is the runValidation verb.
  const validationRepo = () => beadsFolder()?.uri.fsPath;
  // bw-tbws: pruning old run logs never removes one an open Red main bead points at.
  setRunProtection(async () => redMainRunIds(await requireRealBackend().list()));
  // Files the red-main beads of `titles`, then (with a range) bisects them and responds per onPostMergeFailure.
  const fileAndRespond = async (titles: readonly string[], sha: string, since: string | undefined, tier: string, commands: readonly string[], source: string, run?: FilingRun) => {
    const backend = requireRealBackend();
    await fileRedMain(backend, titles, sha, since, tier, run);
    // bw-zwmx.1: with a range, find the commit that broke each test and record it (and its bead) on the red-main bead.
    const repo = validationRepo();
    if (repo && since) {
      // bw-dtux: the search is one run with a step per commit tested, shown in the Checks view while it goes.
      await withCulpritSearch(repo, source, (run) => locateCulprits(backend, { commits: gitCommits(repo), run }, commands, titles));
      // bw-zwmx.2 / bw-zwmx.3: fixForward makes the red-main bead the fix bead; revert (the default) sends the
      // culprit's revert through the merge queue as an ordinary bead.
      await respondToRedMain(
        currentProjectSettings().onPostMergeFailure,
        { backend, git: gitRevertGit(repo), worktreeDir: (id) => path.join(repo, '.beads', 'worktrees', id).split(path.sep).join('/'), now: () => new Date() },
        titles,
      );
    }
  };
  // The full pass (bw-qhkb.6): the `pass` validations, one category at a time against main's tip, one pass at a time.
  const fullPass = new FullPass({
    categories: () => passCategoriesOf(validationsOf(currentProjectSettings())),
    mainTip: async () => {
      const repo = validationRepo();
      return repo ? queueGitFor(repo).mainSha().catch(() => undefined) : undefined;
    },
    run: (sha, c, signal) => runInCleanCheckout(validationRepo() ?? '.', sha, [...c.commands], { timeoutMs: 30 * 60 * 1000, signal }, 'pass', { BW_NO_CACHE: '1' }),
    groupSize: () => currentProjectSettings().passGroupSize,
    // One squash commit per bead on the target (bw-jxjg.2): the merges in (since, sha] are its first-parent commits.
    mergeCount: (since, sha) =>
      new Promise<number>((resolve) => {
        if (!since) {
          resolve(1);
          return;
        }
        cp.execFile('git', ['rev-list', '--count', '--first-parent', `${since}..${sha}`], { cwd: validationRepo() ?? '.', windowsHide: true }, (err, out) => {
          const n = Number.parseInt(out, 10);
          resolve(err || !Number.isFinite(n) ? Number.MAX_SAFE_INTEGER : n); // unreadable: do not stop a run on a guess
        });
      }),
    known: () => knownFailureTitles(requireRealBackend()),
    fileNew: (c, titles, sha, since, run) => fileAndRespond(titles, sha, since, c.name, c.commands, 'pass', run),
    settle: (run, sha, c) => settleRedMain(run, { tier: c.name, source: 'pass', sha, commands: c.commands }),
    state: fileIntervalStateStore(path.join(context.globalStorageUri.fsPath, 'interval-checks', `${projectName(beadsFolder()?.uri.fsPath ?? 'none')}.pass.json`)),
    now: () => Date.now(),
  });
  const fullPassTick = setInterval(() => {
    void fullPass.tick().then(
      (r) => {
        if (r.kind === 'stopping') {
          output.appendLine(`full pass: a bead landed on main while ${r.sha} was running; stopping it and starting again on the new tip`);
        }
        if (r.kind === 'done') {
          output.appendLine(`full pass: main ${r.sha} (since ${r.since ?? 'the start'}): ${r.failed.length ? `failed ${r.failed.join(', ')}; new: ${r.newFailures.join('; ') || 'none'}` : 'green'}`);
          source.requestRefresh();
        }
      },
      (err) => output.appendLine(`full pass: ${err instanceof Error ? err.message : String(err)}`),
    );
  }, 60 * 1000);
  context.subscriptions.push({ dispose: () => clearInterval(fullPassTick) });
  const validations = new Validations({
    table: () => validationsOf(currentProjectSettings()),
    quietWindows: () => currentProjectSettings().quietWindows,
    mainTip: async () => {
      const repo = validationRepo();
      return repo ? queueGitFor(repo).mainSha().catch(() => undefined) : undefined;
    },
    // bw-wxjn: a last-green sha that main's rewritten history no longer contains is not a range start.
    onMain: (commit, tip) =>
      new Promise<boolean>((resolve) => {
        cp.execFile('git', ['merge-base', '--is-ancestor', commit, tip], { cwd: validationRepo() ?? '.' }, (err) => resolve(!err || typeof err.code !== 'number'));
      }),
    run: (sha, v, source) => runInCleanCheckout(validationRepo() ?? '.', sha, v.commands, {}, source),
    check: (command) =>
      new Promise<number>((resolve) => {
        cp.exec(command, { cwd: validationRepo() ?? '.', timeout: 60_000 }, (err) => resolve(err ? (typeof err.code === 'number' ? err.code : 1) : 0));
      }),
    file: (titles, sha, since, v, run) => fileAndRespond(titles, sha, since, v.name, v.commands, 'interval', run),
    // bw-xbqv: a run that no longer fails a red-main bead's test closes that bead.
    settle: (run, sha, v, source) => settleRedMain(run, { tier: v.name, source, sha, commands: v.commands }),
    // The interval alias keeps the file bw-ebra wrote, so a project's last-run state survives the move to the table.
    state: (name) =>
      fileIntervalStateStore(
        path.join(context.globalStorageUri.fsPath, 'interval-checks', `${projectName(beadsFolder()?.uri.fsPath ?? 'none')}${name === 'interval' ? '' : `.${name}`}.json`),
      ),
    now: () => Date.now(),
    report: (m) => output.appendLine(m),
  });
  // Main's GitHub CI (bw-pwhm): read the CI run of main's tip after a merge lands and on a timer; a red job files a red-main
  // bead (fixForward / revert as for a local failure), a green run closes the ones it shows fixed. Independent of `githubCi`.
  const mainCiHost = ghCiHost(() => beadsFolder()?.uri.fsPath ?? process.cwd());
  const mainCiWatch = new MainCiWatch({
    host: mainCiHost,
    mainTip: async () => {
      const repo = validationRepo();
      return repo ? queueGitFor(repo).mainSha().catch(() => undefined) : undefined;
    },
    mainBranch: () => {
      const folder = beadsFolder()?.uri.fsPath;
      return folder ? resolveMainRefAsync(folder) : 'main';
    },
    file: async (titles, sha, since, run) => {
      const backend = requireRealBackend();
      await fileRedMain(backend, titles, sha, since, MAIN_CI_TIER, run);
      const repo = validationRepo();
      if (repo && since) {
        // No local command to bisect with: the one merge in the range is the culprit, several leave it unnamed.
        await recordSoleCulprit(backend, gitCommits(repo), titles);
        await respondToRedMain(
          currentProjectSettings().onPostMergeFailure,
          { backend, git: gitRevertGit(repo), worktreeDir: (id) => path.join(repo, '.beads', 'worktrees', id).split(path.sep).join('/'), now: () => new Date() },
          titles,
        );
      }
    },
    settle: async (run, sha) => {
      const closed = await closeFixedRedMain(requireRealBackend(), run, { tier: MAIN_CI_TIER, source: 'github-ci', sha }, undefined);
      if (closed.length > 0) {
        output.appendLine(`main CI: closed fixed red-main beads ${closed.join(', ')}`);
      }
    },
    logDir: () => path.join(context.globalStorageUri.fsPath, 'main-ci-logs'),
    onMain: (commit, tip) =>
      new Promise<boolean>((resolve) => {
        cp.execFile('git', ['merge-base', '--is-ancestor', commit, tip], { cwd: validationRepo() ?? '.' }, (err) => resolve(!err || typeof err.code !== 'number'));
      }),
    state: fileIntervalStateStore(path.join(context.globalStorageUri.fsPath, 'interval-checks', `${projectName(beadsFolder()?.uri.fsPath ?? 'none')}.main-ci.json`)),
    now: () => Date.now(),
  });
  const watchMainCi = () =>
    void mainCiWatch.tick().then(
      (r) => {
        if (r.kind === 'red') {
          output.appendLine(`main CI: ${r.sha} red, filed: ${r.titles.join('; ')}`);
          source.requestRefresh();
        } else if (r.kind === 'green') {
          source.requestRefresh();
        }
      },
      (err) => output.appendLine(`main CI: ${err instanceof Error ? err.message : String(err)}`),
    );
  const mainCiTimer = setInterval(watchMainCi, 60 * 1000);
  context.subscriptions.push({ dispose: () => clearInterval(mainCiTimer) });
  const logValidation = (r: { name: string; kind: string; sha?: string; titles?: string[] }, origin: string) => {
    if (r.kind === 'green' || r.kind === 'red') {
      output.appendLine(`validation ${r.name} (${origin}): main ${r.sha} ${r.kind === 'green' ? 'green' : `red, filed: ${(r.titles ?? []).join('; ')}`}`);
      source.requestRefresh();
    }
  };
  const VALIDATION_TICK_MS = 60 * 1000;
  const validationTick = setInterval(() => {
    void validations.tick().then(
      (rs) => rs.forEach((r) => logValidation(r, 'scheduled')),
      (err) => output.appendLine(`validations: ${err instanceof Error ? err.message : String(err)}`),
    );
  }, VALIDATION_TICK_MS);
  context.subscriptions.push({ dispose: () => clearInterval(validationTick) });
  // Run Validation… (bw-djaj): a named manual validation, now, on main's tip, same filing; source "manual" in the run log.
  context.subscriptions.push(
    registerTimed('beadweaver.runValidation', async (name?: string) => {
      const manual = validationsOf(currentProjectSettings()).filter((v) => v.trigger === 'manual');
      if (manual.length === 0) {
        void vscode.window.showInformationMessage('No manual validations are declared in the project settings file.');
        return;
      }
      const chosen = name ?? (await vscode.window.showQuickPick(manual.map((v) => ({ label: v.name, description: v.commands.join(' && ') })), { title: 'Run validation on main' }))?.label;
      if (!chosen) {
        return;
      }
      output.appendLine(`validation ${chosen} (manual): running`);
      const r = await validations.runManual(chosen);
      logValidation(r, 'manual');
      void vscode.window.showInformationMessage(
        r.kind === 'green' ? `Validation ${chosen} is green on main.` : r.kind === 'red' ? `Validation ${chosen} is red on main; filed: ${(('titles' in r && r.titles) || []).join('; ')}` : `Validation ${chosen} did not run (${r.kind}).`,
      );
    }),
  );
  // Install Explainer Checks (bw-zjde): the explainer dry runs as post-merge validations, written to the local project
  // settings file because `validations` is not repo-settable. Existing entries of the same name are left as they are.
  context.subscriptions.push(
    registerTimed('beadweaver.installExplainerValidations', async () => {
      const workspace = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      if (!workspace) {
        void vscode.window.showInformationMessage('Open the Beadweaver folder first: the explainer checks are written to its project settings.');
        return;
      }
      const { added, kept } = addProjectValidations(beadweaverHome(), projectName(workspace), EXPLAINER_VALIDATIONS);
      output.appendLine(`explainer checks: added ${added.join(', ') || 'none'}; already declared ${kept.join(', ') || 'none'}`);
      void vscode.window.showInformationMessage(
        added.length > 0 ? `Added ${added.length} explainer check(s) that run after a merge touching the takes' files: ${added.join(', ')}.` : 'The explainer checks are already declared.',
      );
    }),
  );
  const checkMerges = async () => {
    try {
      const issues = await source.get();
      await mergeWatch.check(issues);
      if ((await mergeQueue.process(issues)).length > 0) {
        source.requestRefresh();
        watchMainCi(); // bw-pwhm: a merge was pushed; its CI run is the one to read
      }
      if ((await waitQueue.process(issues)).some((o) => o.kind === 'started')) {
        source.requestRefresh();
      }
    } catch {
      // an unreadable snapshot is the views' error to show, not the merge watcher's
    }
  };
  // Two folders on one shared-server database lock each other out: warn once per distinct collision (bw-qscg).
  const warnedCollisions = new Set<string>();
  const checkCollisions = () => {
    const profiles = (vscode.workspace.workspaceFolders ?? []).map((f) => readStorageProfile(rootOf(f).fsPath)).filter((p): p is StorageIdentity => !!p);
    for (const c of findCollisions(profiles)) {
      if (!warnedCollisions.has(c.message)) {
        warnedCollisions.add(c.message);
        void vscode.window.showWarningMessage(c.message);
      }
    }
  };
  checkCollisions();
  // Beads the Launch gate holds (bw-uvke.12): ready, not yet started, waiting on Approve launch. Recomputed on each store
  // change from the raw issues (the model keeps no metadata); the views are told only when the set moves.
  let launchRows: NeedsYouChild[] = [];
  let launchRowsKey = '';
  const refreshLaunchRows = (): Promise<void> => traceAsync('launchRows', 'refresh', undefined, async (): Promise<void> => {
    const folder = beadsFolder()?.uri.fsPath;
    const ready = new Set(store.model?.queue ?? []);
    let rows: NeedsYouChild[] = [];
    if (folder && ready.size > 0) {
      // Layers read once per refresh, off the host thread (bw-btnm): not a sync `git show` per ready bead.
      const hold = await launchHoldReaderAsync({ home: beadweaverHome(), name: projectName(folder), repoRoot: folder });
      const issues = (await source.get()).filter((i) => ready.has(i.id) && i.status === 'open' && !(i.labels ?? []).some(isDispatchLabel));
      rows = launchApprovalRows(checkEligibility(issues, undefined, hold).ineligible);
    }
    const key = rows.map((r) => r.id).join(',');
    if (key !== launchRowsKey) {
      launchRows = rows;
      launchRowsKey = key;
      source.notify();
    }
  });
  context.subscriptions.push(store.onDidChange(() => void refreshLaunchRows().catch(() => undefined)));
  // bw-gyke.6: a pending action that stops reporting is ended by a timer and listed under Needs you as not finished.
  const needsYouExtraRows = (): NeedsYouChild[] => [...launchRows, ...timedOutActionRows(pendingActions.timedOut(), store.model?.items)];
  const expiryTimer = setInterval(() => pendingActions.expire(), 10_000);
  context.subscriptions.push({ dispose: () => clearInterval(expiryTimer) });
  context.subscriptions.push(pendingActions.onDidChange(() => stateChanged.fire()));
  const activeBeadsProvider = activeBeadsTree(store, cityAsks, pendingActions, () => guardFrictionAlert, undefined, () => capacityAsk, needsYouExtraRows);
  // The native trees report a row's arrival to the state samples (bw-pjwd.3, bw-pjwd.5): a proxy, never forced.
  const treeModelContent = () => stateDigestFor(treeModelReader(() => store.model, pendingActions));
  const activeBeadsObserved = new LatencyTreeProvider<Parameters<typeof activeBeadsProvider.getTreeItem>[0], vscode.TreeItem>(activeBeadsProvider, actionLatency, 'activeBeads', treeRowDigest(() => store.model, pendingActions), treeModelContent);
  // bw-unhg: a refresh VS Code rejects ("No tree item with id ... found") never reaches the provider; fire it again until the root is asked for.
  let activeBeadsVisible = false;
  const activeBeadsHealing = new SelfHealingTreeProvider(activeBeadsObserved, { visible: () => activeBeadsVisible });
  const activeBeadsView = vscode.window.createTreeView<Parameters<typeof activeBeadsProvider.getTreeItem>[0]>(ACTIVE_BEADS_VIEW_ID, { treeDataProvider: activeBeadsHealing });
  activeBeadsVisible = activeBeadsView.visible;
  context.subscriptions.push(activeBeadsHealing, activeBeadsView.onDidChangeVisibility((e) => void (activeBeadsVisible = e.visible)));
  // bw-szyr.5: the pane opens at the bottom of Working, once (a refresh never moves it); Jump to now brings it back.
  const workingReveal = new WorkingReveal(activeBeadsView, activeBeadsProvider);
  context.subscriptions.push(activeBeadsView.onDidChangeVisibility(() => void workingReveal.onShown()), store.onDidChange(() => void workingReveal.onShown()));
  const epicsProvider = epicsTree(store, pendingActions, context.workspaceState, cityAsks);
  const epicsObserved = new LatencyTreeProvider<Parameters<typeof epicsProvider.getTreeItem>[0], vscode.TreeItem>(epicsProvider, actionLatency, 'epics', treeRowDigest(() => store.model, pendingActions), treeModelContent);
  const epicsView = vscode.window.createTreeView<Parameters<typeof epicsProvider.getTreeItem>[0]>(EPICS_VIEW_ID, { treeDataProvider: epicsObserved });
  // Expansion is read from the views' own events, never by expanding: Done and every epic start collapsed.
  const activeBeadsExpansion = new TreeExpansion<{ id?: string }>(activeBeadsView as never, (n) => n.id ?? '', (id) => id !== 'active.done');
  const epicsExpansion = new TreeExpansion<{ id?: string; label?: string }>(epicsView as never, (n) => n.id ?? `band.${n.label ?? ''}`, (id) => id.startsWith('band.'));
  context.subscriptions.push(activeBeadsObserved, epicsObserved, activeBeadsExpansion, epicsExpansion);
  // GitHub CI (bw-uwjy): read when the user opens the Checks view or presses Refresh, and re-read only while a run is unfinished.
  const ciHost = ghCiHost(() => beadsFolder()?.uri.fsPath ?? process.cwd());
  const ciWatcher = new CiWatcher(ciHost, () => void backgroundRuns.refresh());
  // bw-txze: a visible view also re-reads when main's head moves and every five minutes; a hidden view reads nothing.
  const ciPoll = setInterval(
    () =>
      void ciWatcher
        .tick({
          visible: checksView.visible,
          mainHead: async () => {
            const root = beadsFolder()?.uri.fsPath;
            return root ? gitLocalMainGit(runGit, root, await resolveMainRefAsync(root)).landedTip() : undefined;
          },
        })
        .catch(() => undefined),
    CHECKS_POLL_SECONDS * 1000,
  );
  context.subscriptions.push({ dispose: () => clearInterval(ciPoll) });
  // Background runs (bw-caxn): the test-slot runs no session owns, from the slot files and the shared run log.
  const backgroundRuns: BackgroundRunsProvider = new BackgroundRunsProvider({
    ci: {
      snapshot: () => ciWatcher.snapshot(),
      mainWatch: () => {
        const s = mainCiWatch.status();
        return s.watching ? undefined : s.message;
      },
      mainBranch: () => {
        const folder = beadsFolder()?.uri.fsPath;
        return folder ? resolveMainRefAsync(folder) : 'main';
      },
    },
    project: () => {
      const folder = beadsFolder()?.uri.fsPath;
      return folder ? projectName(folder) : undefined;
    },
    logFile: () => {
      const folder = beadsFolder()?.uri.fsPath;
      return folder ? runLogFile(folder) : undefined;
    },
    runsDir: async () => {
      const folder = beadsFolder()?.uri.fsPath;
      return folder ? runsDir(folder) : undefined;
    },
    redMainTests: async () =>
      new Set(
        (await source.get())
          .filter((i) => i.status !== 'closed')
          .map((i) => i.metadata?.[META_RED_TEST])
          .filter((t): t is string => typeof t === 'string' && t !== ''),
      ),
    mainHead: async () => {
      const root = beadsFolder()?.uri.fsPath;
      return root ? gitLocalMainGit(runGit, root, await resolveMainRefAsync(root)).landedTip() : undefined;
    },
    redMainBeads: async () => redMainBeadsOf(await source.get()),
    // Merged or closed: a failed run of such a bead is no longer wrong (the Failed group).
    settledBeads: () => settledBeadsOf(source),
    notify: (message) => void vscode.window.showWarningMessage(message),
  });
  // `main red` in the status bar while main is red; selecting it shows the Checks view (bw-dtux).
  const syncMainStatus = (): void => statusBarHub.set('main', mainStatusSegment(backgroundRuns.mainConditionNow(), () => vscode.commands.executeCommand(`${BACKGROUND_RUNS_VIEW_ID}.focus`)));
  const checksView = vscode.window.createTreeView(BACKGROUND_RUNS_VIEW_ID, { treeDataProvider: backgroundRuns });
  context.subscriptions.push(backgroundRuns.onDidChangeMain(syncMainStatus), backgroundRuns, checksView);
  // Opening the view is the user asking: one read if none was made in the last five minutes. A closed view reads nothing.
  let ciReadAt = 0;
  const readCi = (force: boolean): void => {
    if (force || Date.now() - ciReadAt > 5 * 60_000) {
      ciReadAt = Date.now();
      void ciWatcher.refresh().catch(() => undefined);
    }
  };
  context.subscriptions.push(checksView.onDidChangeVisibility((e) => e.visible && readCi(false)));
  if (checksView.visible) {
    readCi(false);
  }
  const ciLogDir = path.join(os.tmpdir(), 'beadweaver-ci-logs');
  context.subscriptions.push(
    registerTimed(REFRESH_CI_COMMAND, () => readCi(true)),
    // Open on GitHub: the run's (or job's) page in the browser. Only an https GitHub page is opened.
    registerTimed(OPEN_CI_RUN_COMMAND, async (arg?: { url?: string }) => {
      if (arg?.url && /^https:\/\//.test(arg.url)) {
        await vscode.env.openExternal(vscode.Uri.parse(arg.url));
      }
    }),
    // Open Log on a failed job: fetches that job's failed log through gh, then opens it like any run log. A fetch that fails
    // is written into the log's text, so no error message pops up.
    registerTimed(OPEN_CI_JOB_LOG_COMMAND, async (arg?: { runId?: number; name?: string; job?: { id: number; name: string } }) => {
      if (arg?.runId !== undefined && arg.job) {
        const file = await writeJobLog(ciHost, { id: arg.runId, name: arg.name ?? 'workflow' }, { id: arg.job.id, name: arg.job.name, state: 'failed' }, ciLogDir);
        await openRunLog(file);
      }
    }),
  );
  // Open Log (bw-ubrt): a run's full log as a read-only tab that grows while the run is going; paths in it link to the repo.
  const runLogs = new RunLogProvider(() => beadsFolder()?.uri.fsPath);
  // Its controller registers no run profile, so nothing it adds to Test Explorer can start a run.
  const failedTests = new FailedTestResults(() => [beadsFolder()?.uri.fsPath, ...(vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.fsPath)].filter((p): p is string => !!p));
  context.subscriptions.push(
    runLogs,
    vscode.workspace.registerTextDocumentContentProvider(RUN_LOG_SCHEME, runLogs),
    vscode.languages.registerDocumentLinkProvider({ scheme: RUN_LOG_SCHEME }, runLogs),
    // From a Checks row it opens that row's log; from an overflow menu, the Dispatch view's icon row or the palette
    // (no row) it offers the runs the Checks view lists (bw-tcqa).
    registerTimed(OPEN_RUN_LOG_COMMAND, async (row?: { logPath?: string; line?: number }) => {
      if (row?.logPath) {
        await openRunLog(row.logPath, row.line);
        return;
      }
      await backgroundRuns.refresh();
      const picks = runLogPicks(backgroundRuns.current());
      if (picks.length === 0) {
        void vscode.window.showInformationMessage('No check has a log to open yet. Checks appear in the Checks view while they run and for six hours after.');
        return;
      }
      const chosen = await vscode.window.showQuickPick(picks, { placeHolder: 'Open the log of a check' });
      if (chosen) {
        await openRunLog(chosen.logPath);
      }
    }),
    // A failed test under a step (bw-hxaa): click shows it in Test Results; Go to Test and Copy Failure are its menu.
    failedTests,
    registerTimed(SHOW_FAILED_TEST_COMMAND, async (arg?: FailedTestArg) => {
      if (arg?.failure) {
        await failedTests.show(arg);
      }
    }),
    registerTimed(GO_TO_TEST_COMMAND, async (arg?: FailedTestArg) => {
      if (arg?.failure) {
        await failedTests.goTo(arg.failure);
      }
    }),
    registerTimed(COPY_FAILURE_COMMAND, async (arg?: FailedTestArg) => {
      if (arg?.failure) {
        await failedTests.copy(arg.failure);
      }
    }),
    // Show All Runs for This Bead (bw-vezu): a Checks row's bead, its panel opened at the Runs list.
    registerTimed(SHOW_BEAD_RUNS_COMMAND, async (row?: { bead?: string }) => {
      if (row?.bead) {
        openBead(row.bead).showRuns();
      }
    }),
  );
  context.subscriptions.push(...registerIssueFilterCommands(epicsProvider, epicsView));
  const revealEpic = async (id: string): Promise<boolean> => {
    const node = epicsProvider.findEpic(id);
    if (!node) {
      return false;
    }
    try {
      await epicsView.reveal(node, { select: true, focus: false, expand: true });
      return true;
    } catch {
      return false;
    }
  };
  // A group header (Working, Needs You, Done: bw-hbeg) has an `id` too, but selecting it is not selecting a bead:
  // excluded the same way a `{ message }` row already is.
  const selectedId = (row: unknown): string | undefined => {
    const node = row as { id?: string; kind?: string } | undefined;
    return node && 'id' in node && node.kind !== 'activeBeadsGroup' && node.kind !== 'needsYouGroup' && node.kind !== 'landed' ? node.id : undefined;
  };
  // bw-ysaa: a visible tree's selected row stands in when no selection change was heard (inline action, right-click on the selected row).
  const visibleSelection = (view: { visible: boolean; selection: readonly unknown[] }) => (view.visible ? selectedId(view.selection[0]) : undefined);
  const rowFocus = new RowFocus(undefined, undefined, () => visibleSelection(activeBeadsView) ?? visibleSelection(epicsView));
  const verbSurface = new VerbSurface([
    { id: ACTIVE_BEADS_VIEW_ID, visible: () => activeBeadsView.visible, selected: () => selectedId(activeBeadsView.selection[0]) },
    { id: EPICS_VIEW_ID, visible: () => epicsView.visible, selected: () => selectedId(epicsView.selection[0]) },
  ]);
  const reveal = async (id: string): Promise<boolean> => {
    const node = activeBeadsProvider.find(id);
    if (!node) {
      return false;
    }
    try {
      await activeBeadsView.reveal(node, { select: true, focus: false });
      return true;
    } catch {
      // the tree re-rendered under us: not worth failing the command for
      return false;
    }
  };
  const learnExportConfig = async () => {
    const folder = beadsFolder();
    if (!folder) {
      return;
    }
    const root = folder.uri.fsPath;
    const config = await readExportConfig(execBd, root, workspaceEnv(root, context.secrets), outsideStoreDir(beadweaverHome(), root));
    exportConfig.set(root, config);
    if (config.auto) {
      void source.invalidate();
      return;
    }
    const asked = { home: beadweaverHome(), repoRoot: root, tracked: await beadsTrackedAsync(root) };
    // The older per-workspace dismissal (VS Code storage) is still honoured; new answers go to the home file or the team setting.
    const legacy = Boolean(context.workspaceState.get(`beadweaver.snapshotPromptDismissed:${root}`));
    const teamSetting = vscode.workspace.getConfiguration('beadweaver').get<boolean>('snapshot.promptOnOpen', true);
    if (context.extensionMode === vscode.ExtensionMode.Test || !shouldPrompt({ ...asked, teamSetting, legacyDismissed: legacy })) {
      return;
    }
    const choice = await vscode.window.showInformationMessage(promptText(asked), 'Enable', "Don't ask again");
    if (choice === 'Enable') {
      await vscode.commands.executeCommand('beadweaver.enableSnapshotReads');
    } else if (choice) {
      // Ask who the answer is for; the team answer is a committed workspace setting, so Stealth is only ever offered "just me".
      const scopes = dismissScopes(asked);
      const who = scopes.length === 1 ? 'me' : await vscode.window.showInformationMessage("Don't ask again for:", { modal: false }, 'Just me', 'Everyone on this repo').then((p) => (p === 'Everyone on this repo' ? 'team' : p === 'Just me' ? 'me' : undefined));
      if (who === 'team') {
        await vscode.workspace.getConfiguration('beadweaver').update('snapshot.promptOnOpen', false, vscode.ConfigurationTarget.Workspace);
      } else if (who === 'me') {
        dismissForMe(asked.home, root);
      }
    }
  };
  void learnExportConfig();
  // The Now tab's own "last looked" timestamp (bw-vkgh.2): per-workspace, untracked.
  const NOW_LAST_LOOK_KEY = 'beadweaver.now.lastLookAt';
  const nowLastLookAt = {
    get: () => context.workspaceState.get<number>(NOW_LAST_LOOK_KEY),
    set: (ms: number) => void context.workspaceState.update(NOW_LAST_LOOK_KEY, ms),
  };
  // The Dispatch and Planning panels' selection, focus, tab and filters across a reload (bw-1wr.12): per-workspace, untracked.
  const memento = <T>(key: string) => ({ get: () => context.workspaceState.get(key), set: (state: T) => void context.workspaceState.update(key, state) });
  const dispatchViewState = memento<DispatchPanelState>(DISPATCH_STATE_KEY);
  const openDispatch = () =>
    DispatchPanel.show({
      store,
      extensionUri: context.extensionUri,
      execute: (command, ...args) => (verbSurface.markWebview('dispatch'), vscode.commands.executeCommand(command, ...args)),
      reveal,
      reorder: (id, before, after) => actions.reorder(id, before, after),
      slingProgress,
      lastLookAt: nowLastLookAt,
      output,
      viewState: dispatchViewState,
      asks: cityAsks,
      verbLog,
    });
  const openPlanner = () =>
    PlannerPanel.show({
      store,
      extensionUri: context.extensionUri,
      execute: (command, ...args) => vscode.commands.executeCommand(command, ...args),
      reveal,
      slingProgress,
    });
  const openPlanning = () =>
    PlanningPanel.show({
      store,
      extensionUri: context.extensionUri,
      execute: (command, ...args) => vscode.commands.executeCommand(command, ...args),
      viewState: memento<PlanningPanelState>(PLANNING_STATE_KEY),
      reveal,
    });
  const strip = new DispatchStripProvider({ store, extensionUri: context.extensionUri, asks: cityAsks, folderState: () => {
    // A Stealth repo keeps its store outside the folder (bw-feqw): no `.beads` there is not "not set up".
    const f = beadsFolder();
    return f && !isStealth(beadweaverHome(), f.uri.fsPath) ? classifyFolder(f.uri.fsPath) : 'ready';
  }, friction: () => guardFrictionAlert, capacityAsk: () => capacityAsk, launchRows: needsYouExtraRows,
    // The sidebar search box (bw-fffn): one match opens through Show Bead…, several ask, none says so.
    search: (text) =>
      runBeadSearch(text, {
        model: () => store.model,
        show: async (id) => void (await vscode.commands.executeCommand('beadweaver.showBead', id)),
        pick: async (matches) =>
          (await vscode.window.showQuickPick(
            matches.map((m) => ({ label: `${m.kind === 'epic' ? '$(layers) ' : ''}${m.id} ${m.title}`, description: m.kind === 'closed' ? 'Closed' : m.kind === 'epic' ? 'Epic' : undefined, id: m.id })),
            { placeHolder: 'Show which bead?', matchOnDescription: true },
          ))?.id,
        inform: (m) => void vscode.window.showInformationMessage(m),
      }) });
  stateViewRegs = () => [
    ...panelStateViews(() => strip),
    activeBeadsStateView((id) => activeBeadsProvider.find(id), (id) => { const n = activeBeadsProvider.find(id); const parent = n ? activeBeadsProvider.getParent(n) : undefined; return parent && 'id' in parent ? parent.id : undefined; }, activeBeadsExpansion),
    epicsStateView(() => store.model, epicsExpansion),
  ];
  void store.refresh();
  let watching = watchBeads(source);
  // The workspace folders or `beadweaver.repository.path` changed: every surface now reads another `.beads`.
  const rebind = () => {
    shared = undefined;
    checkCollisions();
    watching.dispose();
    watching = watchBeads(source);
    void source.invalidate();
    void learnExportConfig();
  };
  source.startSafetyPoll(CHECK_EVERY_MS);
  void checkMerges();
  // A plain `git merge` of a held bead's branch writes no bead, so it never changes the snapshot
  // and never fires onDidChange below; this safety poll catches it within one interval (bw-gtnn).
  mergeWatch.startPoll(CHECK_EVERY_MS, () => source.get());

  context.subscriptions.push(
    registerDispatchStatus({
      store,
      hub: statusBarHub,
      asks: cityAsks,
      friction: () => guardFrictionAlert,
      capacityAsk: () => capacityAsk,
      launchRows: needsYouExtraRows,
      setBadge: (badge) => (activeBeadsView.badge = badge),
      notifyOn: () => vscode.workspace.getConfiguration('beadweaver').get('notifications.notifyOn'),
      // A session waiting on the human (bw-eptd.2) offers Show session on its notification.
      notify: (message, entry) =>
        void vscode.window.showInformationMessage(message, ...notificationActions(entry)).then((pick) => {
          if (pick === SHOW_SESSION_ACTION) {
            void vscode.commands.executeCommand('beadweaver.showSessionBead', entry.id);
          }
        }),
      toolVersion: () => toolVersionGap,
      localMainBehind: () => localMainBehind,
    }),
    registerMetricsStatus({
      hub: statusBarHub,
      breaches: () => metricBreaches,
      runReport: () => {
        const root = beadsFolder()?.uri.fsPath;
        if (!root) {
          void vscode.window.showWarningMessage('Beadweaver: open the repo with the bead store to run the metrics report.');
          return;
        }
        const terminal = vscode.window.createTerminal({ name: 'Beadweaver Metrics', cwd: root });
        terminal.show();
        terminal.sendText(metricsReportCommand(root));
      },
      onDidChange: (cb) => source.onDidChange(cb),
      state: context.globalState,
      snoozeHours: () => vscode.workspace.getConfiguration('beadweaver').get<number>('metrics.snoozeHours', 24),
    }),
    activeBeadsProvider,
    activeBeadsView,
    source,
    source.onDidChange(() => void checkMerges()),
    { dispose: () => stallMonitor.stop() },
    { dispose: () => mergeWatch.stopPoll() },
    { dispose: () => watching.dispose() },
    store,
    epicsProvider,
    epicsView,
    activeBeadsView.onDidChangeSelection((e) => {
      const id = selectedId(e.selection[0]);
      rowFocus.note(id);
      store.select(id);
    }),
    epicsView.onDidChangeSelection((e) => rowFocus.note(selectedId(e.selection[0]))),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('beadweaver')) {
        void store.refresh();
      }
    }),
    // Agent sling (bw-gebv): the workspace's pipe, answered by the Sling verb's own handler once registerDispatchCommands hands it over.
    agentSlingServer(beadsFolder()?.uri.fsPath, () => agentSlingHandler),
    ...registerDispatchCommands({
      provideAgentSling: (sling) => {
        agentSlingHandler = sling;
      },
      verbLog,
      recentFocus: () => rowFocus.focused(),
      surface: () => verbSurface.describe(),
      store,
      actions,
      showOnGraph: (id) => openDispatch().reveal(id),
      reveal,
      revealEpic,
      refresh,
      reportSlingProgress: (id, phase) => slingProgress.progress(id, phase),
      reportSlingDone: (id, ok, info) => slingProgress.done(id, ok, info),
      pending: pendingActions,
      // Show session / Hide session (bw-eptd.2): every Lite session runs hidden until one of these asks for it.
      sessions: {
        show: (id) => requireLauncher().showSession(id),
        hide: (id) => requireLauncher().hideSession(id),
      },
      openDiff: async (id) => {
        const backend = getRealBackend();
        if (!backend) {
          throw new Error('No folder is open');
        }
        const r = await diffIfAwaitingMerge(backend, id, gitBranchDiff(beadsFolder()?.uri.fsPath ?? '.'), recordedTarget(beadsFolder()?.uri.fsPath ?? '.'));
        if (!r.ok) {
          return r;
        }
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'diff', content: r.diff === '' ? `No changes on ${r.branch} relative to main.` : r.diff }));
        return { ok: true };
      },
      showReview: async (text) => {
        await vscode.window.showTextDocument(await vscode.workspace.openTextDocument({ language: 'markdown', content: text }), { preview: false });
      },
      openDecision: (id) => {
        openDecision(id);
      },
      latency: formLatency,
      stateLatency,
      openCloseout: (epicId) => {
        openCloseout(epicId);
      },
      openOutput: (id, session, cwd) => sessionOutputs.open(id, transcriptPath(claudeConfigDir(), cwd, session)),
      copy: (text) => vscode.env.clipboard.writeText(text),
      readClipboard: () => vscode.env.clipboard.readText(),
      peek: (id) => openDispatch().peek(id),
      spotlight: (request) => openDispatch().spotlight(request),
      openSlingPreview: async (epicId) => {
        await SlingPreviewPanel.open(epicId, {
          listIssues: () => requireRealBackend().list(),
          preflight: () => requireLauncher().preflight(),
          cap: () => prefs().cap,
          // bw-stxq.6: the expected cost in the unit this user is billed in.
          costOptions: () => ({
            billingMode: classifyBilling({ env: process.env, apiKeyHelper: claudeSettingsHaveApiKeyHelper(beadsFolder()?.uri.fsPath), reading: capacityStore.latest() }),
            priceMultiplier: validPriceMultiplier(vscode.workspace.getConfiguration('beadweaver').get('cost.priceMultiplier')),
            readings: capacityHistory?.readings(),
          }),
          // Confirm's one sling (bw-xuhh AC8): the whole epic sling runs under a Window progress notification,
          // and each child's phase/outcome is relayed to whichever cockpit surface is open, same as any other sling.
          slingEpic: (id) =>
            Promise.resolve(
              vscode.window.withProgress({ location: vscode.ProgressLocation.Window, title: `Starting epic ${id}…` }, (progress) =>
                actions.slingEpic(
                  id,
                  (childId, phase) => {
                    slingProgress.progress(childId, phase);
                    progress.report({ message: `${childId}: ${phase}` });
                  },
                  (r) => slingProgress.done(r.id, r.launched, { queued: 'queued' in r && r.queued === true, message: r.launched ? undefined : r.message }),
                ),
              ),
            ),
          showError: (m) => void vscode.window.showErrorMessage(m),
          onConfirmed: (id, results) => {
            reportSlingEpic(id, results);
            refresh();
          },
        });
      },
    }),
    sessionOutputs,
    // bw-suxd.4: bead ids in a session's output document link to Act on Bead… (docs/design/bead-mentions.md).
    registerSessionOutputLinks(store),
    ...registerIssueCommands({ getBackend: getRealBackend, actions: issueActions, openBead, openCreateForm, pending: pendingActions }),
    { dispose: () => terminals.dispose() },
    vscode.workspace.onDidChangeWorkspaceFolders(rebind),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('beadweaver.repository.path')) {
        rebind();
      }
    }),
    vscode.window.registerWebviewViewProvider(DISPATCH_STRIP_VIEW_ID, strip),
    strip,
    registerTimed('beadweaver.selectRepository', () => selectRepository(vscode.window, vscode.workspace, { home: beadweaverHome(), onSaved: rebind })),
    registerTimed('beadweaver.projectSettings', async () => {
      const file = await openProjectSettings({
        home: beadweaverHome(),
        workspace: vscode.workspace.workspaceFolders?.[0]?.uri.fsPath,
        open: (f) => vscode.window.showTextDocument(vscode.Uri.file(f)),
      });
      if (!file) {
        void vscode.window.showWarningMessage('Open a project folder first: project settings are kept per project.');
      }
      return file;
    }),
    // The Gates page (bw-uvke.1): today's lifecycle and fixed gates, read-only, from the project's real settings.
    registerTimed('beadweaver.showGates', () => {
      const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
      return GatesPanel.show({
        settings: () => {
          const s = folder ? readProjectSettings(beadweaverHome(), projectName(folder)) : defaultProjectSettings();
          return { validations: validationsOf(s), mergePath: s.mergePath, onPostMergeFailure: s.onPostMergeFailure };
        },
        policySource: () => ({ home: beadweaverHome(), name: folder ? projectName(folder) : '', ...(folder ? { repoRoot: folder } : {}) }),
        beads: () => requireRealBackend().list(),
        edit: gatesEditDeps(gatesEnv()),
      });
    }),
    registerTimed('beadweaver.enableSnapshotReads', async () => {
      const folder = beadsFolder();
      if (!folder) {
        void vscode.window.showWarningMessage('No Beads workspace (.beads) in this folder.');
        return;
      }
      const root = folder.uri.fsPath;
      try {
        await enableExport(execBd, root, workspaceEnv(root, context.secrets));
      } catch (err) {
        void vscode.window.showErrorMessage(`Could not enable the snapshot: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      exportConfig.set(root, await readExportConfig(execBd, root, workspaceEnv(root, context.secrets), outsideStoreDir(beadweaverHome(), root)));
      void source.invalidate();
      void vscode.window.showInformationMessage('Snapshot reads enabled (export.auto on, 1 s interval); .beads/config.yaml changed.');
    }),
    registerTimed('beadweaver.refreshIssues', () => void source.refresh()),
    // The wait queue's capacity ask (bw-yjdk.4): answered from the Needs You row.
    registerTimed('beadweaver.capacityAskContinue', () => answerCapacityAsk('continue')),
    registerTimed('beadweaver.capacityAskContinueOne', () => answerCapacityAsk('continue-one')),
    registerTimed('beadweaver.capacityAskHold', () => answerCapacityAsk('hold')),
    // The guard-friction row's verbs (bw-vzgs.8).
    registerTimed('beadweaver.showGuardFrictionReport', async () => {
      const run = readLastRun(beadweaverHome());
      if (!run) {
        void vscode.window.showInformationMessage('No guard-friction check has run yet.');
        return;
      }
      await vscode.window.showTextDocument(vscode.Uri.file(run.report), { preview: false });
    }),
    registerTimed('beadweaver.fileGuardFrictionBeads', async () => {
      const deps = guardFrictionDeps();
      if (!deps) {
        return;
      }
      const FILE = 'File beads';
      const { applied, result } = await fileBeads(deps, async (alert) => {
        const n = alert.newClasses.length;
        const r = alert.regressed.length;
        const what = [n > 0 ? `file ${n} bug${n === 1 ? '' : 's'} (${alert.newClasses.map((c) => c.key).join(', ')})` : '', r > 0 ? `note ${r} regression${r === 1 ? '' : 's'} on the fixing bead` : '']
          .filter(Boolean)
          .join(' and ');
        const pick = await vscode.window.showWarningMessage(`Run friction-file --apply? It will ${what} in this workspace's bead store.`, { modal: true }, FILE);
        return pick === FILE;
      });
      guardFrictionAlert = frictionAlert(readLastRun(deps.home));
      source.notify();
      if (result && !applied) {
        void vscode.window.showErrorMessage(`friction-file --apply failed (exit ${result.code}): ${result.stderr.trim().split(/\r?\n/).pop() ?? ''}`);
      } else if (applied) {
        void source.refresh();
      }
    }),
    registerTimed('beadweaver.openIssuesList', openIssuesList),
    registerTimed('beadweaver.browseLabels', browseLabels),
    registerTimed('beadweaver.openDispatch', openDispatch),
    // A Working fold row (bw-szyr.5): the epic id, or null for the queued beads with no epic; never in the command palette.
    registerTimed(SHOW_QUEUE_COMMAND, (epicId?: string | null) => openDispatch().showQueue(typeof epicId === 'string' ? epicId : undefined)),
    registerTimed(JUMP_TO_NOW_COMMAND, () => workingReveal.jumpToNow()),
    registerTimed('beadweaver.openPlanning', openPlanning),
    registerTimed('beadweaver.openPlanner', openPlanner),
    // The Planning panel's "clicking an epic opens Dispatch on the graph" (bw-1wr.2); never in the command palette.
    registerTimed('beadweaver.showDispatchGraph', () =>
      DispatchPanel.show(
        {
          store,
          extensionUri: context.extensionUri,
          execute: (command, ...args) => vscode.commands.executeCommand(command, ...args),
          reveal,
          reorder: (id, before, after) => actions.reorder(id, before, after),
          lastLookAt: nowLastLookAt,
          output,
          viewState: dispatchViewState,
          asks: cityAsks,
          verbLog,
        },
        { graph: true },
      ),
    ),
    // The id, a webview row's context object (data-vscode-context), or a tree node.
    // Timed (bw-pjwd.4): to the bead panel's real content, or to the message that says why it cannot be shown.
    registerTimed('beadweaver.openBead', openBeadCommand({ latency: formLatency, isOpen: BeadPanel.isOpen, open: openBead })),
    // Open bead worktree (bw-axzc.3): the bead's recorded worktree in a new window, so looking at its work never needs a checkout of its branch.
    registerTimed('beadweaver.beadWorktree', async (arg?: Parameters<typeof idOf>[0]) => {
      const warn = (message: string) => void vscode.window.showWarningMessage(message);
      const id = idOf(arg) ?? (await pickAnyBead(store.model, () => vscode.env.clipboard.readText(), warn));
      if (!id) {
        return;
      }
      const backend = getRealBackend();
      if (!backend) {
        return warn('Open a folder with a Beads workspace first');
      }
      const result = await openBeadWorktree(
        { show: (i) => backend.show(i), exists: (d) => fs.existsSync(d), execute: (c, ...a) => vscode.commands.executeCommand(c, ...a), toUri: (p) => vscode.Uri.file(p) },
        id,
      );
      if (!result.opened) {
        warn(result.message);
      }
    }),
    // Act on Bead… (bw-suxd.2): the verb menu of any bead, from wherever its id is mentioned (docs/design/bead-mentions.md).
    registerTimed(BEAD_VERBS_COMMAND, (arg?: Parameters<typeof idOf>[0]) => {
      const warn = (message: string) => void vscode.window.showWarningMessage(message);
      return actOnBead(
        {
          store,
          verbLog,
          asking: (id) => cityAsks.pending().some((a) => a.beadId === id),
          pickBead: () => pickAnyBead(store.model, () => vscode.env.clipboard.readText(), warn),
          pickVerb: (items, placeHolder) => vscode.window.showQuickPick(items, { placeHolder }),
          titleOf: commandTitles(context.extension.packageJSON),
          execute: (command, beadArg) => vscode.commands.executeCommand(command, beadArg),
          warn,
        },
        arg,
      );
    }),
    // Terminal links (bw-suxd.3): Ctrl+click a known bead id in any terminal, dispatched sessions included, for Act on Bead….
    vscode.window.registerTerminalLinkProvider(new BeadTerminalLinkProvider(store)),
    registerTimed('beadweaver.setDoltPassword', async () => {
      const folder = beadsFolder();
      if (!folder) {
        void vscode.window.showWarningMessage('No Beads workspace (.beads) in this folder.');
        return;
      }
      const password = await vscode.window.showInputBox({
        title: 'Beadweaver: Set Dolt Password',
        prompt: 'Dolt server password for this workspace. Leave empty to clear the stored password.',
        password: true,
        ignoreFocusOut: true,
      });
      if (password === undefined) {
        return;
      }
      await setDoltPassword(folder.uri.fsPath, context.secrets, password === '' ? undefined : password);
      void source.invalidate();
      void vscode.window.showInformationMessage(password === '' ? 'Dolt password cleared.' : 'Dolt password stored.');
    }),
    registerTimed(INSTALL_COMMANDS, async () => {
      const workspace = beadsFolder()?.uri.fsPath;
      if (workspace && !installCommandsOffered(beadweaverHome(), vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? workspace)) {
        void vscode.window.showInformationMessage('Install Commands: nothing to install; the dispatch command comes from the Beadweaver plugin and nothing is written into the repo. A copy already committed there is unused and can be deleted.');
        return;
      }
      if (!workspace) {
        void vscode.window.showWarningMessage('Install Commands: no workspace folder with a .beads directory is open.');
        return;
      }
      const source = path.join(context.extensionUri.fsPath, '.claude', 'commands');
      const names = [...SHIPPED_COMMANDS];
      const plan = planInstall(source, workspace, names);
      const overwrite = new Set<string>();
      if (plan.differs.length > 0) {
        const pick = await vscode.window.showWarningMessage(
          `${plan.differs.map((n) => `/${n}`).join(', ')} already exist${plan.differs.length === 1 ? 's' : ''} in ${workspace} and differ${plan.differs.length === 1 ? 's' : ''} from the shipped copy. Overwrite?`,
          { modal: true },
          'Overwrite',
          'Keep Mine',
        );
        if (pick === 'Overwrite') {
          plan.differs.forEach((n) => overwrite.add(n));
        }
      }
      const r = installCommands(source, workspace, names, overwrite);
      void vscode.window.showInformationMessage(
        r.written.length > 0 ? `Installed ${r.written.map((n) => `/${n}`).join(', ')} into ${workspace}.` : 'No commands installed: the workspace already has them.',
      );
    }),
    registerTimed('beadweaver.chooseSetup', openSetup),
    // bw-thax.3: a launch is refused while the project has no gate commands; this is the one action that fixes it. An interactive
    // Claude session in the main checkout reads the repo, agrees the commands with the user and writes them through
    // scripts/set-gate-commands.js, the only thing it may write. Settings are read fresh at each launch, so no reload follows.
    registerTimed('beadweaver.setUpVerification', () => launchSetupSession(context, 'Set up verification', false)),
    // bw-smtx: the same session, rerun on a configured project: it starts from the project's current table (written to a file whose
    // path rides in the prompt) and walks every step again, each defaulting to what is saved.
    registerTimed('beadweaver.setUpValidations', () => launchSetupSession(context, 'Set up validations', true)),
    // bw-rjqy: change the branch beads land on after onboarding (the setup page has the same field).
    registerTimed('beadweaver.setTargetBranch', async () => {
      const deps = setupDeps();
      if (!deps) {
        void vscode.window.showWarningMessage('Set Target Branch: open a folder first.');
        return;
      }
      const current = recordedTarget(deps.repoRoot);
      const def = await defaultBranchOfAsync(deps.repoRoot);
      const items: Array<vscode.QuickPickItem & { branch: string }> = [
        { label: `Default branch${def ? ` (${def})` : ''}`, description: current === undefined ? 'current' : undefined, detail: 'Beads land on the default branch.', branch: '' },
        ...(await landingBranches(deps.repoRoot)).map((b) => ({ label: b, description: b === current ? 'current' : undefined, branch: b })),
      ];
      const pick = await vscode.window.showQuickPick(items, { title: 'Which branch should finished beads land on?', placeHolder: 'Pick a branch that exists here or on origin' });
      if (!pick) {
        return;
      }
      const r = await setTargetBranch(deps.home, deps.repoRoot, pick.branch);
      void (r.ok ? vscode.window.showInformationMessage(r.message) : vscode.window.showWarningMessage(r.message));
    }),
    // bw-dfsv.1: in Stealth, bd init with the flags verified to commit nothing and touch no global config (src/backend/stealth.ts).
    registerTimed('beadweaver.initializeBeads', async () => {
      const deps = setupDeps();
      if (!deps) {
        void vscode.window.showWarningMessage('Initialize Beads: open a folder first.');
        return;
      }
      if (!repoMode(deps.home, deps.repoRoot).recorded) {
        openSetup();
        return;
      }
      try {
        initializeBeadStore(deps.repoRoot, { storeDir: outsideStoreDir(deps.home, deps.repoRoot) });
        void source.invalidate(); // bw-yqgh: the cockpit picks up the new store without a window reload
        void vscode.window.showInformationMessage('Beads initialized: the store is on this machine only, and nothing was added to the project.');
      } catch (err) {
        void vscode.window.showErrorMessage(`Initialize Beads: ${err instanceof Error ? err.message : String(err)}`);
      }
    }),
    registerTimed('beadweaver.ping', () => {
      void vscode.window.showInformationMessage('Beadweaver is active.');
    }),
  );
  return { snapshot: source, openIssuesList, openBead, openDispatch, openPlanning, openPlanner, stallMonitor, dispatchStore: store, webviewErrors, actionLatency: { recorder: actionLatency, forms: formLatency, setSink: (sink) => void (latencySink = sink) } };
}

/** Set by activate: waits for the event log's background writes (bw-vzhd.14), so shutting down does not drop them. */
let flushEvents: (() => Promise<void>) | undefined;

/** Set by activate: the event-loop delay recorder (bw-cztr); deactivate takes its final sample. */
let eventLoop: EventLoopRecorder | undefined;

/** Set by activate: the freeze profiler (bw-fyuk, bw-axfv); deactivate closes its session. */
let freezeProfiler: FreezeProfiler | undefined;

/** Set by activate: the command-stall monitor (bw-gsgx); deactivate stops its tick. */
let commandStalls: CommandStallMonitor | undefined;

export function deactivate(): Promise<void> | undefined {
  setCommandStallMonitor(undefined); // first: killing the bd children below is not a stall
  commandStalls?.stop();
  killAllBd(); // bw-myye: no bd child outlives the extension host
  const events = flushEvents?.();
  void freezeProfiler?.stop();
  const loop = eventLoop?.stop();
  return events && loop ? Promise.all([events, loop]).then(() => undefined) : (events ?? loop);
}
