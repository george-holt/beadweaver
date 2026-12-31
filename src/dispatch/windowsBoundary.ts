/**
 * The OS boundary of a dispatched session on Windows (bw-dhns.6; docs/design/clean-install.md section 3.2): the whole
 * `claude` process runs at Low integrity under the launcher (scripts/launcher/confine.cs), so Windows refuses its
 * writes, and those of every process it starts, outside the folders opened here. Why each one is opened:
 * docs/spikes/windows-confinement/README.md. No `vscode` import.
 */
import { execFile } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { adminDirOf, BoundaryProject, serverOf, sessionFiles } from './boundary';
import { resolveClaudeExecutableAsync } from './claudeExecutable';
import { markOnboarded } from './folderTrust';

/** The `session_boundary` value of a session started under the launcher. */
export const WINDOWS_BOUNDARY = 'windows';

/** The one Claude Code config folder every confined session shares: the user signs in to it once. */
export const confinedConfigDir = (beadweaverHome: string): string => path.join(beadweaverHome, 'sandbox', 'claude-config');

/** Whether a confined session finds a sign-in: its own config folder's, or one the environment carries. */
export function confinedSignedIn(beadweaverHome: string, env: NodeJS.ProcessEnv = process.env): boolean {
  return !!(env.ANTHROPIC_API_KEY || env.CLAUDE_CODE_OAUTH_TOKEN) || fs.existsSync(path.join(confinedConfigDir(beadweaverHome), '.credentials.json'));
}

// A bead's plan file is beside the launcher; the launcher writes why it started nothing to `<plan>.error`.
const planFile = (binDir: string, beadId: string): string => path.join(binDir, 'plans', `${beadId}.txt`);

/** Why the last launch of the bead's session started nothing (bw-nxmg); undefined when it did not fail. */
export async function readLaunchError(beadweaverHome: string, beadId: string): Promise<string | undefined> {
  try {
    return (await fs.promises.readFile(`${planFile(path.join(beadweaverHome, 'bin'), beadId)}.error`, 'utf8')).trim() || undefined;
  } catch {
    return undefined;
  }
}

export interface Opening {
  /** The session's bead: the only event log it may write. */
  beadId: string;
  /** The bead's worktree. */
  worktree: string;
  /** The store's `.beads` folder: the main checkout's, or a Stealth repo's outside one. */
  beadsDir: string;
  /** TEMP of this session. */
  scratch: string;
  configDir: string;
  npmCache: string;
  /** The private copy of Git. */
  gitRoot: string;
}

/**
 * The launcher's options for one session, one per line: what it may write, what stays closed inside that, and its
 * environment. Creates the folders, since the launcher opens only folders that are there.
 */
export function confinePlan(o: Opening): { lines: string[]; write: string[] } {
  const admin = adminDirOf(o.worktree);
  const git = path.dirname(path.dirname(admin));
  const inGit = (...parts: string[]) => path.join(git, ...parts);
  const embedded = !serverOf(o.beadsDir);
  const made = [
    o.scratch,
    o.configDir,
    o.npmCache,
    // What a commit writes. config, hooks, packed-refs and the other refs stay closed.
    inGit('objects'),
    inGit('refs', 'heads', 'bead'),
    inGit('logs', 'refs', 'heads', 'bead'),
    // The kit's hook state and run logs; the rest of this folder is the guards' own code and stays closed.
    inGit('beadweaver', 'state'),
    inGit('beadweaver', 'runs'),
    path.join(o.beadsDir, 'bw-media'),
    ...(embedded ? [path.join(o.beadsDir, 'embeddeddolt')] : []),
  ];
  for (const dir of made) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const write = [o.worktree, admin, ...made, ...sessionFiles(o.beadsDir, o.beadId, embedded)].map((p) => path.resolve(p));
  const protect = [path.join(o.worktree, '.git'), path.join(admin, 'commondir'), path.join(admin, 'gitdir')];
  const env = {
    TEMP: o.scratch,
    TMP: o.scratch,
    CLAUDE_CODE_TMPDIR: o.scratch,
    npm_config_cache: o.npmCache,
    CLAUDE_CONFIG_DIR: o.configDir,
    // It could not write its own install folder.
    DISABLE_AUTOUPDATER: '1',
    // Git Bash and shell hooks do not start at Low from the installed Git.
    CLAUDE_CODE_GIT_BASH_PATH: path.join(o.gitRoot, 'bin', 'bash.exe'),
  };
  const lines = [
    ...write.flatMap((dir) => ['--write', dir]),
    ...protect.flatMap((file) => ['--protect', path.resolve(file)]),
    ...Object.entries(env).flatMap(([name, value]) => ['--env', `${name}=${value}`]),
    ...['cmd', 'bin'].flatMap((dir) => ['--path', path.join(o.gitRoot, dir)]),
  ];
  return { lines, write };
}

