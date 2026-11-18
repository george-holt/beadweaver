'use strict';

/*
 * The pure half of the store conversion (bw-akng, epic bw-kxaq): everything that decides, nothing that touches bd or the
 * disk. scripts/store/convert.js wires it to bd and the filesystem. Kept pure so node --test can pin each rule.
 *
 * The conversion moves the store to its new shape in one pass: export the beads, write a journal record for every value
 * the placement table moved off the bead, drop those keys from the export, and re-import into a fresh store.
 */

/** Labels a dispatcher stamps while a session is alive (src/dispatch/labels). A bead carrying one has a session running. */
const SESSION_LABELS = ['dispatch-running', 'dispatch-waiting', 'dispatch-verifying'];

/** Statuses that count as "open" for the unclean-worktree check. */
const OPEN_STATUSES = ['open', 'in_progress', 'blocked', 'hooked', 'deferred'];

/** The metadata keys whose home is `journal` in `placement` (the METADATA_PLACEMENT table). */
function journalKeysOf(placement) {
  return Object.keys(placement).filter((key) => placement[key].home === 'journal');
}

/** A metadata value as the journal stores it: a string. Non-strings (a number, an object) are stored as their JSON text. */
function journalValue(value) {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** `metadata` split into what stays on the bead and the entries that move to the journal. */
function splitMetadata(metadata, journalKeys) {
  const keep = {};
  const moved = [];
  for (const [key, value] of Object.entries(metadata || {})) {
    if (journalKeys.includes(key)) moved.push({ key, value: journalValue(value) });
    else keep[key] = value;
  }
  return { keep, moved };
}

/**
 * The conversion plan for the exported `issues`: the journal records to write (one per moved value, stamped with the
 * bead's own `updated_at`, the nearest honest time for a value that has no timestamp of its own) and the issues with the
 * moved keys dropped. A bead whose metadata ends up empty has the field removed, as bd exports it.
 */
function planConversion(issues, journalKeys) {
  const records = [];
  const stripped = issues.map((issue) => {
    if (!issue || !issue.metadata) return issue;
    const { keep, moved } = splitMetadata(issue.metadata, journalKeys);
    for (const m of moved) records.push({ id: issue.id, key: m.key, value: m.value, at: issue.updated_at });
    if (moved.length === 0) return issue;
    const { metadata: _drop, ...rest } = issue;
    return Object.keys(keep).length > 0 ? { ...rest, metadata: keep } : rest;
  });
  return { records, stripped };
}

function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
}

function sortedBy(list, project) {
  return (list || []).map(project).sort();
}

const COMPOUND = new Set(['metadata', 'labels', 'dependencies', 'comments', 'id']);

/**
 * Every difference between the old export and the new one, apart from the metadata keys the placement table moved:
 * `[{id, field, detail}]`. Compared: each scalar field (so every date), labels, dependencies (target and type),
 * comments (author, date, text) and the metadata that stayed. A bead present on one side only is a difference too.
 */
function compareExports(oldIssues, newIssues, journalKeys) {
  const diffs = [];
  const byId = (list) => new Map(list.map((i) => [i.id, i]));
  const oldById = byId(oldIssues);
  const newById = byId(newIssues);
  for (const id of oldById.keys()) if (!newById.has(id)) diffs.push({ id, field: 'bead', detail: 'missing from the new store' });
  for (const id of newById.keys()) if (!oldById.has(id)) diffs.push({ id, field: 'bead', detail: 'not in the old store' });
  for (const [id, o] of oldById) {
    const n = newById.get(id);
    if (!n) continue;
    for (const field of new Set([...Object.keys(o), ...Object.keys(n)])) {
      if (COMPOUND.has(field)) continue;
      if (stable(o[field]) !== stable(n[field])) diffs.push({ id, field, detail: `${stable(o[field])} -> ${stable(n[field])}` });
    }
    const lab = (i) => sortedBy(i.labels, String).join(',');
    if (lab(o) !== lab(n)) diffs.push({ id, field: 'labels', detail: `${lab(o)} -> ${lab(n)}` });
    const dep = (i) => sortedBy(i.dependencies, (d) => `${d.depends_on_id}|${d.type}`).join(',');
    if (dep(o) !== dep(n)) diffs.push({ id, field: 'dependencies', detail: `${dep(o)} -> ${dep(n)}` });
    const com = (i) => sortedBy(i.comments, (c) => stable({ a: c.author, t: c.created_at, x: c.text }));
    if (stable(com(o)) !== stable(com(n))) diffs.push({ id, field: 'comments', detail: `${com(o).length} -> ${com(n).length} comments, or one differs` });
    const metaOf = (i) => splitMetadata(i.metadata, journalKeys).keep;
    if (stable(metaOf(o)) !== stable(metaOf(n))) diffs.push({ id, field: 'metadata', detail: 'a key that was not moved differs' });
  }
  return diffs;
}

/**
 * Why the conversion must not run now, as a list of reasons (empty = quiet). A session is running when a bead carries a
 * dispatcher session label; a worktree is unclean when `worktreeStatus(path)` returns text for an open bead's
 * `git_worktree_path`. `worktreeStatus` is injected so the rule is testable without git.
 */
function quiescenceBlockers(issues, worktreeStatus) {
  const reasons = [];
  for (const issue of issues) {
    const running = (issue.labels || []).filter((l) => SESSION_LABELS.includes(l));
    if (running.length > 0) reasons.push(`${issue.id}: a session is running (${running.join(', ')})`);
    const wt = issue.metadata && issue.metadata.git_worktree_path;
    if (wt && OPEN_STATUSES.includes(issue.status)) {
      const dirty = worktreeStatus(wt);
      if (dirty) reasons.push(`${issue.id}: worktree ${wt} is unclean`);
    }
  }
  return reasons;
}

function parseJsonl(text) {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line));
}

function toJsonl(rows) {
  return rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
}

module.exports = {
  SESSION_LABELS,
  journalKeysOf,
  splitMetadata,
  planConversion,
  compareExports,
  quiescenceBlockers,
  parseJsonl,
  toJsonl,
};
