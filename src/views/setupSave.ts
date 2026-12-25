/**
 * What Save choice on the setup page does (bw-mmxu): validate, reconcile the repo with the chosen mode, check what the mode
 * needs, and only then record. Split from setupPage.ts so it has no `vscode` import: the integration tier runs it in plain
 * node against temp repos.
 */

import * as fs from 'fs';
import * as path from 'path';
import { beadsTrackedAsync,modeWarning, originUrlOf, recordMode, repoMode, type RepoMode, type StealthLanding, type StoreLocation } from '../backend/stealth';
import { applyMismatches, keptSyncRemote, reconcile, type Mismatch, type ReconcileTarget, type RunBd } from '../backend/setupReconcile';
import { checkDependencies, realDependencyPorts, type DependencyPorts, type Missing } from './setupChecks';
import { projectName, readProjectSettings, writeProjectLanding } from '../settings/projectSettings';
import { setTargetBranch, type TargetResult } from '../dispatch/targetBranch';
import type { MetricsRunner } from '../backend/usageMetrics';
import { validateIdPrefix, type FolderFacts } from './setupNeeds';
import type { SetupGitDetails } from './setupGit';

export interface SetupDeps {
  home: string;
  repoRoot: string;
  /** Whether the repo tracks `.beads/`; the real check by default (a test passes a fake). */
  tracked?: (repoRoot: string) => boolean;
  /** Called after a choice is recorded. */
  onChosen?: (mode: RepoMode, warning: string | undefined) => void;
  /** The repo's default branch, named in the target field's hint (bw-rjqy). Git-backed in the extension, so injected: the page model starts no process. */
  defaultBranch?: () => string | undefined;
  /** Validates and records the target branch (bw-rjqy); the real `setTargetBranch` (git) by default, a fake in a unit test. */
  setTarget?: (branch: string) => TargetResult | Promise<TargetResult>;
  /** The repo's local branches, listed on the page to pick the target from (bw-rjqy); injected for the same reason as `defaultBranch`. */
  branches?: () => string[];
  /** Runs bd and dolt for the usage-figures switch (bw-egej.2); the real processes by default, a fake or an isolated home in a test. */
  metricsRunner?: MetricsRunner;
  /** What the folder has (git, identity, init.defaultBranch) so the page asks only for what it lacks (bw-dmyj); git-backed in the extension. */
  folder?: () => FolderFacts;
  /**
   * Reads what git says about the folder, off the host thread (bw-whwv). The page opens first and shows these when they resolve;
   * absent (and with none of `tracked`, `folder`, `defaultBranch`, `branches` given) the page has no git details at all.
   */
  gitDetails?: () => Promise<SetupGitDetails>;
  /** Shows the outcome of a successful save once the page has closed (bw-hzqw); a VS Code notification by default, a fake in a test. */
  notify?: (message: string, level: 'info' | 'warning') => void;
  /** What the chosen mode needs installed (bw-mmxu): the real tools by default, a stub in a test that has a tool missing. */
  checks?: DependencyPorts;
  /** Runs bd for a reconcile fix (`bd config unset sync.remote`); the real bd by default. */
  runBd?: RunBd;
  /** Creates the bead store when none exists (`bd init`); the real one by default, a stub in a test (it builds a Dolt database). */
  initStore?: (target: ReconcileTarget) => void;
  /** Whether the user chose to keep syncing to this remote (bw-uang), so it is not offered for removal. */
  syncKept?: (remote: string) => boolean;
  /** origin's URL, which decides pull-request landing when none is chosen (so whether gh is needed); {@link originUrlOf} by default. */
  originUrl?: () => string | undefined;
  /** The environment git runs in (a test's isolated identity and global config); the process's by default. */
  env?: NodeJS.ProcessEnv;
  /** Change... on the page (bw-huzd): picks and saves another bead store (`selectRepository`, which keeps a Stealth choice in the home folder); resolves to what was saved, undefined when cancelled. */
  changeStore?: () => Promise<string | undefined>;
  /** Reads what the repo needs for the chosen mode ({@link reconcile} by default: it reads git and the file system); a unit test that starts no process passes `() => []` to switch the repo step off. */
  reconcileRepo?: (target: ReconcileTarget) => Mismatch[] | Promise<Mismatch[]>;
  /** Runs a VS Code command for the page's Back up button (bw-bafa): `beadweaver.backupStore`; a fake in a test. */
  runCommand?: (command: string) => unknown;
  /** Called after the page closed itself for a changed store, to show the page again for the new folder with fresh deps (bw-huzd). */
  reopen?: () => void;
}