/** The installed Git's root, from where its `git.exe` was found. */
export function gitRootOf(gitExe: string, exists: (p: string) => boolean = fs.existsSync): string | undefined {
  for (let dir = path.dirname(gitExe); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (exists(path.join(dir, 'usr', 'bin', 'bash.exe'))) {
      return dir;
    }
  }
  return undefined;
}

/** What Git Bash, git and its hooks need of an installed Git (about 280 MB; the spike's set). */
const GIT_PARTS = ['bin', 'cmd', 'etc', 'usr/bin', 'usr/lib/ssh', 'mingw64/bin', 'mingw64/libexec', 'mingw64/etc', 'mingw64/share/git-core'];

/**
 * A copy of the installed Git under `into`, made once per installed version. Only confined sessions may run it: Git
 * Bash that an unconfined process started first cannot be joined from Low. Returns its root.
 */
export async function privateGit(gitRoot: string, into: string): Promise<string> {
  const stat = fs.statSync(path.join(gitRoot, 'mingw64', 'bin', 'git.exe'));
  const key = createHash('sha1').update(`${gitRoot}|${stat.size}|${stat.mtimeMs}`).digest('hex').slice(0, 12);
  const copy = path.join(into, key);
  if (fs.existsSync(copy)) {
    return copy;
  }
  const partial = `${copy}.${process.pid}.tmp`;
  try {
    for (const part of GIT_PARTS) {
      if (fs.existsSync(path.join(gitRoot, part))) {
        await fs.promises.cp(path.join(gitRoot, part), path.join(partial, part), { recursive: true });
      }
    }
    for (const dir of ['tmp', 'dev']) {
      fs.mkdirSync(path.join(partial, dir), { recursive: true });
    }
    await fs.promises.rename(partial, copy);
  } catch (e) {
    if (!fs.existsSync(copy)) {
      throw e;
    }
  } finally {
    await fs.promises.rm(partial, { recursive: true, force: true });
  }
  return copy;
}

/** The programs a confined launch needs, all found or made before the first one. */
export interface Prepared {
  launcher: string;
  gitRoot: string;
  claude: string;
}

const onPath = (name: string): Promise<string | undefined> =>
  new Promise((resolve) => execFile('where', [name], { timeout: 10000, windowsHide: true }, (error, stdout) => resolve(error ? undefined : String(stdout).split(/\r?\n/)[0].trim() || undefined)));

/** Builds the launcher and the private Git, and finds `claude`. `extensionDir` holds scripts/launcher. */
export async function prepareWindows(beadweaverHome: string, extensionDir: string): Promise<Prepared> {
  const git = await onPath('git');
  const installed = git === undefined ? undefined : gitRootOf(git);
  if (installed === undefined) {
    throw new Error('Git for Windows was not found on PATH');
  }
  const claude = await resolveClaudeExecutableAsync();
  if (claude === undefined || !claude.toLowerCase().endsWith('.exe')) {
    throw new Error("Claude Code's claude.exe was not found on PATH");
  }
  const build = require(path.join(extensionDir, 'scripts', 'launcher', 'build.js')) as { buildLauncherAsync(outDir: string): Promise<string> };
  const launcher = await build.buildLauncherAsync(path.join(beadweaverHome, 'bin'));
  return { launcher, claude, gitRoot: await privateGit(installed, path.join(beadweaverHome, 'sandbox', 'git')) };
}

export type ShellKind = 'powershell' | 'cmd' | 'posix';

export const shellKind = (shellPath: string): ShellKind => {
  const name = path.win32.basename(shellPath).toLowerCase();
  return /^(pwsh|powershell)(\.exe)?$/.test(name) ? 'powershell' : /^cmd(\.exe)?$/.test(name) ? 'cmd' : 'posix';
};

