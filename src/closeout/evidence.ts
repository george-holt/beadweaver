/**
 * The close-out evidence bundle (bw-msxj.1, the bw-msxj epic's tracer): for one epic, everything the scripts can
 * gather deterministically, per acceptance criterion -- the child beads serving it with their close reasons,
 * merged commits, demo media, verification evidence and deferred follow-ups -- plus the epic's open follow-ups and
 * the '(not built)' markers on the spec pages it names. `CloseoutBundle` is the JSON every later close-out bead
 * (the panel, the reasoners, the report) consumes; `validateBundle` is its runtime check. No agents, no `vscode`
 * import, no process spawning: the bead store is read through a `BeadSource` (scripts/closeout/gather.js supplies a
 * `bd`-backed one).
 *
 * Mapping a child to an epic criterion: bd records no such link, so a child serves AC N when its title or
 * description names it (`AC3`, `AC 3`, `AC#3`, as plan-epic children and their titles do). A child naming no
 * criterion is listed under `unmapped`, for the agents and the human to place. An epic with no recorded criteria
 * gets one explicit `unspecified` entry holding every child, never an empty list that would read as nothing to check.
 */

import * as fs from 'fs';
import * as path from 'path';
import { approvedReviewCriteria, META_MERGED_COMMIT, META_REVIEW_APPROVAL } from '../dispatch/conventions';
import { demoMediaOf, demoRelDir, isDemoMedia, sharedDemoMediaOf } from '../dispatch/demoMedia';
import { MainFiles } from '../dispatch/mainFiles';
import { criteriaOf } from '../dispatch/verify';

export const CLOSEOUT_BUNDLE_VERSION = 1;

/** One bead as `bd show --json` / `bd list --json` print it (only the fields read here). */
export interface RawBead {
  id: string;
  title: string;
  status: string;
  issue_type?: string;
  description?: string;
  acceptance_criteria?: string;
  close_reason?: string;
  closed_at?: string;
  parent?: string;
  metadata?: Record<string, unknown>;
}

/** Where the bundle reads beads from. */
export interface BeadSource {
  show(id: string): RawBead | undefined;
  children(id: string): RawBead[];
}

/** A follow-up bead: deferred at Merge (`review_approval.deferred`) or created as "Deferred from <bead> ...". */
export interface FollowUpRef {
  id: string;
  /** The bead the work was deferred from. */
  fromBead: string;
  /** The criterion number on `fromBead` that was deferred, when recorded. */
  criterion?: number;
  title?: string;
  /** Absent when the follow-up bead could not be read. */
  status?: string;
}

export interface AcEvidence {
  criterion: number;
  met: boolean;
  evidence: string;
}

export interface ChildEvidence {
  id: string;
  title: string;
  status: string;
  issueType?: string;
  closeReason?: string;
  closedAt?: string;
  /** `merged_commit`, else the commit a "Merged to main in <sha>" close reason names. */
  mergedCommit?: string;
  /** Repo-relative paths of the child's demo media (.beads/bw-media/<id>/, or docs/demos/<id>/ for a demo committed before bw-vbsy.1). */
  demoMedia: string[];
  /** Sentences of the close reason that cite a command, an exit code or a test count. */
  verification: string[];
  /** The child's handoff `ac_evidence`, if recorded. */
  acEvidence: AcEvidence[];
  deferredFollowUps: FollowUpRef[];
}

export interface CriterionEntry {
  /** 1-based criterion number; null for the `unspecified` entry. */
  n: number | null;
  status: 'specified' | 'unspecified';
  text: string;
  children: ChildEvidence[];
  /** Every deferred follow-up of `children`, flattened. */
  deferredFollowUps: FollowUpRef[];
}

export interface NotBuiltMarker {
  /** Repo-relative, forward-slashed. */
  page: string;
  /** 1-based. */
  line: number;
  text: string;
}

export interface CloseoutBundle {
  version: typeof CLOSEOUT_BUNDLE_VERSION;
  generatedAt: string;
  epic: { id: string; title: string; status: string };
  criteria: CriterionEntry[];
  /** Children whose title and description name no criterion of the epic (empty when the criteria are unspecified). */
  unmapped: ChildEvidence[];
  /** Follow-ups not yet closed. */
  openFollowUps: FollowUpRef[];
  /** '(not built)' lines on the docs/design/ pages the epic or its children name. */
  notBuilt: NotBuiltMarker[];
}

export interface GatherOptions {
  /** The checkout docs/demos and docs/design are read from when neither `mainFiles` nor a worktree has the file. */
  repoRoot: string;
  /** The main ref's files (bw-axzc.2): merged children's demos and the spec pages are read from here, not the checkout's branch. */
  mainFiles?: MainFiles;
  /** The spec pages' text on main, read ahead (async) by {@link gatherEvidenceFromMain}: `gatherEvidence` itself starts no process. */
  mainPages?: ReadonlyMap<string, string>;
  now?: () => Date;
}

