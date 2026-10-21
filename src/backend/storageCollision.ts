import * as fs from 'fs';
import * as path from 'path';

/** What a workspace folder's `.beads` says about where its database lives; no bd spawn needed. */
export interface StorageIdentity {
  folder: string;
  database: string;
  projectId: string;
  /** Identity of the Dolt server the database lives on: `shared`, `host:port`, or undefined when it cannot be shared (embedded, per-repo). */
  server?: string;
}

export interface Collision {
  server: string;
  database: string;
  folders: string[];
  message: string;
}

export const SHARED_FLAT = /^[ \t]*dolt\.shared-server:[ \t]*true\b/m;
export const SHARED_NESTED = /^dolt:[ \t]*\r?\n(?:[ \t]+.*\r?\n)*?[ \t]+shared-server:[ \t]*true\b/m;

/** Reads `<folder>/.beads/metadata.json` + `config.yaml`; undefined when the folder has no usable Beads project. */
export function readStorageProfile(folder: string): StorageIdentity | undefined {
  let meta: Record<string, unknown>;
  try {
    meta = JSON.parse(fs.readFileSync(path.join(folder, '.beads', 'metadata.json'), 'utf8'));
  } catch {
    return undefined;
  }
  if (meta === null || typeof meta !== 'object' || typeof meta.dolt_database !== 'string' || typeof meta.project_id !== 'string') {
    return undefined;
  }
  let config = '';
  try {
    config = fs.readFileSync(path.join(folder, '.beads', 'config.yaml'), 'utf8');
  } catch {
    // no config.yaml: not shared-server
  }
  let server: string | undefined;
  if (meta.dolt_mode === 'embedded') {
    server = undefined;
  } else if (SHARED_FLAT.test(config) || SHARED_NESTED.test(config)) {
    server = 'shared';
  } else if (typeof meta.dolt_server_host === 'string' && meta.dolt_server_port !== undefined) {
    server = `${meta.dolt_server_host}:${meta.dolt_server_port}`;
  }
  return { folder, database: meta.dolt_database, projectId: meta.project_id, server };
}

/**
 * Folders that resolve to the same (server, database) under different project ids. Only one of them can connect:
 * on bd 1.2.2 a second init re-stamped the database and locked the first out; on bd 1.3.1 the database keeps the
 * first project's id and the second is refused (docs/spikes/dolt-storage-modes.md Q3, re-measured by bw-qntb).
 */
export function findCollisions(profiles: readonly StorageIdentity[]): Collision[] {
  const groups = new Map<string, StorageIdentity[]>();
  for (const p of profiles) {
    if (p.server === undefined) {
      continue;
    }
    const key = `${p.server}\u0000${p.database}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const found: Collision[] = [];
  for (const group of groups.values()) {
    if (new Set(group.map((p) => p.projectId)).size < 2) {
      continue;
    }
    const folders = group.map((p) => p.folder);
    const { database } = group[0];
    const server = group[0].server as string; // grouped by server, so never undefined
    found.push({
      server,
      database,
      folders,
      message:
        `These folders use the same database "${database}" on the ${server === 'shared' ? 'shared Dolt server' : `Dolt server ${server}`} ` +
        `but are different projects: ${folders.join(', ')}. Only one of them can connect; the others are refused ` +
        `(PROJECT IDENTITY MISMATCH). Give one its own database with bd init --database <name>.`,
    });
  }
  return found;
}
