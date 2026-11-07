'use strict';

/*
 * Per-repo kit config (bw-dtmc): <repo>/.claude/kit/config.json, found by walking up from a
 * directory (so a bead worktree, which carries its own checkout of the file, reads its own copy).
 *   idFormat            'bw' enforces the bw- bead-id policy (bd-create-guard.js, bd-id.js); absent = no id guard.
 *   dispatchHumanLabel  true makes a manual claim join the one lifecycle: dispatch-running with dispatch_session = the
 *                       claiming session (lib/dispatch-label.js, bw-eptd.6; the key keeps its bw-zywh.4 name); absent = off.
 *   decisions           {log, archive[], maxEntries} -- decision-record settings (bw-tvqe.2); see decisionsConfig.
 *   components          [{name, spec, paths[]}] -- design page per source area; see componentsConfig.
 *   submit             true makes /bead end a bead with bd-submit.js, handing it to the system (bw-rdcs.20); absent or
 *                       anything else keeps the plain Merge ending (the human merges). Opt-in because a repo without Beadweaver has
 *                       nothing that verifies a submitted bead.
 *   storeGuard.additionalProtectedRoots  [path, ...] -- directories bd-store-guard.js treats as the live
 *                       store too, alongside this repo (main checkout + worktrees) and ~/.claude/~/.beads
 *                       (bw-wxbb). For a site-specific target like a manual test workspace (e.g. bw-demo),
 *                       which has no fixed path the kit could assume; absent = [] (declared, never guessed).
 *   forbiddenActions    [rule, ...] from FORBIDDEN_ACTIONS -- what forbidden-actions-guard.js denies outright
 *                       (bw-vuuw): the repo's CLAUDE.md "Forbidden regardless of profile" list, plus rebase-on-bead
 *                       (bw-mjzh.6: a bead branch is append-only, no rebase); absent = [].
 *   requireAcceptance   true | false | [issue type, ...] -- which beads must carry acceptance_criteria at create and
 *                       claim (bw-ruga, see acceptanceRequirement); absent = every type under idFormat 'bw', else none.
 * A missing, unreadable or non-object file is {} -- the kit enforces nothing it was not told to.
 */

const fs = require('fs');
const path = require('path');
const { materializedKitDir } = require('./kit-location');

function readKitConfig(startDir) {
  // bw-axzc.1: a materialized kit is main's committed copy, config included; no working tree is consulted.
  const own = materializedKitDir();
  let dir = path.resolve(startDir || process.cwd());
  for (;;) {
    const file = own ? path.join(own, 'config.json') : path.join(dir, '.claude', 'kit', 'config.json');
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    }
    const parent = path.dirname(dir);
    if (own || parent === dir) return {};
    dir = parent;
  }
}

const DEFAULT_DECISIONS = { log: 'docs/decisions.md', archive: [], maxEntries: 40 };

const isStringList = (v) => Array.isArray(v) && v.every((x) => typeof x === 'string' && x);

/** decisions.log (default docs/decisions.md), decisions.archive (globs, default []), decisions.maxEntries (default 40). Throws naming the bad key. */
function decisionsConfig(config) {
  const d = (config || {}).decisions;
  if (d === undefined) return { ...DEFAULT_DECISIONS, archive: [] };
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('kit config: decisions must be an object');
  const log = d.log === undefined ? DEFAULT_DECISIONS.log : d.log;
  const archive = d.archive === undefined ? [] : d.archive;
  const maxEntries = d.maxEntries === undefined ? DEFAULT_DECISIONS.maxEntries : d.maxEntries;
  if (typeof log !== 'string' || !log) throw new Error('kit config: decisions.log must be a non-empty string');
  if (!isStringList(archive)) throw new Error('kit config: decisions.archive must be a list of glob strings');
  if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new Error('kit config: decisions.maxEntries must be a positive integer');
  return { log, archive, maxEntries };
}

