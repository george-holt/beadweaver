/**
 * Beadweaver's own shared installs (bw-weaj, docs/design/conventions.md#verify "Shared dependencies"): when the main
 * checkout's `node_modules` does not match a lockfile, it is installed once under `<beadweaver home>/shared-deps/<hash>`
 * and every checkout with that lockfile links it. No `vscode` import.
 *
 * A checkout's `node_modules` is a real directory with one link per package, never one link to the copy's
 * `node_modules`: `npm ci` empties the directory it finds, through a link too, while removing a package's link leaves the
 * package alone.
 */

import { createHash } from 'crypto';
import * as fs from 'fs/promises';
import * as path from 'path';
import { withoutAsar } from './noAsarFs';

/** Runs the project's install in `dir` (`npm ci`). */
export type InstallDependencies = (dir: string) => Promise<{ exitCode: number; output: string }>;

export interface LockfileJson {
  packages?: Record<string, unknown>;
}

/** In a checkout's `node_modules`: the shared copy its links point into. */
const MARKER = '.beadweaver-shared';

export function sharedDependenciesDir(home: string): string {
  return path.join(home, 'shared-deps');
}

export async function readJsonFile(p: string): Promise<LockfileJson | undefined> {
  try {
    return JSON.parse(await fs.readFile(p, 'utf8'));
  } catch {
    return undefined;
  }
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) {
    return true;
  }
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return false;
  }
  const ak = Object.keys(a);
  const bk = Object.keys(b);
  return ak.length === bk.length && ak.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

