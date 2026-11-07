'use strict';

/*
 * bw-juap: what a human's "confirm manual criteria <args>" covers. <args> is one or more words, each either
 *
 *   - a bead id ("bw-aaaa", "bw-kdnq.1") or the word "create" (the next `bd create`), or
 *   - a selector "key:value" over `bd list` (label, status, type; several combine with AND).
 *
 * A selector is resolved to concrete ids WHEN IT IS TYPED, never when used, so a bead labelled afterwards is not covered. A bare
 * wildcard ("all", "*"), an empty selector, an unknown key or a selector that matches nothing confirms nothing: the guard exists so an
 * agent cannot hand the human manual work unasked, and "everything" is not a list the human read.
 */

const { spawnSync } = require('child_process');

const ID = /^[a-z][a-z0-9]*-[a-z0-9]+(?:\.\d+)*$/i;
/** selector key -> the `bd list` flag it becomes. */
const SELECTOR_FLAGS = { label: '--label', status: '--status', type: '--type' };

/**
 * Parse the words after "manual criteria". Returns { ids, selector, error }: `ids` are literal ids/"create" (lower-case), `selector`
 * is {label, status, type} (each optional, at least one) or null, `error` a human-readable reason when nothing may be confirmed.
 */
function parseArgs(words) {
  const ids = [];
  const selector = {};
  let any = false;
  for (const raw of words) {
    const w = String(raw).trim();
    if (!w) continue;
    const colon = w.indexOf(':');
    if (colon >= 0) {
      const key = w.slice(0, colon).toLowerCase();
      const value = w.slice(colon + 1).trim();
      if (!SELECTOR_FLAGS[key]) return { ids: [], selector: null, error: `unknown selector key "${key}" (use label, status or type)` };
      if (!value || value === '*') return { ids: [], selector: null, error: `selector "${w}" is empty or a wildcard` };
      if (selector[key]) return { ids: [], selector: null, error: `selector key "${key}" given twice` };
      selector[key] = value;
    } else if (w.toLowerCase() === 'create' || ID.test(w)) {
      ids.push(w.toLowerCase());
    } else {
      return { ids: [], selector: null, error: `"${w}" is neither a bead id nor a key:value selector (a bare "all" is not accepted)` };
    }
    any = true;
  }
  if (!any) return { ids: [], selector: null, error: 'nothing named: give bead ids and/or a selector such as label:foobar' };
  return { ids, selector: Object.keys(selector).length ? selector : null, error: null };
}

/** Run `bd list` for a selector now; returns the ids. BW_BD_SCRIPT (a node script) replaces the bd binary, for tests. */
function resolveSelector(selector, cwd) {
  const args = ['list', '--json', '--all', '--limit', '0'];
  for (const [key, value] of Object.entries(selector)) args.push(SELECTOR_FLAGS[key], value);
  const script = process.env.BW_BD_SCRIPT;
  const r = script
    ? spawnSync(process.execPath, [script, ...args], { encoding: 'utf8', cwd })
    : spawnSync('bd', args, { encoding: 'utf8', cwd, shell: process.platform === 'win32' });
  if (r.status !== 0) throw new Error(`bd list failed: ${(r.stderr || '').trim() || `exit ${r.status}`}`);
  const rows = JSON.parse(r.stdout || '[]');
  return (Array.isArray(rows) ? rows : []).map((row) => String(row.id || '').toLowerCase()).filter((id) => ID.test(id));
}

/** Everything the words confirm: { ids, error }. Resolves any selector now. */
function resolveConfirmation(words, cwd) {
  const parsed = parseArgs(words);
  if (parsed.error) return { ids: [], error: parsed.error };
  const ids = new Set(parsed.ids);
  if (parsed.selector) {
    let found;
    try {
      found = resolveSelector(parsed.selector, cwd);
    } catch (e) {
      return { ids: [], error: e.message };
    }
    if (found.length === 0 && ids.size === 0) return { ids: [], error: 'the selector matches no bead' };
    for (const id of found) ids.add(id);
  }
  return { ids: [...ids], error: null };
}

module.exports = { parseArgs, resolveSelector, resolveConfirmation };