/** `claude <args>` as the line that runs the same under the launcher, in the terminal's shell. */
export function confinedLine(command: string, launcher: string, plan: string, claude: string, shell: ShellKind): string {
  const quoted = (p: string) => `"${shell === 'posix' ? p.replace(/\\/g, '/') : p}"`;
  return `${shell === 'powershell' ? '& ' : ''}${quoted(launcher)} --plan ${quoted(plan)} -- ${quoted(claude)} ${command.slice('claude '.length)}`;
}

/** Whether a session command can be put under the launcher: it starts `claude` itself. */
export const wrappable = (command: string): boolean => command.startsWith('claude ');

export interface WindowsDeps {
  platform?: NodeJS.Platform;
  prepare: () => Promise<Prepared>;
  shell: () => string;
  /** Trusts the folder for the confined config when the user already trusts it in their own. */
  carryTrust?: (cwd: string, configDir: string) => void;
  /** Takes folders back from Low (`confine --close`). */
  run?: (launcher: string, args: string[]) => void;
  /** How the user signs Claude Code in for the confined sessions (bw-rjhq); without it no launch waits for a sign-in. */
  signIn?: SignInDeps;
  /** Where a sign-in the environment carries is looked for; default: this process's. */
  env?: NodeJS.ProcessEnv;
}

/** A terminal running Claude Code's own sign-in. */
export interface SignInTerminal {
  /** Settles when the program has ended, however it did. */
  ended: Promise<void>;
  close(): void;
}

export interface SignInDeps {
  /** Asks the user whether to sign in now; false starts nothing. */
  ask(): Promise<boolean>;
  /** Runs `<claude> auth login` in a terminal the user sees, with `env` added to its environment. */
  open(claude: string, env: Record<string, string>): SignInTerminal;
  /** How often the sign-in file is looked for while the terminal is open. */
  pollMs?: number;
}

export type SignInResult = { ok: true } | { ok: false; message: string };

const NOT_SIGNED_IN = 'Claude Code is not signed in for Beadweaver sessions, which keep a sign-in of their own on Windows';

/** The boundary of the open project on a Windows computer: whether it can be set up, and what a launch runs. */
export class WindowsBoundary {
  private prepared: Prepared | undefined;
  private preparing: Promise<string | undefined> | undefined;
  /** The folders opened for each bead's session that has not ended. */
  private readonly open = new Map<string, string[]>();

  constructor(
    private readonly project: () => BoundaryProject | undefined,
    private readonly deps: WindowsDeps,
  ) {}

  private get windows(): boolean {
    return (this.deps.platform ?? process.platform) === 'win32';
  }

  /** Why no session can be bounded now; undefined when it can. The first call builds what a launch needs. */
  unavailable(): Promise<string | undefined> {
    if (!this.windows) {
      return Promise.resolve('this computer is not Windows');
    }
    if (!this.project()) {
      return Promise.resolve('no project folder is open');
    }
    this.preparing ??= this.deps
      .prepare()
      .then(
        (prepared) => {
          this.prepared = prepared;
          return undefined;
        },
        (e) => {
          this.prepared = undefined; // the bead records detection only, so its session must not be bounded
          return e instanceof Error ? e.message : String(e);
        },
      )
      .finally(() => (this.preparing = undefined));
    return this.preparing;
  }

  private signingIn: Promise<SignInResult> | undefined;

  /**
   * Before a session that will be confined (bw-rjhq): ok when the confined config folder holds a sign-in, or the
   * environment carries one. Otherwise the user is asked, Claude Code's own sign-in runs on that folder in a terminal,
   * and this settles when its sign-in file appears (ok) or the terminal ends without one (not ok: nothing is started).
   * A first session with no sign-in would stop at Claude Code's setup screens while its bead shows Running. Slings made
   * meanwhile share the one sign-in.
   */
  signIn(): Promise<SignInResult> {
    const p = this.project();
    const prepared = this.prepared;
    const how = this.deps.signIn;
    const signedIn = () => p !== undefined && confinedSignedIn(p.beadweaverHome, this.deps.env);
    if (!this.windows || !p || p.off || !prepared || !how || signedIn()) {
      return Promise.resolve({ ok: true });
    }
    const home = p.beadweaverHome;
    this.signingIn ??= (async (): Promise<SignInResult> => {
      if (!(await how.ask())) {
        return { ok: false, message: `${NOT_SIGNED_IN}. Sign-in was cancelled, so no session was started.` };
      }
      const configDir = confinedConfigDir(home);
      fs.mkdirSync(configDir, { recursive: true });
      const terminal = how.open(prepared.claude, { CLAUDE_CONFIG_DIR: configDir });
      let ended = false;
      void terminal.ended.then(
        () => (ended = true),
        () => (ended = true),
      );
      while (!ended && !signedIn()) {
        await new Promise((r) => setTimeout(r, how.pollMs ?? 500));
      }
      if (!signedIn()) {
        return { ok: false, message: `${NOT_SIGNED_IN}. The sign-in ended without one, so no session was started. Sling again to sign in.` };
      }
      terminal.close();
      return { ok: true };
    })().finally(() => (this.signingIn = undefined));
    return this.signingIn;
  }