interface ValidChoice {
  ok: true;
  mode: RepoMode;
  landing: StealthLanding | '' | undefined;
  idPrefix: string | undefined;
  location: StoreLocation | undefined;
}

/** Checks the fields of a `choose` message that need no repo: the mode, the landing and the id prefix. */
function validateChoice(message: unknown): ValidChoice | { ok: false; message: string } {
  const m = message as { mode?: unknown; storeLocation?: unknown; landing?: unknown; idPrefix?: unknown } | undefined;
  // Only the current values are accepted from the page; the old `shared`/`stealth` are read from files, never chosen (bw-gmwb).
  if (m?.mode !== 'stealthOff' && m?.mode !== 'stealthOn') {
    return { ok: false, message: 'Choose Stealth on or Stealth off first.' };
  }
  // bw-perw: how a Stealth repo's beads land; absent leaves the recorded choice alone, '' clears it, anything else unknown refuses the save.
  const landing = m.landing;
  if (landing !== undefined && landing !== '' && landing !== 'pullRequest' && landing !== 'local') {
    return { ok: false, message: 'Landing must be pull request, local, or left to decide from origin.' };
  }
  // bw-dmyj: the id prefix is validated here; the reconcile step's `bd init` uses it when no store exists (bw-mmxu).
  if (m.idPrefix !== undefined) {
    const problem = typeof m.idPrefix === 'string' ? validateIdPrefix(m.idPrefix) : 'The id prefix must be text.';
    if (problem) {
      return { ok: false, message: problem };
    }
  }
  return {
    ok: true,
    mode: m.mode,
    landing,
    idPrefix: typeof m.idPrefix === 'string' ? m.idPrefix : undefined,
    location: m.storeLocation === 'checkout' || m.storeLocation === 'home' ? m.storeLocation : undefined,
  };
}

/**
 * Records a `choose` message from the page: validates it, records it under the home folder and reports the warning
 * (Stealth over tracked beads). Writes nothing in the repository: {@link saveChoice} reconciles the repo first and calls
 * this last. Returns the status line for the page.
 */