/** components: [{name, spec, paths[]}] (default []). Throws naming the offending key, e.g. components[1].spec. */
function componentsConfig(config) {
  const c = (config || {}).components;
  if (c === undefined) return [];
  if (!Array.isArray(c)) throw new Error('kit config: components must be a list');
  return c.map((e, i) => {
    const at = `components[${i}]`;
    if (!e || typeof e !== 'object' || Array.isArray(e)) throw new Error(`kit config: ${at} must be an object`);
    if (typeof e.name !== 'string' || !e.name) throw new Error(`kit config: ${at}.name must be a non-empty string`);
    if (typeof e.spec !== 'string' || !e.spec) throw new Error(`kit config: ${at}.spec must be a non-empty string`);
    if (!isStringList(e.paths)) throw new Error(`kit config: ${at}.paths must be a list of glob strings`);
    return { name: e.name, spec: e.spec, paths: e.paths };
  });
}

/** The ending /bead shows in "Before closing": 'submit' only for `submit: true`, else 'merge' (bw-rdcs.20). */
function endingFor(cwd) {
  return readKitConfig(cwd).submit === true ? 'submit' : 'merge';
}

/** storeGuard.additionalProtectedRoots (default []). Throws naming the bad key. */
function storeGuardConfig(config) {
  const sg = (config || {}).storeGuard;
  if (sg === undefined) return { additionalProtectedRoots: [] };
  if (!sg || typeof sg !== 'object' || Array.isArray(sg)) throw new Error('kit config: storeGuard must be an object');
  const roots = sg.additionalProtectedRoots === undefined ? [] : sg.additionalProtectedRoots;
  if (!isStringList(roots)) throw new Error('kit config: storeGuard.additionalProtectedRoots must be a list of path strings');
  return { additionalProtectedRoots: roots };
}

/*
 * requireAcceptance (bw-ruga): which bead types must carry acceptance_criteria, at `bd create`
 * (bd-create-guard.js) and at claim (bd-claim.js). `true` = every type, `false`/[] = none, a list
 * of issue types = those only (e.g. ["task","feature","bug"] exempts epics and decisions).
 * Absent: `idFormat: 'bw'` repos keep the bw-jqjb behaviour (every type), others enforce nothing.
 * Returns a predicate over an issue type (null/undefined = bd's default, 'task'). Throws naming the bad key.
 */
function acceptanceRequirement(config) {
  const c = config || {};
  const v = c.requireAcceptance;
  if (v === undefined) return () => c.idFormat === 'bw';
  if (typeof v === 'boolean') return () => v;
  if (!isStringList(v) && !(Array.isArray(v) && v.length === 0)) {
    throw new Error('kit config: requireAcceptance must be true, false or a list of issue types');
  }
  const types = new Set(v.map((t) => t.toLowerCase()));
  return (type) => types.has((type || 'task').toLowerCase());
}

const FORBIDDEN_ACTIONS = ['force-push', 'rewrite-pushed', 'visibility', 'publish', 'rebase-on-bead'];

/** bw-kmsq's rule, removed by bw-mjzh.6: a config that still names it opts into its replacement, so an already-installed
 * config.json keeps working until the installer renames it. */
const LEGACY_RULES = { 'merge-into-bead': 'rebase-on-bead' };

/** forbiddenActions (default []): the rules forbidden-actions-guard.js enforces. Throws naming the bad key. */
function forbiddenActionsConfig(config) {
  const f = (config || {}).forbiddenActions;
  if (f === undefined) return [];
  if (!isStringList(f)) throw new Error('kit config: forbiddenActions must be a list of rule names');
  const rules = f.map((r) => LEGACY_RULES[r] || r);
  const unknown = rules.filter((r) => !FORBIDDEN_ACTIONS.includes(r));
  if (unknown.length) throw new Error(`kit config: forbiddenActions has unknown rule ${unknown.join(', ')} (known: ${FORBIDDEN_ACTIONS.join(', ')})`);
  return rules;
}

module.exports = { readKitConfig, decisionsConfig, componentsConfig, endingFor, storeGuardConfig, forbiddenActionsConfig, acceptanceRequirement, FORBIDDEN_ACTIONS };
