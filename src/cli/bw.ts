/**
 * Headless entry point to the gate, for a Gas City exec order or a plain shell script to call with
 * VS Code closed (docs/decisions.md "On Gas City, follow Gas City's model"; bw-smgt.2): `bw verify
 * <id>`, `bw land [--batch]` and `bw eligible --json`. Wraps verify.ts, mergeQueue.ts,
 * mergeBatch.ts and eligibility.ts; no new gate logic lives here.
 *
 * `runCli` takes its backend, git and workspace ports injected, so a test can run the same
 * argv-parsing and dispatch in-process against a fixture repo and store and compare the result to
 * calling those modules directly. `main` below is the only part that wires the real ports (bd,
 * git, the project's own settings file) and is never exercised by the unit suite.
 */

import * as path from 'path';
import { execBd, BdBackend } from '../backend/bdBackend';
import { Issue, IssueBackend } from '../backend/types';
import { checkEligibility } from '../dispatch/eligibility';
import { BatchGit, MergeBatch } from '../dispatch/mergeBatch';
import { gitBatchGit, gitQueueGit } from '../dispatch/mergeGit';
import { MergeQueue, QueueGit } from '../dispatch/mergeQueue';
import { verifyBead, VerifyWorkspace } from '../dispatch/verify';
import { gitVerifyWorkspace, RunTag } from '../dispatch/verifyWorkspace';
import { DEFAULT_LOOP, formatLoopShow, GATE_NAMES, resolveGateLoop, type GateName } from '../gates/policy';
import { effectiveGates, EffectiveGates, formatGatesShow } from '../gates/readPolicy';
import { formatValidationsList, type Validation } from '../dispatch/validations';
import { cancelValidation, gitCiPorts, gitValidatePorts, requestValidation, targetBaselinePort, type ValidateDeps } from '../dispatch/validateRequest';
import { gitPricePorts, listPrices, type PriceDeps } from '../dispatch/validationPrices';
import { listRuns } from '../dispatch/runRecord';
import { resolveMainRefAsync } from '../backend/mainBranch';
import { EventLog } from '../dispatch/events';
import { beadweaverHome,migrateProjectSettings, projectName, validationsOf } from '../settings/projectSettings';
import { formatSettingsShow, readSettings, SettingsReport } from '../settings/settingsLayers';

export interface CliDeps {
  backend: IssueBackend;
  workspaceFor(issue: Issue, tag?: RunTag): VerifyWorkspace | undefined;
  commands: readonly string[];
  /** The project's `gateTimeouts` (bw-nfrt), for `land --batch`'s check; verify's are on the workspace. */
  commandTimeouts?: Readonly<Record<string, number>>;
  git: QueueGit;
  /** `land --batch`'s git side. */
  batchGit: BatchGit;
  /** `bw settings show`: the three layers resolved, with where each field came from (bw-mjzh.9). */
  settings?: () => SettingsReport;
  /** `bw settings show`'s gates and areas, each with the layer it came from (bw-uvke.4). */
  gates?: (bead?: Issue) => EffectiveGates;
  /** `bw validations list`: the effective validations table (bw-tfwx.1). */
  validations?: () => readonly Validation[];
  /** `bw validate`: the ports and journal a validation request needs (bw-tfwx.3). */
  validate?: ValidateDeps;
  /** `bw validate --list`: what each validation costs before the agent asks (bw-tfwx.13). */
  prices?: PriceDeps;
}

export interface CliResult {
  exitCode: number;
  stdout: string;
}

function printed(value: unknown): CliResult {
  return { exitCode: 0, stdout: `${JSON.stringify(value)}\n` };
}

function usage(message: string): CliResult {
  return { exitCode: 2, stdout: `${message}\n` };
}

async function cmdVerify(id: string | undefined, deps: CliDeps): Promise<CliResult> {
  if (!id) {
    return usage('usage: bw verify <id>');
  }
  const issue = await deps.backend.show(id);
  const ws = deps.workspaceFor(issue);
  if (!ws) {
    throw new Error(`${id} records no git_worktree_path, so there is no worktree to verify in`);
  }
  const result = await verifyBead(id, deps.backend, ws, { commands: deps.commands });
  return printed(result);
}

