'use strict';

/*
 * The `/explain-cost` contract's validator and metadata builder, shared by
 * kit/scripts/explain-cost-write.js (the only writer) and kit/test/test-explain-cost.js.
 * Contract: docs/design/conventions.md#cost-explanation-bw-uzkw3. Pure: no bd, no filesystem
 * beyond what the caller hands it as text.
 *
 * `cost_explanation` is bead metadata, one key, one JSON object:
 *   { text, causes: [{summary, turn_range, tool_calls, tokens, usd_estimate}], session_id,
 *     written_at, rows_covered: [{session, rows}] }
 * `session_id` is the investigation session's own id (whose judgment this is); `rows_covered`
 * names the transcript(s) it actually read, in the order it read them -- the investigated
 * session(s), not the investigator. A cause's `turn_range` is a 1-based, inclusive [start, end]
 * into the turns counted across `rows_covered` in that order (file 1's turns first, then file
 * 2's, ...), so it must never exceed their sum: a citation that can't be found in what was
 * actually read is rejected, not trusted.
 */

const KEYS = ['text', 'causes', 'session_id', 'written_at', 'rows_covered'];
const CAUSE_KEYS = ['summary', 'turn_range', 'tool_calls', 'tokens', 'usd_estimate'];
/* Keys an investigation session is allowed to supply itself; the rest (session_id, written_at,
 * rows_covered) are grounded facts the write script stamps from the real session id and the
 * transcripts it was actually given -- an investigation cannot fabricate them. */
const DRAFT_KEYS = ['text', 'causes'];

const isText = (v) => typeof v === 'string' && v.trim().length > 0;
const isNonNegInt = (v) => Number.isInteger(v) && v >= 0;
const isNonNegNumber = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** A conversation turn, same predicate `sessionOutput.ts` renderTranscript uses for its own
 * last-activity timestamp: an assistant or user row with a parseable timestamp. Lines that are
 * blank or fail to parse (a still-being-written last line) are skipped, never counted. */
function countTurns(transcriptText) {
  let turns = 0;
  for (const raw of transcriptText.split(/\r?\n/)) {
    if (raw.trim() === '') continue;
    let row;
    try {
      row = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!row || typeof row !== 'object') continue;
    if (row.type !== 'assistant' && row.type !== 'user') continue;
    if (typeof row.timestamp !== 'string' || Number.isNaN(Date.parse(row.timestamp))) continue;
    turns++;
  }
  return turns;
}

function rowsCoveredErrors(rc, at) {
  if (!Array.isArray(rc) || rc.length === 0) return [`${at} must be a non-empty array of {session, rows}`];
  const errs = [];
  rc.forEach((e, i) => {
    const eAt = `${at}[${i}]`;
    if (e === null || typeof e !== 'object' || Array.isArray(e)) {
      errs.push(`${eAt} must be an object: {session, rows}`);
      return;
    }
    errs.push(...Object.keys(e).filter((k) => !['session', 'rows'].includes(k)).map((k) => `${eAt}: unknown key "${k}"`));
    if (!isText(e.session)) errs.push(`${eAt}.session must be a non-empty string`);
    if (!isNonNegInt(e.rows)) errs.push(`${eAt}.rows must be a non-negative integer`);
  });
  return errs;
}

const totalRows = (rc) => (Array.isArray(rc) ? rc.reduce((sum, e) => sum + (Number.isInteger(e?.rows) ? e.rows : 0), 0) : 0);

function turnRangeErrors(tr, at, total) {
  if (!Array.isArray(tr) || tr.length !== 2) return [`${at}.turn_range must be [start, end]`];
  const [start, end] = tr;
  const errs = [];
  if (!Number.isInteger(start) || start < 1) errs.push(`${at}.turn_range[0] must be an integer >= 1`);
  if (!Number.isInteger(end) || end < start) errs.push(`${at}.turn_range[1] must be an integer >= turn_range[0]`);
  if (Number.isInteger(end) && end > total) {
    errs.push(`${at}.turn_range ${JSON.stringify(tr)} goes past the ${total} turn(s) actually read (rows_covered) -- it must exist in the transcript`);
  }
  return errs;
}

function causeErrors(c, at, total) {
  if (c === null || typeof c !== 'object' || Array.isArray(c)) return [`${at} must be an object`];
  const errs = Object.keys(c).filter((k) => !CAUSE_KEYS.includes(k)).map((k) => `${at}: unknown key "${k}"`);
  if (!isText(c.summary)) errs.push(`${at}.summary must be a non-empty judgment string (what was expensive and why)`);
  errs.push(...turnRangeErrors(c.turn_range, at, total));
  if (!isNonNegInt(c.tool_calls)) errs.push(`${at}.tool_calls must be a non-negative integer`);
  if (!isNonNegInt(c.tokens)) errs.push(`${at}.tokens must be a non-negative integer`);
  if (!isNonNegNumber(c.usd_estimate)) errs.push(`${at}.usd_estimate must be a non-negative number`);
  return errs;
}

/** Problems with a draft -- the part an investigation session writes itself (text, causes only). */
function validateDraft(d) {
  if (d === null || typeof d !== 'object' || Array.isArray(d)) return ['the draft must be a JSON object: {text, causes}'];
  const errs = Object.keys(d).filter((k) => !DRAFT_KEYS.includes(k)).map((k) => `the draft may not set "${k}" -- only ${DRAFT_KEYS.join(', ')} come from the investigation; session_id, written_at and rows_covered are stamped by the write script`);
  if (!isText(d.text)) errs.push('text must be a non-empty string: the overall judgment');
  if (!Array.isArray(d.causes) || d.causes.length === 0) errs.push('causes must be a non-empty array');
  return errs;
}

/** Problems with the full, stamped `cost_explanation` object. Empty means it is acceptable to write. */
function validateCostExplanation(e) {
  if (e === null || typeof e !== 'object' || Array.isArray(e)) return ['cost_explanation must be a JSON object'];
  const errs = Object.keys(e).filter((k) => !KEYS.includes(k)).map((k) => `unknown key "${k}"`);
  if (!isText(e.text)) errs.push('text must be a non-empty string');
  if (!isText(e.session_id)) errs.push('session_id must be a non-empty string');
  if (!isText(e.written_at) || Number.isNaN(Date.parse(e.written_at))) errs.push('written_at must be an ISO date string');
  errs.push(...rowsCoveredErrors(e.rows_covered, 'rows_covered'));
  const total = totalRows(e.rows_covered);
  if (!Array.isArray(e.causes) || e.causes.length === 0) {
    errs.push('causes must be a non-empty array');
  } else {
    e.causes.forEach((c, i) => errs.push(...causeErrors(c, `causes[${i}]`, total)));
  }
  return errs;
}

module.exports = { KEYS, CAUSE_KEYS, DRAFT_KEYS, countTurns, totalRows, validateDraft, validateCostExplanation };
