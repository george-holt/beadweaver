'use strict';

/*
 * Per-repo kit config (bw-dtmc): <repo>/.claude/kit/config.json, found by walking up from a
 * directory (so a bead worktree, which carries its own checkout of the file, reads its own copy).
 *   idFormat            'bw' enforces the bw- bead-id policy (bd-create-guard.js, bd-id.js); absent = no id guard.
 *   dispatchHumanLabel  true makes a manual claim add dispatch-human (lib/dispatch-label.js); absent = off.
 *   decisions           {log, archive[], maxEntries} -- decision-record settings (bw-tvqe.2); see decisionsConfig.
 *   components          [{name, spec, paths[]}] -- design page per source area; see componentsConfig.
 *   submit             true makes /bead end a bead with bd-submit.js, handing it to the system (bw-rdcs.20); absent or
 *                       anything else keeps the bd-merge.js ending. Opt-in because a repo without Beadweaver has
 *                       nothing that verifies a submitted bead.
 * A missing, unreadable or non-object file is {} -- the kit enforces nothing it was not told to.
 */

const fs = require('fs');
const path = require('path');

function readKitConfig(startDir) {
  let dir = path.resolve(startDir || process.cwd());
  for (;;) {
    const file = path.join(dir, '.claude', 'kit', 'config.json');
    if (fs.existsSync(file)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    }
    const parent = path.dirname(dir);
    if (parent === dir) return {};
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

module.exports = { readKitConfig, decisionsConfig, componentsConfig, endingFor };