async function isDirectory(p: string): Promise<boolean> {
  try {
    return (await fs.stat(p)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Whether `nmDir` (a `node_modules` directory) was installed from `lockfile` (bw-ayun): every required (non-optional)
 * package `lockfile.packages` lists also appears, unchanged, in `nmDir/.package-lock.json` — the record npm itself
 * writes after an install, a filtered copy of the lockfile it installed from. An optional package's absence proves
 * nothing (npm skips the ones its platform does not need); the root `""` entry is metadata, not a dependency.
 */
export async function nodeModulesMatchesLockfile(nmDir: string, lockfile: LockfileJson): Promise<boolean> {
  const installed = await readJsonFile(path.join(nmDir, '.package-lock.json'));
  if (!installed?.packages || !lockfile.packages) {
    return false;
  }
  let declaresBins = false;
  for (const [key, entry] of Object.entries(lockfile.packages)) {
    if (key === '') {
      continue;
    }
    if (entry && typeof entry === 'object' && (entry as { optional?: boolean }).optional === true) {
      continue;
    }
    if (!deepEqual(installed.packages[key], entry)) {
      return false;
    }
    declaresBins ||= !!entry && typeof entry === 'object' && 'bin' in entry;
  }
  // bw-eybk: an install whose .bin was lost cannot run npm scripts, whatever its install record says.
  return !declaresBins || (await isDirectory(path.join(nmDir, '.bin')));
}

/** Removes `p` if it is a link (the link only, never its target); true when it was one. */
export async function unlinkIfLink(p: string): Promise<boolean> {
  try {
    if (!(await fs.lstat(p)).isSymbolicLink()) {
      return false;
    }
  } catch {
    return false;
  }
  await fs.rmdir(p).catch(() => fs.unlink(p));
  return true;
}

/**
 * Removes every link a checkout's `node_modules` keeps to packages elsewhere: the directory itself when it is one link,
 * else each package's (and each scoped package's) link. Run before anything that may follow links removes the checkout
 * (`git worktree remove` does, on Windows: bw-ncrj; so does a recursive `fs.rmSync` in VS Code's runtime: bw-veipw).
 */
export async function unlinkNodeModules(nm: string): Promise<void> {
  if (await unlinkIfLink(nm)) {
    return;
  }
  const entries = await fs.readdir(nm, { withFileTypes: true }).catch(() => []);
  await Promise.all(
    entries.map(async (e) => {
      const p = path.join(nm, e.name);
      if (e.isSymbolicLink()) {
        await unlinkIfLink(p).catch(() => false);
      } else if (e.isDirectory() && e.name.startsWith('@')) {
        const scoped = await fs.readdir(p).catch(() => []);
        await Promise.all(scoped.map((s) => unlinkIfLink(path.join(p, s)).catch(() => false)));
      }
    }),
  );
}

/** False when `nm` links a shared copy that is no longer the install it was: the checkout needs its links again. */
export async function sharedCopyIntact(nm: string, lockfile: LockfileJson): Promise<boolean> {
  const copy = await fs.readFile(path.join(nm, MARKER), 'utf8').catch(() => undefined);
  return copy === undefined || nodeModulesMatchesLockfile(path.join(copy, 'node_modules'), lockfile);
}

const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall', 'prepare'];

/**
 * The name of the copy `checkout`'s dependencies belong in, or `undefined` when they cannot be installed away from the
 * repo: a root install script or a package the repo holds itself (a workspace, a `file:` dependency) needs the sources.
 */
async function copyKey(checkout: string, lockfile: LockfileJson): Promise<string | undefined> {
  const manifest = (await readJsonFile(path.join(checkout, 'package.json'))) as { scripts?: Record<string, string> } | undefined;
  if (!manifest || !lockfile.packages || INSTALL_SCRIPTS.some((s) => manifest.scripts?.[s] !== undefined)) {
    return undefined;
  }
  const packages: [string, unknown][] = [];
  for (const [key, entry] of Object.entries(lockfile.packages)) {
    const e = (entry ?? {}) as { link?: boolean; resolved?: string; name?: string; version?: string };
    if (key === '') {
      const { name: _name, version: _version, ...rest } = e; // the project's own version does not change what is installed
      packages.push([key, rest]);
      continue;
    }
    if (!key.startsWith('node_modules/') || e.link || e.resolved?.startsWith('file:')) {
      return undefined;
    }
    packages.push([key, entry]);
  }
  if (packages.every(([key]) => key === '')) {
    return undefined;
  }
  const npmrc = await fs.readFile(path.join(checkout, '.npmrc'), 'utf8').catch(() => '');
  return createHash('sha256').update(JSON.stringify([process.platform, process.arch, npmrc, packages])).digest('hex').slice(0, 16);
}

async function removeTree(dir: string): Promise<void> {
  await withoutAsar(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
}

/** Installs the copy beside its final place and moves it in whole, so a copy under its own name is always complete. */
async function buildCopy(checkout: string, copy: string, lockfile: LockfileJson, install: InstallDependencies): Promise<string | undefined> {
  const staging = `${copy}.tmp-${process.pid}-${Date.now()}`;
  await fs.mkdir(staging, { recursive: true });
  try {
    for (const name of ['package.json', 'package-lock.json', '.npmrc']) {
      await fs.copyFile(path.join(checkout, name), path.join(staging, name)).catch((e: NodeJS.ErrnoException) => {
        if (e.code !== 'ENOENT') {
          throw e;
        }
      });
    }
    const { exitCode, output } = await install(staging);
    await fs.rm(path.join(staging, '.npmrc'), { force: true }); // it can hold a registry token: not kept
    if (exitCode !== 0 || !(await nodeModulesMatchesLockfile(path.join(staging, 'node_modules'), lockfile))) {
      return `the shared install failed (exit ${exitCode}): ${output.slice(-2000)}`;
    }
    await removeTree(copy);
    for (let attempt = 1; ; attempt++) {
      try {
        await fs.rename(staging, copy);
        return undefined;
      } catch (e) {
        if (await nodeModulesMatchesLockfile(path.join(copy, 'node_modules'), lockfile)) {
          return undefined; // another window built it first
        }
        if (attempt >= 10) {
          throw e; // Windows can hold a new file for a moment (a virus scan): tried for a few seconds
        }
        await new Promise((r) => setTimeout(r, 300));
      }
    }
  } finally {
    await removeTree(staging).catch(() => undefined);
  }
}

const building = new Map<string, Promise<string | undefined>>();

/** Fills `nm` with one link per package of the copy; `.bin`'s shims are copied, as their paths are relative. */
async function linkPackages(copy: string, nm: string): Promise<void> {
  const from = path.join(copy, 'node_modules');
  await fs.mkdir(nm, { recursive: true });
  await fs.writeFile(path.join(nm, MARKER), copy); // first: from here the copy counts as in use
  const link = (name: string) => fs.symlink(path.join(from, name), path.join(nm, name), 'junction');
  const entries = await fs.readdir(from, { withFileTypes: true });
  await Promise.all(
    entries.map(async (e) => {
      if (e.name === '.cache') {
        return; // tools write here: each checkout gets its own
      }
      if (e.name === '.bin') {
        await fs.cp(path.join(from, e.name), path.join(nm, e.name), { recursive: true, verbatimSymlinks: true });
      } else if (e.isFile()) {
        await fs.copyFile(path.join(from, e.name), path.join(nm, e.name));
      } else if (e.name.startsWith('@')) {
        await fs.mkdir(path.join(nm, e.name), { recursive: true });
        await Promise.all((await fs.readdir(path.join(from, e.name))).map((s) => link(path.join(e.name, s))));
      } else {
        await link(e.name);
      }
    }),
  );
}

/** Records that `checkout` links `copy`, for `removeUnused`. */
async function addUser(copy: string, checkout: string): Promise<void> {
  const users = path.join(copy, 'users');
  await fs.mkdir(users, { recursive: true });
  const name = createHash('sha256').update(checkout).digest('hex').slice(0, 16);
  await fs.writeFile(path.join(users, name), checkout);
}

/** A staging folder older than this was left by a host that died. */
const ABANDONED_MS = 60 * 60 * 1000;

/**
 * Removes every copy but `keep` that no checkout links any more. Each is renamed at once and deleted in the background;
 * one that cannot be renamed (a program in it is running) waits for the next time.
 */
async function removeUnused(root: string, keep: string): Promise<void> {
  for (const name of await fs.readdir(root).catch(() => [])) {
    const dir = path.join(root, name);
    if (dir === keep) {
      continue;
    }
    if (name.includes('.old-')) {
      void removeTree(dir).catch(() => undefined);
      continue;
    }
    if (name.includes('.tmp-')) {
      const age = await fs.stat(dir).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > ABANDONED_MS) {
        void removeTree(dir).catch(() => undefined);
      }
      continue;
    }
    let used = false;
    for (const user of await fs.readdir(path.join(dir, 'users')).catch(() => [])) {
      const checkout = await fs.readFile(path.join(dir, 'users', user), 'utf8').catch(() => '');
      used ||= (await fs.readFile(path.join(checkout, 'node_modules', MARKER), 'utf8').catch(() => '')) === dir;
    }
    if (!used) {
      const old = `${dir}.old-${Date.now()}`;
      if (await fs.rename(dir, old).then(() => true, () => false)) {
        void removeTree(old).catch(() => undefined);
      }
    }
  }
}

export type SharedLink =
  | { linked: true; installed: boolean; copy: string }
  /** `failure` when the copy could not be built; absent when these dependencies cannot be shared. */
  | { linked: false; failure?: string };

/**
 * Links `checkout/node_modules` (which must not exist) to the shared copy for its lockfile, installing that copy first
 * when there is none. Callers that ask while it is being installed wait for the one install.
 */
export async function linkSharedDependencies(checkout: string, lockfile: LockfileJson, home: string, install: InstallDependencies): Promise<SharedLink> {
  const key = await copyKey(checkout, lockfile);
  if (key === undefined) {
    return { linked: false };
  }
  const root = sharedDependenciesDir(home);
  const copy = path.join(root, key);
  let installed = false;
  let pending = building.get(copy);
  if (pending === undefined && !(await nodeModulesMatchesLockfile(path.join(copy, 'node_modules'), lockfile))) {
    installed = true;
    pending = building.get(copy) ?? buildCopy(checkout, copy, lockfile, install).finally(() => building.delete(copy));
    building.set(copy, pending);
  }
  const failure = await pending;
  if (failure !== undefined) {
    return { linked: false, failure };
  }
  await addUser(copy, checkout);
  const nm = path.join(checkout, 'node_modules');
  try {
    await linkPackages(copy, nm);
  } catch (e) {
    await unlinkNodeModules(nm);
    await removeTree(nm).catch(() => undefined);
    return { linked: false, failure: `linking the shared install failed: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (installed) {
    await removeUnused(root, copy).catch(() => undefined);
  }
  return { linked: true, installed, copy };
}
