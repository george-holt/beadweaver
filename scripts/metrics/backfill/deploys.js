#!/usr/bin/env node
'use strict';
/**
 * Reconstructs a deploy log from Claude Code transcripts (bw-fukq), covering ~2.5 weeks of
 * history that predates the live deploy log (bw-rnja). A deploy, here, is a promote, a rollback
 * or a direct `code --install-extension` run by an agent session.
 *
 *   node scripts/metrics/backfill/deploys.js [file.jsonl | dir]...   (default: this cwd's project dir) [--json]
 *
 * Fields: {at, commit, source: "reconstructed"} (docs/metrics/backfill/review.md and the bead
 * description explain why: bw-rnja, the epic's first child defining the live log's field names,
 * had not closed when this started, so this falls back to that minimal shape instead of
 * guessing at fields bw-rnja might still change).
 *
 * `npm run promote`'s own stdout line ("tool install now at <sha> ...") is the only place the
 * commit survives in a transcript; a bare `code --install-extension` has no such line, so its
 * commit is always unrecoverable. Read-only; no transcript text other than timestamps, commits
 * and command names ever reaches the output.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PROMOTE_RE = /\bnpm\s+run\s+promote\b/;
const ROLLBACK_FLAG_RE = /--rollback\b/;
const INSTALL_RE = /--install-extension\b/;
const TEMP_PROFILE_RE = /--(user-data-dir|extensions-dir)\b/;
const COMMIT_RE = /tool install now at ([0-9a-f]{7,40})/;

/**
 * Blanks out quoted strings and heredoc bodies (replacing each character with a space, so match
 * offsets are unchanged) so a command's own text -- a `bd create --title "npm run promote ..."`,
 * a `grep -E "...|--install-extension|..."`, a `cat > file.md <<'EOF'` with either phrase in its
 * body -- never looks like a command actually being run. A real invocation of either phrase is
 * never itself inside quotes.
 */
function stripNonCommandText(cmd) {
  let out = '';
  let i = 0;
  const n = cmd.length;
  while (i < n) {
    const c = cmd[i];
    if (c === "'" || c === '"') {
      out += ' ';
      i++;
      while (i < n && cmd[i] !== c) {
        if (c === '"' && cmd[i] === '\\' && i + 1 < n) {
          out += '  ';
          i += 2;
          continue;
        }
        out += ' ';
        i++;
      }
      if (i < n) {
        out += ' ';
        i++;
      }
      continue;
    }
    if (c === '<' && cmd[i + 1] === '<') {
      const m = /^<<[-~]?\s*(['"]?)([\w]+)\1/.exec(cmd.slice(i));
      if (m) {
        out += ' '.repeat(m[0].length);
        i += m[0].length;
        const endRe = new RegExp('^[ \\t]*' + m[2] + '\\s*$', 'm');
        const rest = cmd.slice(i);
        const endMatch = endRe.exec(rest);
        const consume = endMatch ? endMatch.index + endMatch[0].length : rest.length;
        out += ' '.repeat(consume);
        i += consume;
        continue;
      }
    }
    out += c;
    i++;
  }
  return out;
}

function blocks(content) {
  return Array.isArray(content) ? content : [];
}

function textOf(content) {
  if (typeof content === 'string') return content;
  const t = blocks(content).find((b) => b && b.type === 'text');
  return t && typeof t.text === 'string' ? t.text : '';
}

function resultTextOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((b) => (b && typeof b.text === 'string' ? b.text : '')).join('\n');
  return '';
}

function parseLines(file) {
  const entries = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      /* skip a torn or foreign line */
    }
  }
  return entries;
}

/** Deploy-shaped Bash tool_use commands in one transcript file, in file order. */
function readSession(file) {
  const entries = parseLines(file);
  const results = new Map(); // tool_use_id -> result text
  for (const e of entries) {
    if (e.type !== 'user') continue;
    for (const b of blocks(e.message && e.message.content)) {
      if (b && b.type === 'tool_result') results.set(b.tool_use_id, resultTextOf(b.content));
    }
  }

  const runs = [];
  for (const e of entries) {
    if (e.type !== 'assistant' || !e.message) continue;
    const ts = e.timestamp ? Date.parse(e.timestamp) : NaN;
    for (const b of blocks(e.message.content)) {
      if (!b || b.type !== 'tool_use' || !b.input || typeof b.input.command !== 'string') continue;
      const cmd = b.input.command;
      const stripped = stripNonCommandText(cmd);
      const isPromote = PROMOTE_RE.test(stripped);
      const isInstall = !isPromote && INSTALL_RE.test(stripped);
      if (!isPromote && !isInstall) continue;
      // --user-data-dir/--extensions-dir installs into a throwaway profile (a smoke test), never the live tool: not a deploy.
      if (isInstall && TEMP_PROFILE_RE.test(cmd)) continue;
      const output = results.get(b.id) || '';
      const commitMatch = COMMIT_RE.exec(output);
      runs.push({
        at: Number.isNaN(ts) ? null : new Date(ts).toISOString(),
        commit: commitMatch ? commitMatch[1] : null,
        source: 'reconstructed',
        kind: isPromote ? (ROLLBACK_FLAG_RE.test(cmd) ? 'rollback' : 'promote') : 'install-extension',
      });
    }
  }
  return runs;
}

/** Deploy-shaped runs across many transcript files, ordered by time (nulls last). */
function readFiles(files) {
  return files.flatMap(readSession).sort((a, b) => String(a.at ?? '￿').localeCompare(String(b.at ?? '￿')));
}

function counts(runs) {
  const withCommit = runs.filter((r) => r.commit !== null).length;
  return { total: runs.length, withCommit, withoutCommit: runs.length - withCommit };
}

/** Drops the internal `kind` field, leaving the agreed fallback shape. */
function toEntries(runs) {
  return runs.map((r) => ({ at: r.at, commit: r.commit, source: r.source }));
}

function defaultDir() {
  return path.join(os.homedir(), '.claude', 'projects', process.cwd().replace(/[^A-Za-z0-9]/g, '-'));
}

function expand(args) {
  const targets = args.length ? args : [defaultDir()];
  return targets.flatMap((t) => (fs.statSync(t).isDirectory() ? fs.readdirSync(t).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(t, f)) : [t]));
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const json = args.includes('--json');
  const rest = args.filter((a) => a !== '--json');
  const runs = readFiles(expand(rest));
  const entries = toEntries(runs);
  const c = counts(runs);
  if (json) {
    console.log(JSON.stringify(entries, null, 2));
  } else {
    const outDir = path.join(__dirname, '..', '..', '..', 'docs', 'metrics', 'backfill');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, 'deploys-reconstructed.jsonl');
    fs.writeFileSync(outFile, entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''));
    console.log(`wrote ${entries.length} entries to ${outFile}`);
    console.log(`runs found: ${c.total}, with commit: ${c.withCommit}, without commit (gap): ${c.withoutCommit}`);
  }
}

module.exports = { readSession, readFiles, toEntries, counts, defaultDir, expand, stripNonCommandText };
