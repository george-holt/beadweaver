#!/usr/bin/env node
'use strict';

/*
 * Decision-log guard (bw-tvqe.3): a deterministic check on edits to the configured decision log
 * (kit-config.js `decisions.log`, default `docs/decisions.md`), so the format and the three-part test
 * in kit/DECISIONS.md are confronted at write time rather than left to prose.
 *
 * Two events, registered under the same hook name in settings.fragment.json (branched on
 * `hook_event_name`, same pattern other kit hooks use when one script serves more than one event):
 *
 * - PreToolUse (Edit|Write): denies an edit to a path matching `decisions.archive` (archived logs are
 *   read-only history). For an edit to the log itself, simulates the result (Write's `content` is the
 *   new file outright; Edit's `old_string`/`new_string` is applied to the file currently on disk) and
 *   validates every entry that is new or textually changed relative to what's on disk now
 *   (decisions-entries.js `newOrChangedEntries`): each must carry all of Rule, Why, Rejected, Kind,
 *   Applies to, Revisit if, and Kind must be one of the three. Denies naming the first problem found.
 *   An edit to any other path is not touched by this hook. If the file's current content or the edit's
 *   `old_string` can't be read or located (so the result can't be simulated), the edit is allowed:
 *   this is a best-effort, deterministic check, not an unappealable block.
 * - PostToolUse (Edit|Write): after a log edit, if the file's entry count now exceeds
 *   `decisions.maxEntries`, prints a note (stdout; never denies -- PostToolUse cannot deny the write
 *   that already happened) suggesting consolidation. Whether this note reaches the person depends on
 *   how the host surfaces PostToolUse stdout; it is deterministic and tested regardless.
 *
 * `--lint <file>` (CLI, not a hook): validates every entry in `<file>` (not just new/changed -- the
 * whole file), printing each problem and exiting non-zero if any entry fails. Used by the beadweaver
 * compression bead (bw-tvqe.6) and by a human checking a log by hand.
 *
 * Residual, like the other guards: a shell write to the log (echo, sed -i) is not caught -- this is a
 * PreToolUse hook on Edit/Write, nothing more.
 */

const path = require('path');
const fsSync = require('fs');
const { readStdinJson } = require('./lib/bd-common');
const { readKitConfig, decisionsConfig } = require('./lib/kit-config');
const { globToRegExp } = require('../scripts/decision-context');
const { parseEntries, validateEntry, validateAll, newOrChangedEntries } = require('./lib/decisions-entries');
const { withRule } = require('./lib/rule-id');

const GUARD = 'decisions-guard';

function allow() {
  process.exit(0);
}

function deny(reason, rule) {
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: withRule(reason, GUARD, rule) },
    })
  );
  process.exit(0);
}

const norm = (p) => p.replace(/\\/g, '/').replace(/^\.\//, '');

/** `filePath` relative to `cwd`, forward-slashed; `filePath` as-is (normalized) if it isn't under `cwd`. */
function relativeTo(cwd, filePath) {
  const rel = path.relative(cwd, filePath);
  return norm(rel.startsWith('..') ? filePath : rel);
}

/** The edit's resulting full content, or undefined if it can't be simulated (allow, per the header). */
function simulate(input, currentContent) {
  if (input.tool_name === 'Write') {
    return typeof input.tool_input.content === 'string' ? input.tool_input.content : undefined;
  }
  // Edit: apply old_string -> new_string to what's on disk now.
  const { old_string: oldStr, new_string: newStr, replace_all: replaceAll } = input.tool_input;
  if (typeof oldStr !== 'string' || typeof newStr !== 'string' || currentContent === undefined || !currentContent.includes(oldStr)) {
    return undefined;
  }
  return replaceAll ? currentContent.split(oldStr).join(newStr) : currentContent.replace(oldStr, newStr);
}

function runPreToolUse(input) {
  if (input.tool_name !== 'Edit' && input.tool_name !== 'Write') return allow();
  const filePath = input.tool_input && input.tool_input.file_path;
  if (!filePath) return allow();

  const cwd = input.cwd || process.cwd();
  let config;
  try {
    config = decisionsConfig(readKitConfig(cwd));
  } catch (e) {
    return deny(`kit config is malformed, so the decision log can't be checked: ${e.message}`, 'malformed-config');
  }
  const relPath = relativeTo(cwd, filePath);

  if (config.archive.some((glob) => globToRegExp(glob).test(relPath))) {
    return deny(`${filePath} matches decisions.archive: archived decision logs are read-only history.`, 'archived-log');
  }
  if (relPath !== norm(config.log)) {
    return allow();
  }

  let currentContent;
  try {
    currentContent = fsSync.readFileSync(filePath, 'utf8');
  } catch {
    currentContent = input.tool_name === 'Write' ? '' : undefined;
  }
  const result = simulate(input, currentContent);
  if (result === undefined) return allow();

  for (const entry of newOrChangedEntries(currentContent || '', result)) {
    const r = validateEntry(entry.raw);
    if (!r.ok) {
      return deny(`${entry.heading}: ${r.message}`, 'entry-invalid');
    }
  }
  return allow();
}

function runPostToolUse(input) {
  if (input.tool_name !== 'Edit' && input.tool_name !== 'Write') return;
  const filePath = input.tool_input && input.tool_input.file_path;
  if (!filePath) return;

  const cwd = input.cwd || process.cwd();
  let config;
  try {
    config = decisionsConfig(readKitConfig(cwd));
  } catch {
    return; // PreToolUse already denied a malformed config; nothing more to do here.
  }
  if (relativeTo(cwd, filePath) !== norm(config.log)) return;

  let content;
  try {
    content = fsSync.readFileSync(filePath, 'utf8');
  } catch {
    return;
  }
  const count = parseEntries(content).length;
  if (count > config.maxEntries) {
    console.log(`Decision log note: ${config.log} now has ${count} entries, over decisions.maxEntries (${config.maxEntries}). Consider consolidating per kit/DECISIONS.md.`);
  }
}

function runLint(file) {
  let content;
  try {
    content = fsSync.readFileSync(file, 'utf8');
  } catch (e) {
    console.error(`--lint: cannot read ${file}: ${e.message}`);
    process.exit(1);
  }
  const { ok, problems } = validateAll(content);
  for (const p of problems) {
    console.log(`${p.heading}: ${p.message}`);
  }
  process.exit(ok ? 0 : 1);
}

function main() {
  if (process.argv[2] === '--lint') {
    return runLint(process.argv[3]);
  }
  const input = readStdinJson();
  if (input.hook_event_name === 'PostToolUse') {
    runPostToolUse(input);
    process.exit(0);
  }
  runPreToolUse(input);
}

main();
