'use strict';

/*
 * Shared parser for `bd close <id> [<id> ...]` invocations, used by both
 * bd-close-guard.js (PreToolUse: deny an unmerged/dirty/already-closed close)
 * and bd-close-cleanup.js (PostToolUse: clear claude_session_id once a close
 * actually lands). Extracted from bd-close-guard.js (machineTranslate-0pdg.24)
 * so the two hooks agree on what counts as "a close of this Bead" instead of
 * maintaining two parsers that could drift.
 */

const BD_SEGMENT = /\bbd(?:\.exe|\.cmd)?\b([^\r\n;&|]*)/gi;

/*
 * Bead ids are <project>-<suffix> (machineTranslate-czm,
 * machineTranslate-9x1.8). Requiring the hyphen and a prefix that looks like
 * an identifier keeps prose containing the words "bd close" -- a notes
 * update, a commit message, a comment quoted into a command -- from being
 * read as a close of anything.
 */
const BEAD_ID = /^[A-Za-z][A-Za-z0-9_]*-[A-Za-z0-9][A-Za-z0-9._-]*$/;

/* Flags that consume the following token, which must not be read as an id. */
const FLAGS_WITH_VALUE = new Set(['-C', '-p', '-r', '--reason', '--db', '--project']);

function stripQuotes(token) {
  return token.replace(/^["']|["']$/g, '');
}

/*
 * Whitespace split that keeps a quoted run (single or double) inside one
 * token, so `--reason="see bw-abcd present"` is one flag token instead of a
 * flag followed by words that could look like bead ids (bw-ewts).
 */
function tokenize(text) {
  return text.match(/(?:[^\s"']+|"[^"]*"?|'[^']*'?)+/g) || [];
}

/*
 * Bead ids being closed by `command`, across every `bd close` in it (a
 * chained `bd close a && bd close b` is two segments). Empty when the
 * command closes nothing -- including when it merely mentions the words.
 */
function parseCloseIds(command) {
  if (!command) return [];
  const ids = [];

  BD_SEGMENT.lastIndex = 0;
  let match;
  while ((match = BD_SEGMENT.exec(command)) !== null) {
    const tokens = tokenize(match[1]);
    if (tokens[0] !== 'close') continue;

    for (let i = 1; i < tokens.length; i++) {
      const token = stripQuotes(tokens[i]);
      if (FLAGS_WITH_VALUE.has(token)) {
        i++; // its value is not an id
        continue;
      }
      if (token.startsWith('-')) continue; // --reason=..., --suggest-next, ...
      if (BEAD_ID.test(token)) ids.push(token);
    }
  }

  return [...new Set(ids)];
}

/*
 * The `--reason <text>` / `--reason=<text>` / `-r <text>` of the first `bd close` in `command`, else null
 * (bw-kmdx: the request put to the user carries the reason the session gave).
 */
function parseCloseReason(command) {
  if (!command) return null;
  BD_SEGMENT.lastIndex = 0;
  let match;
  while ((match = BD_SEGMENT.exec(command)) !== null) {
    const tokens = tokenize(match[1]);
    if (tokens[0] !== 'close') continue;
    for (let i = 1; i < tokens.length; i++) {
      const t = tokens[i];
      const eq = /^--reason=(.*)$/s.exec(t);
      if (eq) return stripQuotes(eq[1]);
      if ((t === '--reason' || t === '-r') && i + 1 < tokens.length) return stripQuotes(tokens[i + 1]);
    }
  }
  return null;
}

module.exports = { parseCloseIds, parseCloseReason };