async function cmdLand(batch: boolean, deps: CliDeps): Promise<CliResult> {
  const issues = await deps.backend.list();
  const outcomes = batch
    ? await new MergeBatch({ backend: deps.backend, git: deps.batchGit, workspaceFor: deps.workspaceFor, commands: deps.commands, commandTimeouts: deps.commandTimeouts }).process(issues)
    : await new MergeQueue({ backend: deps.backend, git: deps.git, workspaceFor: deps.workspaceFor, commands: deps.commands }).process(issues);
  return printed(outcomes);
}

async function cmdEligible(deps: CliDeps): Promise<CliResult> {
  const ready = await deps.backend.ready();
  return printed(checkEligibility(ready).eligible);
}

/** `bw gates show <gate> [--bead <id>]`: the effective mode of one gate, alone on a line (bw-uvke.13; scripts/gates/show.js reads it). */
async function cmdGatesShow(args: readonly string[], deps: CliDeps): Promise<CliResult> {
  const text = 'usage: bw gates show <plan|launch|merge|afterMerge|close> [--bead <id>] [--loop]';
  const [sub, gate, ...flags] = args;
  if (sub !== 'show' || !deps.gates || !(GATE_NAMES as readonly string[]).includes(gate)) { return usage(text); }
  const at = flags.indexOf('--bead');
  if (at !== -1 && !flags[at + 1]) { return usage(text); }
  const bead = at === -1 ? undefined : await deps.backend.show(flags[at + 1]);
  const eff = deps.gates(bead);
  if (flags.includes('--loop')) {
    const loop = eff.loops?.[gate as GateName] ?? resolveGateLoop({}, gate as GateName);
    return { exitCode: 0, stdout: formatLoopShow(loop) + eff.warnings.map((w) => `warning: ${w}\n`).join('') };
  }
  const lines =[eff.policy[gate as GateName].mode, ...eff.warnings.map((w) => `warning: ${w}`)];
  return { exitCode: 0, stdout: `${lines.join('\n')}\n` };
}

/** `bw validate <bead> <validation> [--reason "..."]` (bw-tfwx.3): exit 0 passed, 1 failed, 2 refused or misused. */
async function cmdValidate(args: readonly string[], deps: CliDeps): Promise<CliResult> {
  const text = 'usage: bw validate <bead> <validation> [--reason "why the agent asks"] [--cause "one sentence: what broke last time" --category <code|test|environment|config|flaky|other>] | bw validate --list <bead> | bw validate --cancel <bead> [--run <id>] [--reason "why the run is no longer needed"]';
  if (args.includes('--cancel')) {
    // `bw validate --cancel <bead> [--run <id>] [--reason "..."]` (bw-tfwx.5)
    const rest = args.filter((a) => a !== '--cancel');
    const valuedHere = ['--run', '--reason'];
    const got: Record<string, string> = {};
    const loose: string[] = [];
    for (let i = 0; i < rest.length; i++) {
      if (valuedHere.includes(rest[i])) {
        if (!rest[i + 1]) {
          return usage(text);
        }
        got[rest[i]] = rest[++i];
      } else {
        loose.push(rest[i]);
      }
    }
    const runId = got['--run'] === undefined ? undefined : Number(got['--run']);
    if (!deps.validate || loose.length !== 1 || loose[0].startsWith('--') || (runId !== undefined && !Number.isInteger(runId))) {
      return usage(text);
    }
    return cancelValidation({ beadId: loose[0], ...(runId !== undefined ? { run: runId } : {}), ...(got['--reason'] ? { reason: got['--reason'] } : {}) }, deps.validate);
  }
  if (args.includes('--list')) {
    const rest = args.filter((a) => a !== '--list');
    if (!deps.prices || rest.length !== 1 || rest[0].startsWith('--')) {
      return usage(text);
    }
    return { exitCode: 0, stdout: await listPrices({ beadId: rest[0] }, deps.prices) };
  }
  const valued = ['--reason', '--cause', '--category'];
  const given: Record<string, string> = {};
  const positional: string[] = [];
  for (let i = 0; i < args.length; i++) {
    if (valued.includes(args[i])) {
      if (!args[i + 1]) {
        return usage(text);
      }
      given[args[i]] = args[++i];
    } else if (!args[i].startsWith('--')) {
      positional.push(args[i]);
    }
  }
  const [bead, validation] = positional;
  if (!deps.validate || !bead || !validation || positional.length > 2) {
    return usage(text);
  }
  const { '--reason': reason, '--cause': cause, '--category': category } = given;
  return requestValidation({ beadId: bead, validation, ...(reason ? { reason } : {}), ...(cause ? { cause } : {}), ...(category ? { category } : {}) }, deps.validate);
}