  /**
   * The line a bead's terminal runs for `command`. `recorded`: the bead already says `windows` (a resume), so it is
   * never started unbounded. A resume of any other bead stays unbounded, since its transcript is in the user's own
   * config folder. A session that must be bounded and cannot be runs nothing and says why.
   */
  command(beadId: string, command: string, cwd: string | undefined, recorded: boolean): string {
    const p = this.project();
    const resume = / --resume /.test(command);
    const bounded = resume ? recorded || this.open.has(beadId) : !p?.off && (this.prepared !== undefined || recorded);
    const failed = p && `${planFile(path.join(p.beadweaverHome, 'bin'), beadId)}.error`;
    if (failed) {
      fs.rmSync(failed, { force: true }); // an earlier launch's reason is not this one's
    }
    if (!this.windows || !p || !bounded || !wrappable(command)) {
      return command;
    }
    try {
      if (!this.prepared || cwd === undefined) {
        throw new Error(cwd === undefined ? 'the bead has no worktree' : 'the Windows launcher is not ready yet; try again');
      }
      const configDir = confinedConfigDir(p.beadweaverHome);
      const sandbox = path.join(p.beadweaverHome, 'sandbox');
      const plan = confinePlan({ beadId, worktree: cwd, beadsDir: p.beadsDir, scratch: path.join(sandbox, 'tmp', beadId), configDir, npmCache: path.join(sandbox, 'npm-cache'), gitRoot: this.prepared.gitRoot });
      // Beside the launcher, where no confined session can write it.
      const file = planFile(path.dirname(this.prepared.launcher), beadId);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${plan.lines.join('\n')}\n`);
      this.deps.carryTrust?.(cwd, configDir);
      // bw-rjhq: a config folder Claude Code has never run in opens on its setup screens, with the bead showing Running.
      // Those screens are also where it signs the user in, so they are skipped only once the folder holds a sign-in.
      if (fs.existsSync(path.join(configDir, '.credentials.json'))) {
        try {
          markOnboarded(path.join(configDir, '.claude.json'));
        } catch {
          // Claude Code shows its setup
        }
      }
      this.open.set(beadId, plan.write);
      return confinedLine(command, this.prepared.launcher, file, this.prepared.claude, shellKind(this.deps.shell()));
    } catch (e) {
      const why = (e instanceof Error ? e.message : String(e)).replace(/["'$`\r\n]/g, ' ');
      if (failed) {
        fs.mkdirSync(path.dirname(failed), { recursive: true });
        fs.writeFileSync(failed, why);
      }
      return `echo "Beadweaver started no session: ${why}"`;
    }
  }

  /**
   * The bead's session is over: its folders are closed to Low processes again. The folders every session shares are
   * closed once no confined session is left; the config folder and the npm cache are Beadweaver's own and stay open.
   */
  closed(beadId: string): void {
    const mine = this.open.get(beadId);
    if (mine === undefined || !this.prepared) {
      return;
    }
    this.open.delete(beadId);
    const still = new Set([...this.open.values()].flat());
    const own = this.project()?.beadweaverHome;
    const close = mine.filter((dir) => !still.has(dir) && !(own !== undefined && dir.startsWith(path.resolve(own, 'sandbox') + path.sep)) && fs.existsSync(dir));
    if (close.length > 0) {
      this.deps.run?.(this.prepared.launcher, ['--close', ...close]);
    }
  }
}
