/**
 * The life of a project's local-settings folder, `~/.beadweaver/projects/<name>-<code>/` (bw-egej.5): moving the pre-key
 * `<name>.json` into it once, remembering which checkout it belongs to, and finding a folder left behind when a repo moved.
 * Pure (no `vscode`): the extension asks the user, these functions do the file work. Never touches anything outside `home`.
 *
 * Stray files: `projects/<name>.json` files whose name is a bead's worktree folder (`bw-gfmd.json`, `bw-smgt.2.json`, ...) were
 * written when a worktree's own folder name was taken as the project. No checkout has such a folder name as its main checkout,
 * so nothing ever moves or adopts them; they are left where they are and can be deleted by hand.
 */

import * as fs from 'fs';
import * as path from 'path';
import { legacyProjectSettingsPath, mainCheckoutRoot, projectCodeOf, projectFolderPath, projectName, projectSettingsPath } from './projectSettings';

/** Names which checkout a project folder belongs to; written next to `settings.json`. */
const LOCATION_FILE = 'location.json';

/** `repoRoot`'s main checkout, as recorded in its project folder, or undefined when nothing was recorded. */
export function recordedLocation(home: string, key: string): string | undefined {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(projectFolderPath(home, key), LOCATION_FILE), 'utf8')) as { path?: unknown };
    return typeof raw.path === 'string' && raw.path !== '' ? raw.path : undefined;
  } catch {
    return undefined;
  }
}

function writeLocation(home: string, key: string, mainRoot: string): void {
  const file = path.join(projectFolderPath(home, key), LOCATION_FILE);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ path: mainRoot }, null, 2) + '\n');
}

/**
 * Moves the old `projects/<folder name>.json` into this repo's own folder, once: only when the new `settings.json` does not exist
 * yet. Whichever same-named clone is opened first takes the old file; the other starts empty, which is the point of the change.
 * The old file is renamed, not copied, so it can never be taken twice.
 */
export function migrateLegacyProjectFile(home: string, repoRoot: string): { moved: boolean } {
  const main = mainCheckoutRoot(repoRoot);
  const key = projectName(repoRoot);
  const legacy = legacyProjectSettingsPath(home, path.basename(main));
  const dest = projectSettingsPath(home, key);
  if (fs.existsSync(dest) || !fs.existsSync(legacy)) {
    return { moved: false };
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.renameSync(legacy, dest);
  writeLocation(home, key, main);
  return { moved: true };
}

/**
 * Moves a Stealth repo's old outside bead store, `stores/<folder name>`, to `stores/<key>` once, by rename only: nothing is
 * copied or deleted, and it refuses when `stores/<key>` already exists. Like the settings file, the first same-named clone
 * opened takes it. Run before any bd process opens the store.
 */
export function migrateLegacyStore(home: string, repoRoot: string): { moved: boolean } {
  const legacy = path.join(home, 'stores', path.basename(mainCheckoutRoot(repoRoot)));
  const dest = path.join(home, 'stores', projectName(repoRoot));
  if (legacy === dest || !fs.existsSync(legacy) || fs.existsSync(dest)) {
    return { moved: false };
  }
  fs.renameSync(legacy, dest);
  return { moved: true };
}

/** Keeps the folder's recorded location current; does nothing for a project with no settings file yet. */
export function recordProjectLocation(home: string, repoRoot: string): void {
  const key = projectName(repoRoot);
  const main = mainCheckoutRoot(repoRoot);
  if (fs.existsSync(projectSettingsPath(home, key)) && recordedLocation(home, key) !== main) {
    writeLocation(home, key, main);
  }
}

export interface AdoptableProject {
  /** The folder's key, `<name>-<code>`. */
  key: string;
  /** The checkout it was recorded for. */
  was: string;
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Project folders that look like this repo's settings left behind by a move: the same folder name, a different code, a recorded
 * location that is no longer a checkout, and none that this repo already has settings of its own. A folder with no recorded
 * location is not offered (nothing says it was ever this repo).
 */
export function findAdoptableProjects(home: string, repoRoot: string): AdoptableProject[] {
  const key = projectName(repoRoot);
  if (fs.existsSync(projectSettingsPath(home, key))) {
    return [];
  }
  const name = path.basename(mainCheckoutRoot(repoRoot));
  const shape = new RegExp(`^${escapeRe(name)}-[0-9a-f]{6}$`);
  let entries: string[];
  try {
    entries = fs.readdirSync(path.join(home, 'projects'));
  } catch {
    return [];
  }
  const found: AdoptableProject[] = [];
  for (const entry of entries) {
    if (entry === key || !shape.test(entry) || !fs.existsSync(projectSettingsPath(home, entry))) {
      continue;
    }
    const was = recordedLocation(home, entry);
    // The code must be the one the recorded location gives, and that checkout must be gone: a live match is another clone's.
    if (was !== undefined && projectCodeOf(was) === entry.slice(-6) && !fs.existsSync(path.join(was, '.git'))) {
      found.push({ key: entry, was });
    }
  }
  return found.sort((a, b) => a.key.localeCompare(b.key));
}

/** Moves the project folder `fromKey` to this repo's key and records the new location. Refuses when this repo already has settings. */
export function adoptProject(home: string, repoRoot: string, fromKey: string): { adopted: boolean } {
  const key = projectName(repoRoot);
  const from = projectFolderPath(home, fromKey);
  if (fromKey === key || fs.existsSync(projectSettingsPath(home, key)) || !fs.existsSync(projectSettingsPath(home, fromKey))) {
    return { adopted: false };
  }
  const to = projectFolderPath(home, key);
  fs.rmSync(to, { recursive: true, force: true }); // an empty folder a failed run left behind; settings.json is known absent
  fs.renameSync(from, to);
  writeLocation(home, key, mainCheckoutRoot(repoRoot));
  // The Stealth store that belonged to the old folder follows it, unless this key already has one.
  const oldStore = path.join(home, 'stores', fromKey);
  const newStore = path.join(home, 'stores', key);
  if (fs.existsSync(oldStore) && !fs.existsSync(newStore)) {
    fs.renameSync(oldStore, newStore);
  }
  return { adopted: true };
}
