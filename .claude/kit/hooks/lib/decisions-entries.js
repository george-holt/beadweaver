'use strict';

/*
 * Decision-log entry parsing and field validation (bw-tvqe.3), shared by the PreToolUse/PostToolUse
 * guard (bd-decisions-guard.js) and its `--lint` CLI mode. Pure; no I/O.
 *
 * An entry is a level-2 heading ending in a `(<date>, <bead>)`-shaped parenthetical -- specifically,
 * one starting with a YYYY-MM-DD date -- and everything up to the next such heading or end of file
 * (kit/DECISIONS.md "Entry format"; docs/decisions.md's existing "## ..." entries use the same heading
 * level). The date requirement (bw-tvqe.6) tells a real entry apart from a plain level-2 section label
 * in the same file (e.g. "## Contract", grouping entries by Kind) -- a heading with no date is never an
 * entry and is never validated or flagged, however it reads. `REQUIRED_FIELDS` must each appear as a
 * bold label (`**Rule.**` etc.) somewhere in the entry body; `Kind`'s value (the text after its label,
 * up to the next field label, a blank line, or the end of the entry) must be exactly one of `KINDS`.
 */

const REQUIRED_FIELDS = ['Rule', 'Why', 'Rejected', 'Kind', 'Applies to', 'Revisit if'];
const KINDS = ['contract', 'one-way door', 'outside constraint'];
const ENTRY_HEADING = /^## .*\(\d{4}-\d{2}-\d{2}[^()]*\)\s*$/;

/** Splits `content` into entries at each dated level-2 heading. Text before the first one is not an entry. */
function parseEntries(content) {
  const lines = content.split('\n');
  const starts = [];
  lines.forEach((line, i) => {
    if (ENTRY_HEADING.test(line)) starts.push(i);
  });
  return starts.map((start, i) => {
    const end = i + 1 < starts.length ? starts[i + 1] : lines.length;
    const raw = lines.slice(start, end).join('\n');
    return { heading: lines[start].trim(), raw };
  });
}

/** The value text of field `name` in an entry's raw text, or undefined if the label is absent. */
function fieldValue(raw, name) {
  const re = new RegExp(`\\*\\*${name.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}\\.\\*\\*([^\\n]*)`);
  const m = re.exec(raw);
  return m ? m[1].trim() : undefined;
}

/**
 * Validates one entry's raw text against the required-fields/Kind rule. Returns `{ ok: true }` or
 * `{ ok: false, message }` naming the first problem: a missing field, or an invalid Kind value.
 */
function validateEntry(raw) {
  for (const field of REQUIRED_FIELDS) {
    const value = fieldValue(raw, field);
    if (value === undefined) {
      return { ok: false, message: `missing required field ${field} (see kit/DECISIONS.md)` };
    }
    if (field === 'Kind' && !KINDS.includes(value)) {
      return { ok: false, message: `Kind must be one of ${KINDS.join(', ')}, got "${value}" (see kit/DECISIONS.md)` };
    }
  }
  return { ok: true };
}

/** Every entry in `content`, each validated; `{ ok, problems: [{heading, message}] }`. */
function validateAll(content) {
  const problems = [];
  for (const entry of parseEntries(content)) {
    const r = validateEntry(entry.raw);
    if (!r.ok) problems.push({ heading: entry.heading, message: r.message });
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Entries present in `newContent` that are new or textually changed relative to `oldContent`, matched
 * by heading text (an amended entry keeps its heading per kit/DECISIONS.md "Amending", so a same-heading,
 * same-body entry is unchanged and is not re-validated; a same-heading, different-body entry -- the
 * amendment itself -- is).
 */
function newOrChangedEntries(oldContent, newContent) {
  const before = new Map(parseEntries(oldContent).map((e) => [e.heading, e.raw]));
  return parseEntries(newContent).filter((e) => before.get(e.heading) !== e.raw);
}

module.exports = { REQUIRED_FIELDS, KINDS, parseEntries, fieldValue, validateEntry, validateAll, newOrChangedEntries };
