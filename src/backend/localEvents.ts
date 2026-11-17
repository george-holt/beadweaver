/**
 * The local half of the cockpit event log (bw-kszn, docs/design/conventions.md "Event log").
 *
 * Every `bw-event` used to be a Dolt bead comment, one Dolt commit each: 22,455 of the store's 53,597
 * commits in 35 days, which grew `.dolt` to 1.6 GB and made the pre-push fsck time out. High-frequency
 * kinds now go to an append-only file per bead, `<beads dir>/bw-events/<id>.jsonl`, never committed or
 * synced; `BdBackend.addComment` routes them here and `BdBackend.comments` returns them after the bead's
 * own comments, so every reader of `comments(id)` is unchanged.
 *
 * The same rule and file layout are duplicated in kit/hooks/lib/local-events.js (the kit installs standalone).
 */

import * as fs from 'fs';
import * as path from 'path';
import type { BeadComment } from './types';

const PREFIX = 'bw-event ';

/** State targets that are durable outcomes another machine or a later session may need: they stay in the shared store. */
const SHARED_STATES: ReadonlySet<string> = new Set(['needs-merge', 'needs-input', 'failed', 'merged', 'parked']);

/** Kinds that stay shared Dolt comments: low-frequency outcomes (verify 1,149, conflict, terminal state). */
const SHARED_KINDS: ReadonlySet<string> = new Set(['verify', 'conflict', 'conflict-resolved']);

/**
 * Whether `text` is a `bw-event` that belongs in the local log. Anything that is not a well-formed event (a human's
 * comment, unparseable JSON) is never local, so it still reaches the store and is never silently dropped.
 */
export function isLocalEvent(text: string): boolean {
  if (!text.startsWith(PREFIX)) {
    return false;
  }
  let body: unknown;
  try {
    body = JSON.parse(text.slice(PREFIX.length));
  } catch {
    return false;
  }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) {
    return false;
  }
  const b = body as Record<string, unknown>;
  if (typeof b.kind !== 'string' || typeof b.at !== 'string') {
    return false;
  }
  if (b.kind === 'state') {
    return !SHARED_STATES.has(b.to as string);
  }
  return !SHARED_KINDS.has(b.kind);
}

/**
 * `isLocalEvent` as a Dolt/MySQL boolean expression over `column`, for the one-off history filter (bw-dqvz,
 * scripts/filter-bead-store.js), which must delete exactly the comments bw-mmfm migrated from every past commit. Built
 * from the same sets as `isLocalEvent`, and a test runs both over the same samples so they cannot drift.
 */
export function localEventSqlCondition(column = 'text'): string {
  const lit = (set: ReadonlySet<string>): string => [...set].map((s) => `'${s}'`).join(', ');
  const body = `SUBSTRING(${column}, ${PREFIX.length + 1})`;
  const field = (name: string): string => `JSON_EXTRACT(${body}, '$.${name}')`;
  const str = (name: string): string => `JSON_UNQUOTE(${field(name)})`;
  const isString = (name: string): string => `COALESCE(JSON_TYPE(${field(name)}) = 'STRING', 0)`;
  const stateIsShared = `(${isString('to')} AND ${str('to')} IN (${lit(SHARED_STATES)}))`;
  return [
    `${column} LIKE 'bw-event %'`,
    `JSON_VALID(${body})`,
    `COALESCE(JSON_TYPE(${body}) = 'OBJECT', 0)`,
    isString('kind'),
    isString('at'),
    `(CASE WHEN ${str('kind')} = 'state' THEN NOT ${stateIsShared} ELSE ${str('kind')} NOT IN (${lit(SHARED_KINDS)}) END)`,
  ]
    .map((c) => `(${c})`)
    .join(' AND ');
}

/** The beads directory for the repo at `root`, following a worktree's `redirect` file. */
export function beadsDirOf(root: string): string {
  const dir = path.join(root, '.beads');
  try {
    const target = fs.readFileSync(path.join(dir, 'redirect'), 'utf8').trim();
    if (target !== '') {
      return path.resolve(dir, target);
    }
  } catch {
    // No redirect: this is the beads directory.
  }
  return dir;
}

function fileOf(root: string, id: string): string {
  return path.join(beadsDirOf(root), 'bw-events', `${id}.jsonl`);
}

/** Appends one event's text as a line. Throws on a filesystem error so the caller can log it like a failed comment write. */
export function appendLocalEvent(root: string, id: string, text: string): void {
  const file = fileOf(root, id);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${text}\n`, 'utf8');
}

/** Bead `id`'s local events as comments, oldest first; none (never an error) when there is no file. */
export function readLocalEvents(root: string, id: string): BeadComment[] {
  let raw: string;
  try {
    raw = fs.readFileSync(fileOf(root, id), 'utf8');
  } catch {
    return [];
  }
  return raw
    .split('\n')
    .filter((line) => line.startsWith(PREFIX))
    .map((text) => {
      let createdAt: string | undefined;
      try {
        const at = (JSON.parse(text.slice(PREFIX.length)) as { at?: unknown }).at;
        createdAt = typeof at === 'string' ? at : undefined;
      } catch {
        createdAt = undefined;
      }
      return { text, ...(createdAt ? { createdAt } : {}) };
    });
}
