/**
 * The guard-friction check (bw-vzgs.8, epic bw-vzgs): at most once per 24 h, in the background, runs the
 * guard report (scripts/metrics/guards.js) and the friction dry run (scripts/metrics/friction-file.js), keeps
 * both outputs as `<home>/metrics/guard-friction-report.txt`, and records the run in
 * `<home>/metrics/last-run.json`. The cockpit's Needs you shows one row while that run found a false-denial
 * class newly over threshold ("would file") or a fixed class that regressed after its install; File beads
 * runs `friction-file.js --apply`, only after the human confirms.
 *
 * The scripts are the workspace's own (`<workspace>/scripts/metrics/`), not shipped in the VSIX: they read
 * `.claude/kit/VERSION` and run `git merge-base` against that same checkout, so a workspace without them
 * (any repo but Beadweaver's) simply never runs the check. No `vscode` import; the process runner is
 * injected, so tests run against a stub and a fixture `BEADWEAVER_HOME`.
 */

import { execFile } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

export const GUARD_FRICTION_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** One class line of the friction dry run. `status` is friction-file.js's own word for it. */
export interface FrictionClass {
  key: string;
  status: string;
  denials: number;
  sessions: number;
  sinceInstall?: number;
  bead?: string;
}

/** `<home>/metrics/last-run.json`. A failed run is recorded too (`error`), so the gate holds for a day either way. */
export interface GuardFrictionRun {
  at: string;
  classes: FrictionClass[];
  report: string;
  error?: string;
}

/** What the Needs you row says: the classes worth a human's look, from the last run. */
export interface GuardFrictionAlert {
  at: string;
  report: string;
  newClasses: FrictionClass[];
  regressed: FrictionClass[];
}

export interface ScriptResult {
  code: number;
  stdout: string;
  stderr: string;
}

/** Runs `node <script> <args...>` in `cwd`. */
export type ScriptRunner = (script: string, args: readonly string[], cwd: string) => Promise<ScriptResult>;

export interface GuardFrictionDeps {
  /** `BEADWEAVER_HOME`, else `~/.beadweaver` (projectSettings.ts's `beadweaverHome`). */
  home: string;
  /** The workspace whose scripts/metrics/ and bead store the check runs against. */
  workspace: string;
  now: () => number;
  run: ScriptRunner;
  /** Transcript dirs for the guard report; default every project dir under ~/.claude/projects (friction-file.js's own default). */
  transcriptDirs?: () => string[];
}

export function lastRunPath(home: string): string {
  return path.join(home, 'metrics', 'last-run.json');
}

export function reportPath(home: string): string {
  return path.join(home, 'metrics', 'guard-friction-report.txt');
}

function scriptPath(workspace: string, name: string): string {
  return path.join(workspace, 'scripts', 'metrics', name);
}

/** The last run, or undefined when there is none or the file is not that shape. */
export function readLastRun(home: string): GuardFrictionRun | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(lastRunPath(home), 'utf8'));
    if (raw && typeof raw.at === 'string' && Array.isArray(raw.classes) && typeof raw.report === 'string') {
      return raw as GuardFrictionRun;
    }
  } catch {
    // missing or torn: no last run
  }
  return undefined;
}

/** Due when there is no readable last run, or it is at least 24 h old (a clock that went backwards counts as due). */
export function isDue(home: string, now: number): boolean {
  const last = readLastRun(home);
  const at = last ? Date.parse(last.at) : NaN;
  return Number.isNaN(at) || now - at >= GUARD_FRICTION_INTERVAL_MS || now < at;
}

const CLASS_LINE = /^ {2}(.+?)\s+(\S+\/\S+) {2}(\d+) denials, (\d+) sessions(?:, (\d+) since install)?(?: {2}(\S+))?$/;

/** friction-file.js's text output (`frictionFile().text`) back into its class lines. */
export function parseFrictionText(text: string): FrictionClass[] {
  const out: FrictionClass[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = CLASS_LINE.exec(line);
    if (!m) {
      continue;
    }
    out.push({
      key: m[2],
      status: m[1].trim(),
      denials: Number(m[3]),
      sessions: Number(m[4]),
      ...(m[5] !== undefined ? { sinceInstall: Number(m[5]) } : {}),
      ...(m[6] !== undefined ? { bead: m[6] } : {}),
    });
  }
  return out;
}

/**
 * The row's content, or undefined when the last run found nothing for a human: only a class over threshold
 * with no bead yet (`would file`) or a fixed class that regressed after install (`regressed`, noted or not)
 * counts. An open bead, a fix still verifying or not yet installed, or a verified fix never shows.
 */
