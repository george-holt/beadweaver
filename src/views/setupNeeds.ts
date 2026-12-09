import * as path from 'path';
import type { FolderFacts } from '../backend/folderFacts';

export type { FolderFacts };

/** What the page asks for: a field is absent when the folder already has that thing. */
export interface SetupNeeds {
  /** Only when the folder has no git: the branch `git init` will create. */
  branch?: { value: string };
  /** Only when the effective git config lacks them: which of the two are missing. */
  identity?: { name: boolean; email: boolean };
  /** Always: the bead id prefix, derived from the folder name and editable. */
  idPrefix: { value: string };
}

export const FALLBACK_INIT_BRANCH = 'main';

/**
 * The prefix `bd init` picks when none is given ("default: current directory name"): characters outside letters, digits,
 * `_` and `-` become `_`, trailing hyphens are dropped, and a name that does not start with a letter or `_` gets `bd_`
 * in front. Probed against bd 1.3.1 (`My_Cool.App` -> `My_Cool_App`, `9lives` -> `bd_9lives`, `ab-` -> `ab`).
 */
export function deriveIdPrefix(folderName: string): string {
  const cleaned = folderName.replace(/[^A-Za-z0-9_-]/g, '_').replace(/-+$/, '');
  return /^[A-Za-z_]/.test(cleaned) ? cleaned : `bd_${cleaned}`;
}

/** Why `prefix` is not one the user may choose, or undefined when it is fine. bd refuses names that are not valid database names. */
export function validateIdPrefix(prefix: string): string | undefined {
  return /^[A-Za-z_][A-Za-z0-9_-]*$/.test(prefix)
    ? undefined
    : 'The id prefix must start with a letter or underscore and use only letters, digits, underscores and hyphens.';
}

/** The needs for a folder: pure, so a test passes the facts directly. */
export function setupNeeds(repoRoot: string, facts: FolderFacts): SetupNeeds {
  const set = (v: string | undefined): v is string => v !== undefined && v.trim() !== '';
  const missingName = !set(facts.userName);
  const missingEmail = !set(facts.userEmail);
  return {
    ...(facts.hasGit ? {} : { branch: { value: set(facts.initDefaultBranch) ? facts.initDefaultBranch.trim() : FALLBACK_INIT_BRANCH } }),
    ...(missingName || missingEmail ? { identity: { name: missingName, email: missingEmail } } : {}),
    idPrefix: { value: deriveIdPrefix(path.basename(repoRoot)) },
  };
}