/** The argv-parsing and dispatch shared by `main` and the unit suite (bw-smgt.2 AC1): same verbs, same output shape. */
export async function runCli(argv: readonly string[], deps: CliDeps): Promise<CliResult> {
  const [verb, ...rest] = argv;
  switch (verb) {
    case 'verify':
      return cmdVerify(rest[0], deps);
    case 'land':
      return cmdLand(rest.includes('--batch'), deps);
    case 'eligible':
      return cmdEligible(deps);
    case 'settings':
      return rest[0] === 'show' && deps.settings ? { exitCode: 0, stdout: formatSettingsShow(deps.settings()) + (deps.gates ? formatGatesShow(deps.gates()) : '') } : usage('usage: bw settings show');
    case 'gates':
      return cmdGatesShow(rest, deps);
    case 'validations':
      return rest[0] === 'list' && deps.validations ? { exitCode: 0, stdout: formatValidationsList(deps.validations()) } : usage('usage: bw validations list');
    case 'validate':
      return cmdValidate(rest, deps);
    default:
      return usage('usage: bw verify <id> | bw land [--batch] | bw eligible --json | bw settings show | bw gates show <gate> [--bead <id>] | bw validations list | bw validate <bead> <validation>');
  }
}

/** The real ports: `bd` over child_process, real git, and the project's own settings file (shared with the extension, src/settings/projectSettings.ts). */
function realDeps(repo: string): CliDeps {
  const home = beadweaverHome();
  const name = projectName(repo);
  migrateProjectSettings(home, name, path.join(repo, '.vscode', 'settings.json'));
  const strategy = () => readSettings({ home, name, repoRoot: repo }).settings.landStrategy;
  const backend = new BdBackend(repo, execBd);
  const table = () => validationsOf(readSettings({ home, name, repoRoot: repo }).settings);
  return {
    backend,
    workspaceFor: (issue, runTag) => {
      const wt = issue.metadata?.git_worktree_path;
      return typeof wt === 'string' && wt.trim() !== '' ? gitVerifyWorkspace(wt, { beadId: issue.id, runTag, commandTimeouts: () => readSettings({ home, name, repoRoot: repo }).settings.gateTimeouts }) : undefined;
    },
    commands: readSettings({ home, name, repoRoot: repo }).settings.gateCommands,
    commandTimeouts: readSettings({ home, name, repoRoot: repo }).settings.gateTimeouts,
    git: gitQueueGit(repo, undefined, undefined, undefined, strategy),
    batchGit: gitBatchGit(repo, undefined, undefined, strategy),
    settings: () => readSettings({ home, name, repoRoot: repo }),
    gates: (bead) => effectiveGates({ home, name, repoRoot: repo }, bead),
    validations: table,
    validate: {
      ...gitValidatePorts(table),
      baseline: targetBaselinePort(repo),
      backend,
      events: new EventLog(backend, { log: (line) => process.stderr.write(`${line}\n`), now: Date.now }),
      ci: gitCiPorts(repo, (line) => process.stdout.write(`${line}\n`)),
      // The merge gate's loop settings for this bead (bw-tfwx.9): its failed rounds, what stops it, and the optional-run budget.
      loop: (bead) => effectiveGates({ home, name, repoRoot: repo }, bead).loops?.merge.values ?? DEFAULT_LOOP,
    },
    prices: {
      backend,
      ...gitPricePorts(() => resolveMainRefAsync(repo),listRuns, {
        table,
        areas: () => Object.fromEntries(Object.entries(effectiveGates({ home, name, repoRoot: repo }).areas).map(([n, a]) => [n, a.paths])),
        loop: () => effectiveGates({ home, name, repoRoot: repo }).loops?.merge.values ?? { optionalRuns: 6, runsAtOnce: 2 },
        now: Date.now,
      }),
    },
  };
}

/* istanbul ignore next -- exercises a real process; covered by running the built CLI, not the unit suite */
async function main(): Promise<void> {
  const { exitCode, stdout } = await runCli(process.argv.slice(2), realDeps(process.cwd()));
  process.stdout.write(stdout);
  process.exitCode = exitCode;
}

/* istanbul ignore next */
if (require.main === module) {
  main().catch((e) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  });
}