/** A `BeadSource` over an in-memory list (a `bd list --all --json` dump, or a test fixture). */
export function sourceFromBeads(beads: readonly RawBead[]): BeadSource {
  const byId = new Map(beads.map((b) => [b.id, b]));
  return {
    show: (id) => byId.get(id),
    children: (id) => beads.filter((b) => b.parent === id),
  };
}

const byId = (a: { id: string }, b: { id: string }): number => a.id.localeCompare(b.id, 'en', { numeric: true });

function parseJson(raw: unknown): unknown {
  if (typeof raw !== 'string') {
    return raw;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

/** The epic criterion numbers a child's title or description names. */
function criteriaNamed(child: RawBead): number[] {
  const text = `${child.title}\n${child.description ?? ''}`;
  return [...new Set([...text.matchAll(/\bAC\s?#?(\d+)\b/gi)].map((m) => Number(m[1])))];
}

const VERIFICATION = /\b(?:npm|npx|node|tsc|exit(?: code)? \d+|passing|failing|\d+ tests?)\b/i;

function verificationOf(closeReason: string | undefined): string[] {
  return (closeReason ?? '')
    .split(/(?<=\.)\s+|\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && VERIFICATION.test(s));
}

function acEvidenceOf(raw: unknown): AcEvidence[] {
  const list = parseJson(raw);
  if (!Array.isArray(list)) {
    return [];
  }
  return list
    .filter((e): e is AcEvidence => !!e && typeof e.criterion === 'number' && typeof e.evidence === 'string')
    .map((e) => ({ criterion: e.criterion, met: e.met === true, evidence: e.evidence }));
}

function followUpRef(source: BeadSource, id: string, fromBead: string, criterion?: number): FollowUpRef {
  const bead = source.show(id);
  return {
    id,
    fromBead,
    ...(criterion !== undefined ? { criterion } : {}),
    ...(bead ? { title: bead.title, status: bead.status } : {}),
  };
}

function deferredOf(source: BeadSource, child: RawBead): FollowUpRef[] {
  const approval = parseJson(child.metadata?.[META_REVIEW_APPROVAL]) as { deferred?: unknown } | undefined;
  // Read only when the value is a well-formed approval at all (approvedReviewCriteria is the shared parser).
  if (!approval || approvedReviewCriteria(approval).length === 0 || !approval.deferred || typeof approval.deferred !== 'object') {
    return [];
  }
  return Object.entries(approval.deferred as Record<string, unknown>)
    .filter((e): e is [string, string] => typeof e[1] === 'string')
    .map(([n, id]) => followUpRef(source, id, child.id, Number(n)))
    .sort(byId);
}

/**
 * A child's demo media, relative to its docs/demos/<id>/ (bw-axzc.2): a merged child's is on the main ref, whatever
 * branch the main checkout has out; an unmerged child's is in its own worktree. Without either, `repoRoot`.
 */
function demoMediaFor(child: RawBead, merged: boolean, repoRoot: string, mainFiles: MainFiles | undefined): string[] {
  // bw-vbsy.1: a demo is in the main checkout's shared .beads/bw-media/<id>/, merged or not; those paths come back repo-relative.
  const shared = sharedDemoMediaOf(repoRoot, child.id);
  if (shared.length > 0) {
    return shared.map((f) => `${demoRelDir(child.id)}/${f}`);
  }
  const legacyDir = `docs/demos/${child.id}`;
  let legacy: string[];
  if (merged && mainFiles) {
    legacy = mainFiles.files(legacyDir).filter(isDemoMedia);
  } else {
    const worktree = child.metadata?.git_worktree_path;
    legacy = demoMediaOf(!merged && typeof worktree === 'string' && worktree.trim() !== '' ? worktree : repoRoot, child.id);
  }
  return legacy.map((f) => `${legacyDir}/${f}`);
}

function childEvidence(source: BeadSource, child: RawBead, repoRoot: string, mainFiles: MainFiles | undefined): ChildEvidence {
  const recorded = child.metadata?.[META_MERGED_COMMIT];
  const mergedCommit =
    typeof recorded === 'string' && recorded !== '' ? recorded : /Merged to main in ([0-9a-f]{7,40})\b/i.exec(child.close_reason ?? '')?.[1];
  return {
    id: child.id,
    title: child.title,
    status: child.status,
    ...(child.issue_type ? { issueType: child.issue_type } : {}),
    ...(child.close_reason ? { closeReason: child.close_reason } : {}),
    ...(child.closed_at ? { closedAt: child.closed_at } : {}),
    ...(mergedCommit ? { mergedCommit } : {}),
    demoMedia: demoMediaFor(child, mergedCommit !== undefined, repoRoot, mainFiles),
    verification: verificationOf(child.close_reason),
    acEvidence: acEvidenceOf(child.metadata?.ac_evidence),
    deferredFollowUps: deferredOf(source, child),
  };
}

/** '(not built)' lines on each docs/design/ page (not the source/ material) named in `texts`. */
function designPagesNamedIn(texts: readonly string[]): string[] {
  const pages = new Set<string>();
  for (const t of texts) {
    for (const m of t.matchAll(/docs\/design\/([\w./-]+?\.md)\b/g)) {
      if (!m[1].startsWith('source/')) {
        pages.add(`docs/design/${m[1]}`);
      }
    }
  }
  return [...pages].sort();
}

function notBuiltMarkers(repoRoot: string, mainPages: ReadonlyMap<string, string> | undefined, texts: readonly string[]): NotBuiltMarker[] {
  const markers: NotBuiltMarker[] = [];
  for (const page of designPagesNamedIn(texts)) {
    // The main ref first (bw-axzc.2): merged work's spec pages are there, not necessarily in the checkout's branch.
    let text = mainPages?.get(page);
    if (text === undefined) {
      try {
        text = fs.readFileSync(path.join(repoRoot, page), 'utf8');
      } catch {
        continue; // a page the text names but neither main nor the checkout has: nothing to report from it
      }
    }
    text.split(/\r?\n/).forEach((line, i) => {
      if (line.includes('(not built)')) {
        markers.push({ page, line: i + 1, text: line.trim() });
      }
    });
  }
  return markers;
}

/** Gathers `epicId`'s bundle. Throws when the epic is not in `source`. */
export function gatherEvidence(epicId: string, source: BeadSource, options: GatherOptions): CloseoutBundle {
  const epic = source.show(epicId);
  if (!epic) {
    throw new Error(`${epicId}: no such bead`);
  }
  const children = source.children(epicId).slice().sort(byId);
  const evidence = new Map(children.map((c) => [c.id, childEvidence(source, c, options.repoRoot, options.mainFiles)]));
  const all = children.map((c) => evidence.get(c.id) as ChildEvidence);
  const flatDeferred = (list: ChildEvidence[]): FollowUpRef[] => list.flatMap((c) => c.deferredFollowUps);

  const texts = criteriaOf(epic.acceptance_criteria);
  let criteria: CriterionEntry[];
  let unmapped: ChildEvidence[];
  if (texts.length === 0) {
    criteria = [{ n: null, status: 'unspecified', text: '', children: all, deferredFollowUps: flatDeferred(all) }];
    unmapped = [];
  } else {
    const named = new Map(children.map((c) => [c.id, criteriaNamed(c).filter((n) => n >= 1 && n <= texts.length)]));
    criteria = texts.map((text, i) => {
      const served = all.filter((c) => named.get(c.id)?.includes(i + 1));
      return { n: i + 1, status: 'specified', text, children: served, deferredFollowUps: flatDeferred(served) };
    });
    unmapped = all.filter((c) => (named.get(c.id) ?? []).length === 0);
  }

  const followUps = new Map<string, FollowUpRef>();
  for (const f of flatDeferred(all)) {
    followUps.set(f.id, f);
  }
  for (const c of children) {
    const from = /Deferred from (\S+?)[\s:]/.exec(c.description ?? '')?.[1];
    if (from && !followUps.has(c.id)) {
      followUps.set(c.id, followUpRef(source, c.id, from));
    }
  }
  const openFollowUps = [...followUps.values()].filter((f) => f.status !== 'closed').sort(byId);

  return {
    version: CLOSEOUT_BUNDLE_VERSION,
    generatedAt: (options.now ?? (() => new Date()))().toISOString(),
    epic: { id: epic.id, title: epic.title, status: epic.status },
    criteria,
    unmapped,
    openFollowUps,
    notBuilt: notBuiltMarkers(options.repoRoot, options.mainPages, bundleTexts(epic, children)),
  };
}

const bundleTexts = (epic: RawBead, children: RawBead[]): string[] => [epic, ...children].map((b) => `${b.title}\n${b.description ?? ''}\n${b.acceptance_criteria ?? ''}`);

/**
 * {@link gatherEvidence} for a run that has the main ref (bw-qmry): reads main's tree listing and the spec pages the beads name
 * off the host thread, then gathers from them. Without `mainFiles` it is `gatherEvidence`.
 */
export async function gatherEvidenceFromMain(epicId: string, source: BeadSource, options: GatherOptions): Promise<CloseoutBundle> {
  const main = options.mainFiles;
  if (!main) {
    return gatherEvidence(epicId, source, options);
  }
  await main.ready();
  const epic = source.show(epicId);
  const named = epic ? designPagesNamedIn(bundleTexts(epic, source.children(epicId))) : [];
  const read = await Promise.all(named.map(async (page) => [page, await main.read(page)] as const));
  const mainPages = new Map(read.filter((r): r is readonly [string, string] => r[1] !== undefined));
  return gatherEvidence(epicId, source, { ...options, mainPages });
}

// ---- runtime schema check --------------------------------------------------------------------------------------

type Errors = string[];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function str(errors: Errors, o: Record<string, unknown>, key: string, at: string, optional = false): void {
  if (o[key] === undefined && optional) {
    return;
  }
  if (typeof o[key] !== 'string') {
    errors.push(`${at}.${key}: expected a string`);
  }
}

function arr(errors: Errors, o: Record<string, unknown>, key: string, at: string, each: (v: unknown, at: string) => void): void {
  const v = o[key];
  if (!Array.isArray(v)) {
    errors.push(`${at}.${key}: expected an array`);
    return;
  }
  v.forEach((item, i) => each(item, `${at}.${key}[${i}]`));
}

function checkFollowUp(errors: Errors, v: unknown, at: string): void {
  if (!isObj(v)) {
    errors.push(`${at}: expected an object`);
    return;
  }
  str(errors, v, 'id', at);
  str(errors, v, 'fromBead', at);
  str(errors, v, 'title', at, true);
  str(errors, v, 'status', at, true);
  if (v.criterion !== undefined && !Number.isInteger(v.criterion)) {
    errors.push(`${at}.criterion: expected an integer`);
  }
}

function checkChild(errors: Errors, v: unknown, at: string): void {
  if (!isObj(v)) {
    errors.push(`${at}: expected an object`);
    return;
  }
  for (const k of ['id', 'title', 'status']) {
    str(errors, v, k, at);
  }
  for (const k of ['issueType', 'closeReason', 'closedAt', 'mergedCommit']) {
    str(errors, v, k, at, true);
  }
  const isString = (s: unknown, a: string): void => void (typeof s !== 'string' && errors.push(`${a}: expected a string`));
  arr(errors, v, 'demoMedia', at, isString);
  arr(errors, v, 'verification', at, isString);
  arr(errors, v, 'acEvidence', at, (e, a) => {
    if (!isObj(e) || typeof e.criterion !== 'number' || typeof e.met !== 'boolean' || typeof e.evidence !== 'string') {
      errors.push(`${a}: expected {criterion, met, evidence}`);
    }
  });
  arr(errors, v, 'deferredFollowUps', at, (f, a) => checkFollowUp(errors, f, a));
}

/** Every way `value` departs from `CloseoutBundle`, as `path: problem` lines; [] when it conforms. */
export function validateBundle(value: unknown): string[] {
  const errors: Errors = [];
  if (!isObj(value)) {
    return ['bundle: expected an object'];
  }
  if (value.version !== CLOSEOUT_BUNDLE_VERSION) {
    errors.push(`bundle.version: expected ${CLOSEOUT_BUNDLE_VERSION}`);
  }
  str(errors, value, 'generatedAt', 'bundle');
  if (!isObj(value.epic)) {
    errors.push('bundle.epic: expected an object');
  } else {
    for (const k of ['id', 'title', 'status']) {
      str(errors, value.epic, k, 'bundle.epic');
    }
  }
  arr(errors, value, 'criteria', 'bundle', (c, at) => {
    if (!isObj(c)) {
      errors.push(`${at}: expected an object`);
      return;
    }
    if (c.status !== 'specified' && c.status !== 'unspecified') {
      errors.push(`${at}.status: expected 'specified' or 'unspecified'`);
    } else if (c.status === 'specified' ? !Number.isInteger(c.n) : c.n !== null) {
      errors.push(`${at}.n: expected ${c.status === 'specified' ? 'an integer' : 'null'}`);
    }
    str(errors, c, 'text', at);
    arr(errors, c, 'children', at, (ch, a) => checkChild(errors, ch, a));
    arr(errors, c, 'deferredFollowUps', at, (f, a) => checkFollowUp(errors, f, a));
  });
  if (Array.isArray(value.criteria) && value.criteria.length === 0) {
    errors.push('bundle.criteria: empty (an epic with no criteria has one unspecified entry)');
  }
  arr(errors, value, 'unmapped', 'bundle', (ch, a) => checkChild(errors, ch, a));
  arr(errors, value, 'openFollowUps', 'bundle', (f, a) => checkFollowUp(errors, f, a));
  arr(errors, value, 'notBuilt', 'bundle', (m, a) => {
    if (!isObj(m) || typeof m.page !== 'string' || !Number.isInteger(m.line) || typeof m.text !== 'string') {
      errors.push(`${a}: expected {page, line, text}`);
    }
  });
  return errors;
}