export async function applyChoice(deps: SetupDeps, message: unknown): Promise<{ ok: boolean; message: string; warning?: string }> {
  const m = (message ?? {}) as { targetBranch?: unknown };
  const valid = validateChoice(message);
  if (!valid.ok) {
    return valid;
  }
  const landing = valid.landing;
  const location = valid.location;
  // bw-rjqy: the target branch is saved with the choice; a message without the field leaves the recorded target alone.
  // It goes first, so a branch that does not exist refuses the whole save and nothing is written.
  let targetNote = '';
  if (typeof m.targetBranch === 'string') {
    const t = await (deps.setTarget ?? ((b: string) => setTargetBranch(deps.home, deps.repoRoot, b)))(m.targetBranch);
    if (!t.ok) {
      return { ok: false, message: t.message };
    }
    targetNote = ` ${t.message}`;
  }
  const mode = valid.mode;
  try {
    recordMode(deps.home, deps.repoRoot, mode, location);
    if (mode === 'stealthOn' && landing !== undefined) {
      writeProjectLanding(deps.home, projectName(deps.repoRoot), landing === '' ? undefined : landing);
    }
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
  const warning = modeWarning(mode, await (deps.tracked ?? beadsTrackedAsync)(deps.repoRoot));
  deps.onChosen?.(mode, warning);
  return { ok: true, message: `Saved: ${mode === 'stealthOn' ? 'Stealth on' : 'Stealth off'}.${targetNote}${warning ? ` ${warning}` : ''}`, ...(warning ? { warning } : {}) };
}

export type SaveResult =
  | { kind: 'saved'; message: string; warning?: string }
  | { kind: 'refused'; message: string }
  /** Nothing was changed: the page lists `changes` for the user to approve, and `missing` dependencies that block the save. */
  | { kind: 'plan'; message: string; changes: Mismatch[]; missing: Missing[] };

/**
 * What Save choice does (bw-mmxu): validate, reconcile the repo with the chosen mode, check dependencies, and only then
 * record. Nothing is changed or recorded until every mismatch has been shown and approved (`message.approve` lists the ids
 * the user saw), and a missing dependency blocks the whole save. The recorded mode is written after every approved change
 * succeeded, then the state is read back; any failure is returned as `refused` and the page stays open.
 */
export async function saveChoice(deps: SetupDeps, message: unknown): Promise<SaveResult> {
  const valid = validateChoice(message);
  if (!valid.ok) {
    return { kind: 'refused', message: valid.message };
  }
  const recorded = repoMode(deps.home, deps.repoRoot);
  const settings = readProjectSettings(deps.home, projectName(deps.repoRoot));
  const text = (key: string): string | undefined => {
    const v = (message as Record<string, unknown>)[key];
    return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
  };
  let target: ReconcileTarget = {
    home: deps.home,
    repoRoot: deps.repoRoot,
    mode: valid.mode,
    storeLocation: valid.location ?? recorded.storeLocation ?? 'checkout',
    ...(valid.idPrefix ? { idPrefix: valid.idPrefix } : {}),
    // The page reads the folder once, when it opens: after the first approval created the repository that read is stale, so a
    // `.git` on disk wins, or Save would offer `git init` again and never reach the bead store (bw-xggx).
    hasGit: (deps.folder?.() ?? { hasGit: true }).hasGit || fs.existsSync(path.join(deps.repoRoot, '.git')),
    ...(text('initBranch') ? { initBranch: text('initBranch') } : {}),
    ...(text('gitName') ? { gitName: text('gitName') } : {}),
    ...(text('gitEmail') ? { gitEmail: text('gitEmail') } : {}),
    ...(deps.tracked ? { tracked: await deps.tracked(deps.repoRoot) } : {}),
    ...(deps.syncKept ? { syncKept: deps.syncKept } : {}),
    ...(deps.env ? { env: deps.env } : {}),
  };
  const readRepo = deps.reconcileRepo ?? reconcile;
  let changes = await readRepo(target);
  const missing = await checkDependencies(
    { home: deps.home, repoRoot: deps.repoRoot, mode: valid.mode, landing: valid.landing === undefined ? settings.landing : valid.landing, originUrl: valid.mode === 'stealthOn' ? (deps.originUrl ?? (() => originUrlOf(deps.repoRoot)))() : undefined },
    deps.checks ?? realDependencyPorts(deps.repoRoot),
  );
  if (missing.length > 0) {
    return { kind: 'plan', message: 'Not saved: something Beadweaver needs is missing. Fix it, then press Save choice again.', changes, missing };
  }
  if (changes.length > 0) {
    const approved = (message as { approve?: unknown }).approve;
    const ids = Array.isArray(approved) ? approved : [];
    if (!changes.every((c) => ids.includes(c.id))) {
      return { kind: 'plan', message: 'Nothing has been changed. Approve the changes below to save this choice, or decline to leave everything as it is.', changes, missing: [] };
    }
    const ports = { ...(deps.runBd ? { runBd: deps.runBd } : {}), ...(deps.initStore ? { initStore: deps.initStore } : {}) };
    try {
      await applyMismatches(target, changes.map((c) => c.id), ports);
      if (target.hasGit === false) {
        // bw-pwys: the folder is a repository now; what else the chosen mode needs could not be read before, so it is
        // listed and approved like the rest, and nothing more is changed until it is.
        target = { ...target, hasGit: true };
        changes = await readRepo(target);
        if (!changes.every((c) => ids.includes(c.id))) {
          return { kind: 'plan', message: 'The git repository was created. Approve the remaining changes below to finish saving this choice.', changes, missing: [] };
        }
        await applyMismatches(target, changes.map((c) => c.id), ports);
      }
    } catch (err) {
      return { kind: 'refused', message: `Not saved, no mode recorded: ${err instanceof Error ? err.message : String(err)}` };
    }
  }
  const r = await applyChoice(deps, message);
  if (!r.ok) {
    return { kind: 'refused', message: r.message };
  }
  // Read it back: the mode is recorded and the repo matches it.
  const after = repoMode(deps.home, deps.repoRoot);
  const left = await readRepo({ ...target, storeLocation: after.storeLocation ?? target.storeLocation, tracked: undefined });
  if (!after.recorded || after.mode !== valid.mode || left.length > 0) {
    return { kind: 'refused', message: `Saved, but reading it back found a mismatch: ${left.length > 0 ? left.map((m) => m.title).join('; ') : 'the recorded mode is not the chosen one'}.` };
  }
  // A warning can remain: the user chose to keep a store syncing to the code remote, which anyone with access to it can read.
  const kept = keptSyncRemote(target);
  const warning = [r.warning, kept ? `The bead store still syncs to ${kept}, as the user chose; anyone with access to that remote can read the beads.` : undefined].filter((w): w is string => !!w).join(' ');
  return { kind: 'saved', message: warning && !r.warning ? `${r.message} ${warning}` : r.message, ...(warning ? { warning } : {}) };
}