export function frictionAlert(run: GuardFrictionRun | undefined): GuardFrictionAlert | undefined {
  if (!run || run.error !== undefined) {
    return undefined;
  }
  const newClasses = run.classes.filter((c) => c.status === 'would file');
  const regressed = run.classes.filter((c) => c.status.startsWith('regressed'));
  return newClasses.length + regressed.length > 0 ? { at: run.at, report: run.report, newClasses, regressed } : undefined;
}

function defaultTranscriptDirs(): string[] {
  const root = path.join(os.homedir(), '.claude', 'projects');
  try {
    return fs
      .readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => path.join(root, e.name));
  } catch {
    return [];
  }
}

function hasScripts(workspace: string): boolean {
  return fs.existsSync(scriptPath(workspace, 'guards.js')) && fs.existsSync(scriptPath(workspace, 'friction-file.js'));
}

function write(home: string, run: GuardFrictionRun, reportText: string): void {
  fs.mkdirSync(path.join(home, 'metrics'), { recursive: true });
  fs.writeFileSync(run.report, reportText);
  fs.writeFileSync(lastRunPath(home), `${JSON.stringify(run, null, 2)}\n`);
}

/**
 * Runs the guard report and the friction dry run now, regardless of the gate, and records the run. Undefined
 * (nothing run, nothing written) when the workspace does not have the scripts.
 */
export async function runNow(deps: GuardFrictionDeps): Promise<GuardFrictionRun | undefined> {
  const { home, workspace } = deps;
  if (!hasScripts(workspace)) {
    return undefined;
  }
  const at = new Date(deps.now()).toISOString();
  const report = reportPath(home);
  const dirs = (deps.transcriptDirs ?? defaultTranscriptDirs)();
  let run: GuardFrictionRun;
  let text: string;
  try {
    const guards = dirs.length > 0 ? await deps.run(scriptPath(workspace, 'guards.js'), [...dirs, '--home', home], workspace) : undefined;
    const friction = await deps.run(scriptPath(workspace, 'friction-file.js'), ['--home', home], workspace);
    text = [
      `Guard friction, ${at}`,
      '',
      '== Guard report (scripts/metrics/guards.js) ==',
      guards ? guards.stdout.trimEnd() : '(no transcript directories found)',
      '',
      '== Friction dry run (scripts/metrics/friction-file.js) ==',
      friction.stdout.trimEnd(),
      '',
    ].join('\n');
    const failed = [guards, friction].find((r) => r !== undefined && r.code !== 0);
    run = failed
      ? { at, classes: [], report, error: `exit ${failed.code}: ${failed.stderr.trim().split(/\r?\n/).pop() ?? ''}` }
      : { at, classes: parseFrictionText(friction.stdout), report };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    text = `Guard friction, ${at}\n\ncould not run: ${message}\n`;
    run = { at, classes: [], report, error: message };
  }
  write(home, run, text);
  return run;
}

/** The daily check: runs only when `isDue`, else returns the last run as recorded. */
export async function runIfDue(deps: GuardFrictionDeps): Promise<GuardFrictionRun | undefined> {
  if (!isDue(deps.home, deps.now())) {
    return readLastRun(deps.home);
  }
  return runNow(deps);
}

/**
 * File beads: `friction-file.js --apply`, which creates a bug per class over threshold and notes each
 * regression. Asks `confirm` first and runs nothing without a yes; then re-runs the dry run so the row
 * reflects the beads just filed. Returns whether it applied.
 */
export async function fileBeads(deps: GuardFrictionDeps, confirm: (alert: GuardFrictionAlert) => Promise<boolean>): Promise<{ applied: boolean; result?: ScriptResult }> {
  const alert = frictionAlert(readLastRun(deps.home));
  if (!alert || !hasScripts(deps.workspace) || !(await confirm(alert))) {
    return { applied: false };
  }
  const result = await deps.run(scriptPath(deps.workspace, 'friction-file.js'), ['--apply', '--home', deps.home], deps.workspace);
  await runNow(deps);
  return { applied: result.code === 0, result };
}

/** The real runner: `node` on PATH, as the permission server's MCP config uses it (permissions.ts). */
export const nodeScriptRunner: ScriptRunner = (script, args, cwd) =>
  new Promise((resolve) => {
    execFile('node', [script, ...args], { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 10 * 60 * 1000 }, (err, stdout, stderr) => {
      const code = err ? (typeof (err as NodeJS.ErrnoException).code === 'number' ? Number((err as NodeJS.ErrnoException).code) : 1) : 0;
      resolve({ code, stdout: String(stdout), stderr: String(stderr || (err ? err.message : '')) });
    });
  });
