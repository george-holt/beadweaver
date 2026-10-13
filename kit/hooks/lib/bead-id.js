'use strict';

/*
 * Bead id generation/validation (bw-7z1). Ids are 'bw-' + 4 letters from
 * a-z minus the confusables o, l, i (no digits, so 0/1 can't be misread
 * either); child ids append '.' + a positive integer (bw-abcd.1). Existing
 * ids that predate the rule (bw-7z1, bw-1vx) are grandfathered: callers only
 * validate ids being newly created.
 */

const crypto = require('crypto');

const PREFIX = 'bw-';
const LENGTH = 4;
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz'; // a-z minus o, l, i

const ID_RE = new RegExp(`^${PREFIX}[${ALPHABET}]{${LENGTH}}(\\.[1-9][0-9]*)?$`);

function isValidId(id) {
  return typeof id === 'string' && ID_RE.test(id);
}

function defaultRandomIndexes() {
  return Array.from({ length: LENGTH }, () => crypto.randomInt(ALPHABET.length));
}

/*
 * A fresh top-level id for which exists(id) is false. Throws after
 * maxAttempts collisions rather than lengthening the id silently.
 */
function generateId({ exists = () => false, randomIndexes = defaultRandomIndexes, maxAttempts = 100 } = {}) {
  for (let i = 0; i < maxAttempts; i++) {
    const id = PREFIX + randomIndexes().map((n) => ALPHABET[n]).join('');
    if (!exists(id)) return id;
  }
  throw new Error(`bead-id: ${maxAttempts} collisions in a row; id space may be exhausted`);
}

// `bd` must start a command (line start or after ; & | ), so prose that merely
// mentions "bd create" inside quotes is not read as a create.
const BD_SEGMENT = /(?:^|[;&|\n]\s*)bd(?:\.exe|\.cmd)?\s+([^\r\n;&|]*)/gi;

function stripQuotes(token) {
  return token.replace(/^["']|["']$/g, '');
}

function flagValue(tokens, name) {
  for (let i = 0; i < tokens.length; i++) {
    const t = stripQuotes(tokens[i]);
    if (t === name) return tokens[i + 1] !== undefined ? stripQuotes(tokens[i + 1]) : null;
    if (t.startsWith(`${name}=`)) return stripQuotes(t.slice(name.length + 1));
  }
  return null;
}

function bdSegments(command) {
  const out = [];
  if (!command) return out;
  BD_SEGMENT.lastIndex = 0;
  let m;
  while ((m = BD_SEGMENT.exec(command)) !== null) {
    out.push(m[1].trim().split(/\s+/).filter(Boolean));
  }
  return out;
}

const BATCH_FLAGS = ['-f', '--file', '--graph'];
const hasFlag = (tokens, names) =>
  tokens.some((t) => names.some((n) => t === n || t.startsWith(`${n}=`)));

/* One {id, parent} per plain `bd create` in command; id/parent null when absent.
 * `bd create --help`/`-h` (a bare token, not inside a quoted value) mints nothing and is skipped. */
function parseCreate(command) {
  return bdSegments(command)
    .filter((t) => t[0] === 'create' && !hasFlag(t, BATCH_FLAGS) && !t.some((x) => x === '--help' || x === '-h'))
    .map((t) => ({ id: flagValue(t, '--id'), parent: flagValue(t, '--parent') }));
}

/* The --type/-t value of each plain `bd create` in command, null when absent. */
function parseCreateTypes(command) {
  return bdSegments(command)
    .filter((t) => t[0] === 'create' && !hasFlag(t, BATCH_FLAGS) && !t.some((x) => x === '--help' || x === '-h'))
    .map((t) => flagValue(t, '--type') ?? flagValue(t, '-t'));
}

/*
 * Creation paths that mint ids themselves and take no --id, so they can never
 * satisfy the rule: `bd q`, `bd create -f/--file/--graph`, `bd mol pour`,
 * `bd mol wisp [create] <proto>` (not `wisp list`/`wisp gc`, which mint
 * nothing), `bd mol bond` (spawns a proto/molecule on most operand pairs;
 * denied unconditionally since the operand types aren't visible to a text
 * parser), `bd mol squash` (always creates a digest issue), `bd create-form`
 * (interactive create, no --id prompt), `bd todo add` (wraps `bd create`
 * internally, not `bd create` textually, so parseCreate never sees it; not
 * `todo done`/`todo list`, which mint nothing), and `bd cook --persist`
 * (writes the cooked proto to the database; omit --persist and cook only
 * prints to stdout). See bw-dvjz for the audit this list comes from, and
 * bw-dvjz's close reason for the paths deliberately left out (ids sourced
 * from file/stdin content a text parser can't see: `bd import`, `bd batch`
 * reading a -f file or non-inline stdin) or not applicable (`bd promote`
 * preserves an id minted earlier, never a new one; `bd mol distill` writes a
 * formula file, not a bead).
 * Returns their display names.
 */
function parseUncontrolledCreators(command) {
  const names = [];
  for (const t of bdSegments(command)) {
    if (t[0] === 'q') names.push('bd q');
    else if (t[0] === 'create' && hasFlag(t, BATCH_FLAGS)) names.push('bd create --file/--graph');
    else if (t[0] === 'create-form') names.push('bd create-form');
    else if (t[0] === 'mol' && t[1] === 'pour') names.push('bd mol pour');
    else if (t[0] === 'mol' && t[1] === 'wisp' && t[2] !== 'list' && t[2] !== 'gc') names.push('bd mol wisp');
    else if (t[0] === 'mol' && t[1] === 'bond') names.push('bd mol bond');
    else if (t[0] === 'mol' && t[1] === 'squash') names.push('bd mol squash');
    else if (t[0] === 'todo' && t[1] === 'add') names.push('bd todo add');
    else if (t[0] === 'cook' && hasFlag(t, ['--persist'])) names.push('bd cook --persist');
  }
  return names;
}

module.exports = { PREFIX, ALPHABET, isValidId, generateId, parseCreate, parseCreateTypes, parseUncontrolledCreators };
