#!/usr/bin/env node
'use strict';
/**
 * Transcript reader for the attention metrics (bw-vayz.4). Splits Claude Code transcripts
 * (~/.claude/projects/<cwd-slug>/<session>.jsonl) into per-bead windows and counts, per window, the
 * human turns, PreToolUse hook denials, wall time, tokens per model and cost.
 *
 *   node scripts/metrics/transcripts.js [file.jsonl | dir]...   (default: this cwd's project dir) [--json]
 *
 * Read-only. Output carries ids, counts, timestamps and model names only; no message text is copied.
 *
 * A window opens at a bd-claim.js / bd-start.js command (one that did not fail) or a /bead or /bw-dispatch
 * invocation, and closes at bd-session-release / bd-submit / bd-merge / bd-abandon / `bd close` for that
 * bead, or at session end. The opening /bead invocation is not counted as a human turn of its window.
 * Sidechain (subagent) entries are ignored.
 *
 * Cost: cost-state entries carry a cumulative totalCostUSD but no timestamp, so position in the file is
 * the only clock. A window is "exact" when a snapshot lies between its end and the next window's start (or
 * session end) and a snapshot precedes its start (or nothing was spent before it); its cost is the
 * difference. Otherwise the session's final total is split across the session's windows by token share and
 * marked "approximate". No snapshot at all: null / "none".
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ID = '([A-Za-z][A-Za-z0-9]*-[a-z0-9]+(?:\\.\\d+)*)';
const OPENERS = ['bd-claim', 'bd-start'];
const CLOSERS = ['bd-session-release', 'bd-submit', 'bd-merge', 'bd-abandon'];
const SLASH = ['bead', 'bw-dispatch'];
// A tool result the user or the permission layer stopped (not a hook denial): the session waits on a human.
const STALL_TEXT = /requested permissions|haven't granted it yet|user doesn't want to take this action|Permission to use/;

function isHookDenial(b) {
  const t = typeof b.content === 'string' ? b.content : textOf(b.content);
  return /^PreToolUse:\S+ hook error/.test(t);
}

function isPermissionStall(e, b) {
  if (!b.is_error || isHookDenial(b)) return false;
  const t = typeof b.content === 'string' ? b.content : textOf(b.content);
  return e.toolDenialKind === 'user' || STALL_TEXT.test(t);
}

function blocks(content) {
  return Array.isArray(content) ? content : [];
}

function textOf(content) {
  if (typeof content === 'string') return content;
  const t = blocks(content).find((b) => b && b.type === 'text');
  return t && typeof t.text === 'string' ? t.text : '';
}

/** A message the human typed: not a tool result, meta, hook/notification injection, compact summary or sidechain. */
function isHumanTurn(e) {
  if (!e || e.type !== 'user' || e.isSidechain || e.isMeta || e.isCompactSummary) return false;
  const c = e.message && e.message.content;
  if (Array.isArray(c) && c.length > 0 && c.every((b) => b && b.type === 'tool_result')) return false;
  if (e.origin && e.origin.kind) return e.origin.kind === 'human';
  const s = textOf(c).trimStart();
  return !(s === '' || s.startsWith('<local-command') || s.startsWith('<task-notification') || s.startsWith('[Request interrupted') || s.startsWith('Stop hook feedback'));
}

function slashInvocation(e) {
  const s = textOf(e.message && e.message.content);
  const name = /<command-name>\s*\/?([\w-]+)\s*<\/command-name>/.exec(s);
  if (!name || !SLASH.includes(name[1])) return null;
  const args = /<command-args>\s*([^<]*?)\s*<\/command-args>/.exec(s);
  const id = args && new RegExp('^' + ID).exec(args[1]);
  return id ? { skill: '/' + name[1], beadId: id[1] } : null;
}

/** Bead-lifecycle commands in one shell command string: [{kind:'open'|'close', by, beadId}]. */
function commandsIn(cmd) {
  const out = [];
  const script = new RegExp('(?:^|[\\s/\\\\])(' + OPENERS.concat(CLOSERS).join('|') + ')\\.js\\s+(?:--?\\S+\\s+)*' + ID, 'g');
  for (let m; (m = script.exec(cmd)); ) {
    out.push({ kind: OPENERS.includes(m[1]) ? 'open' : 'close', by: m[1], beadId: m[2] });
  }
  const close = new RegExp('(?:^|[;&|]\\s*|\\s)bd\\s+close\\s+' + ID, 'g');
  for (let m; (m = close.exec(cmd)); ) out.push({ kind: 'close', by: 'bd-close', beadId: m[1] });
  return out;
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

const tokenTotal = (t) => Object.values(t).reduce((n, m) => n + m.input + m.output + m.cacheRead + m.cacheCreation, 0);

function readSession(file) {
  const entries = parseLines(file);
  const sessionId = (entries.find((e) => e.sessionId) || {}).sessionId || path.basename(file, '.jsonl');

  // tool_use id -> failed?  (a failed claim opens nothing; a failed close closes nothing)
  const failed = new Map();
  for (const e of entries) {
    if (e.type !== 'user') continue;
    for (const b of blocks(e.message && e.message.content)) {
      if (b && b.type === 'tool_result') failed.set(b.tool_use_id, !!b.is_error);
    }
  }

  const windows = [];
  const open = []; // stack: events go to the most recently opened window
  const seenMsg = new Map(); // message id -> window that already counted it
  const snapshots = []; // {idx, total}
  const humanIdx = []; // entries that were human turns and opened nothing
  let mark = -1; // last window open or close: turns after it and before the next open are that window's pre-turns
  let firstUsageIdx = Infinity;
  let firstCallTokens = null;

  const openWindow = (beadId, openedBy, idx, ts) => {
    if (open.some((w) => w.beadId === beadId)) return;
    const w = { sessionId, beadId, openedBy, closedBy: 'session-end', _start: idx, _end: idx, _firstTs: ts, _lastTs: ts, humanTurns: 0, preTurns: 0, hookDenials: 0, permissionStalls: 0, tokens: {} };
    w.preTurns = open.length ? 0 : humanIdx.filter((i) => i > mark).length;
    mark = idx;
    windows.push(w);
    open.push(w);
  };
  const closeWindow = (beadId, by, idx, ts) => {
    const i = open.findIndex((w) => w.beadId === beadId);
    if (i < 0) return;
    const [w] = open.splice(i, 1);
    w.closedBy = by;
    w._end = idx;
    w._lastTs = ts;
    mark = idx;
  };

  entries.forEach((e, idx) => {
    if (e.type === 'cost-state' && typeof e.totalCostUSD === 'number') {
      snapshots.push({ idx, total: e.totalCostUSD });
      return;
    }
    if (e.isSidechain) return;
    const ts = e.timestamp ? Date.parse(e.timestamp) : NaN;
    const cur = open[open.length - 1];
    if (cur) {
      cur._end = idx;
      if (!Number.isNaN(ts)) cur._lastTs = ts;
    }

    if (e.type === 'user') {
      const inv = isHumanTurn(e) ? slashInvocation(e) : null;
      if (inv) {
        openWindow(inv.beadId, inv.skill, idx, ts);
        return;
      }
      if (isHumanTurn(e)) humanIdx.push(idx);
      if (cur && isHumanTurn(e)) cur.humanTurns++;
      if (cur) {
        for (const b of blocks(e.message && e.message.content)) {
          if (b && b.type === 'tool_result' && isPermissionStall(e, b)) cur.permissionStalls++;
          if (b && b.type === 'tool_result' && b.is_error && typeof b.content === 'string' && /^PreToolUse:\S+ hook error/.test(b.content)) cur.hookDenials++;
          else if (b && b.type === 'tool_result' && b.is_error && Array.isArray(b.content)) {
            const t = textOf(b.content);
            if (/^PreToolUse:\S+ hook error/.test(t)) cur.hookDenials++;
          }
        }
      }
      return;
    }

    if (e.type === 'assistant' && e.message) {
      const msg = e.message;
      const cmds = [];
      for (const b of blocks(msg.content)) {
        if (!b || b.type !== 'tool_use' || !b.input || typeof b.input.command !== 'string' || failed.get(b.id)) continue;
        cmds.push(...commandsIn(b.input.command));
      }
      // the message that opens a window is the window's first spend; the one that closes it is its last
      for (const c of cmds) if (c.kind === 'open') openWindow(c.beadId, c.by, idx, ts);
      const cur = open[open.length - 1];
      if (msg.usage && msg.model && msg.model !== '<synthetic>' && cur && msg.id && seenMsg.get(msg.id) !== cur) {
        seenMsg.set(msg.id, cur);
        const t = (cur.tokens[msg.model] = cur.tokens[msg.model] || { input: 0, output: 0, cacheRead: 0, cacheCreation: 0 });
        t.input += msg.usage.input_tokens || 0;
        t.output += msg.usage.output_tokens || 0;
        t.cacheRead += msg.usage.cache_read_input_tokens || 0;
        t.cacheCreation += msg.usage.cache_creation_input_tokens || 0;
      }
      if (msg.usage && firstUsageIdx === Infinity) firstUsageIdx = idx;
      // the session's first real API call: everything the session carried in before the model said anything
      // (hook output such as bd prime, CLAUDE.md, the /bead brief) -- Beadweaver's per-session overhead (bw-stxq.7)
      if (msg.usage && msg.model && msg.model !== '<synthetic>' && firstCallTokens === null) {
        firstCallTokens = (msg.usage.input_tokens || 0) + (msg.usage.cache_read_input_tokens || 0) + (msg.usage.cache_creation_input_tokens || 0);
      }
      for (const c of cmds) if (c.kind === 'close') closeWindow(c.beadId, c.by, idx, ts);
    }
  });

  // cost
  const finalTotal = snapshots.length ? snapshots[snapshots.length - 1].total : null;
  const sorted = windows.slice().sort((a, b) => a._start - b._start);
  const tokTotal = windows.reduce((n, w) => n + tokenTotal(w.tokens), 0);
  sorted.forEach((w, i) => {
    const nextStart = i + 1 < sorted.length ? sorted[i + 1]._start : Infinity;
    const after = snapshots.find((s) => s.idx >= w._end && s.idx <= nextStart);
    const before = snapshots.filter((s) => s.idx < w._start).pop();
    // spend before the window with no snapshot to price it makes the delta unknowable
    const baseline = before ? before.total : firstUsageIdx >= w._start ? 0 : null;
    if (after && baseline !== null) {
      w.costUSD = after.total - baseline;
      w.costBasis = 'exact';
    } else if (finalTotal !== null) {
      w.costUSD = tokTotal > 0 ? (finalTotal * tokenTotal(w.tokens)) / tokTotal : 0;
      w.costBasis = 'approximate';
    } else {
      w.costUSD = null;
      w.costBasis = 'none';
    }
  });

  return windows.map((w) => ({
    sessionId: w.sessionId,
    beadId: w.beadId,
    openedBy: w.openedBy,
    closedBy: w.closedBy,
    startTs: Number.isNaN(w._firstTs) ? null : new Date(w._firstTs).toISOString(),
    endTs: Number.isNaN(w._lastTs) ? null : new Date(w._lastTs).toISOString(),
    wallMs: Number.isNaN(w._firstTs) || Number.isNaN(w._lastTs) ? null : w._lastTs - w._firstTs,
    humanTurns: w.humanTurns,
    preTurns: w.preTurns,
    hookDenials: w.hookDenials,
    permissionStalls: w.permissionStalls,
    tokens: w.tokens,
    firstCallTokens,
    tokenTotal: tokenTotal(w.tokens),
    costUSD: w.costUSD,
    costBasis: w.costBasis,
  }));
}

/** Windows of many sessions, ordered by start time. */
function readFiles(files) {
  return files.flatMap(readSession).sort((a, b) => String(a.startTs).localeCompare(String(b.startTs)));
}

/** Sum windows per bead (a released-then-resumed bead spans several). */
function byBead(windows) {
  const m = new Map();
  for (const w of windows) {
    const b = m.get(w.beadId) || { beadId: w.beadId, windows: 0, humanTurns: 0, preTurns: 0, hookDenials: 0, permissionStalls: 0, wallMs: 0, costUSD: 0, approximate: false };
    b.windows++;
    b.humanTurns += w.humanTurns;
    b.preTurns += w.preTurns;
    b.hookDenials += w.hookDenials;
    b.permissionStalls += w.permissionStalls;
    b.wallMs += w.wallMs || 0;
    b.costUSD += w.costUSD || 0;
    if (w.costBasis !== 'exact') b.approximate = true;
    m.set(w.beadId, b);
  }
  return [...m.values()];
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
  const windows = readFiles(expand(args.filter((a) => a !== '--json')));
  if (json) {
    console.log(JSON.stringify(windows, null, 2));
  } else {
    console.log('bead\twindows\thuman\tdenials\tminutes\tcostUSD');
    for (const b of byBead(windows)) {
      console.log([b.beadId, b.windows, b.humanTurns, b.hookDenials, (b.wallMs / 60000).toFixed(1), b.costUSD.toFixed(2) + (b.approximate ? '~' : '')].join('\t'));
    }
  }
}

module.exports = { readSession, readFiles, byBead, isHumanTurn, commandsIn };
