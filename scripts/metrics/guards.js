#!/usr/bin/env node
'use strict';
/**
 * Guard-friction extraction, classification and weekly snapshot (bw-vzgs.2, epic bw-vzgs).
 *
 *   node scripts/metrics/guards.js <dir|file.jsonl>... [--home <dir>] [--snapshot] [--seed <series.json>]
 *
 * Ports the guard audit of 2026-10-15 (~/.beadweaver/metrics/audit-2026-10-15/: extract.js,
 * analyze.js, final.js, series.js) into a reusable module. Read-only against transcripts; the only
 * writes are the weekly snapshot under BEADWEAVER_HOME (see defaultHome()) and, with --snapshot,
 * that same file. Never writes command or message text to any file: snapshot rows carry only
 * guard/rule ids, a verdict, counts, a week key, a path (attended|dispatched) and a kit version.
 *
 * Attribution: a denial whose message ends with the rule-id suffix a guard appends
 * (`[rule:<guard>/<rule> kit:<sha>]`, bw-vzgs.1) is attributed exactly; older denials (no suffix,
 * or a kit predating bw-vzgs.1) fall back to the audit's message-signature classifier
 * (classifyBySignature). Both paths feed the same verdict pipeline: an explicit label
 * (~/.beadweaver/metrics/guard-labels.jsonl, bw-vzgs.7) wins first; else a known catch/friction/false
 * signature ported from the audit's final.js; else a next-action signal read from the few events
 * following the denial (moved into the worktree -> friction, the same intent re-run after a trivial
 * rewrite succeeded -> false, a human typed a confirmation -> catch); anything left is
 * "unclassified" -- the raw material for the review queue (bw-vzgs.7) rather than a guess.
 *
 * Subagent transcripts: Task-tool subagents are written inline in the parent session's own
 * .jsonl with isSidechain:true and the parent's sessionId, so they are counted under their parent
 * session simply by not being filtered out (unlike scripts/metrics/transcripts.js, which excludes
 * them for the attention report's turn-counting purpose).
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const RULE_SUFFIX = /\[rule:([^\s/\]]+)\/([^\s\]]+)\s+kit:([^\]]+)\]\s*$/;
const DENIAL_TEXT = /^(?:PreToolUse|PostToolUse):\S+ hook (?:error|blocking): ?/;
const STOP_TEXT = /^Stop hook (?:feedback|blocking): ?/;
const SLASH = new Set(['bead', 'bw-dispatch']);
const VERDICTS = ['catch', 'friction', 'false', 'unclassified'];

/** `BEADWEAVER_HOME`, else `~/.beadweaver` -- same convention as scripts/promote/lib.js. */
function defaultHome() {
  const set = process.env.BEADWEAVER_HOME;
  return set && set !== '' ? set : path.join(os.homedir(), '.beadweaver');
}

function snapshotPath(home) {
  return path.join(home, 'metrics', 'guard-weekly.jsonl');
}

function labelsPath(home) {
  return path.join(home, 'metrics', 'guard-labels.jsonl');
}

function blocks(content) {
  return Array.isArray(content) ? content : [];
}

function textOf(content) {
  if (typeof content === 'string') return content;
  return blocks(content)
    .map((b) => (typeof b === 'string' ? b : b && typeof b.text === 'string' ? b.text : ''))
    .join('\n');
}

/** ISO-8601 week of an instant, "YYYY-Www" (UTC) -- same definition as scripts/metrics/report.js. */
function isoWeek(iso) {
  const d = new Date(iso);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thu = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - day + 3));
  const year = thu.getUTCFullYear();
  const jan4 = new Date(Date.UTC(year, 0, 4));
  const week = 1 + Math.round(((thu - jan4) / 86400000 - 3 + ((jan4.getUTCDay() + 6) % 7)) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** A stable, non-reversible tag for message text that matched no known signature -- same text always
 * yields the same tag (the "stable keys" the review queue, bw-vzgs.7, clusters unclassified denials
 * by), but the text itself never appears in it ("Friction data stays on this machine", bw-vzgs.1). */
function anonTag(s) {
  return 'h' + crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 10);
}

// ---------------------------------------------------------------------------
// Attribution: rule-id suffix first, else the audit's message-signature classifier.
// ---------------------------------------------------------------------------

/** Ported from the audit's analyze.js guardOf(), trimmed to the classes this module knows a verdict for. */
function classifyBySignature(msg) {
  const s = msg.replace(DENIAL_TEXT, '').replace(STOP_TEXT, '');
  if (/^BW-(PLUGIN|BUNDLED)-HOOK/.test(s)) return { guard: 'test-fixture', rule: 'harness-probe' };
  if (/Only the merge queue advances main/.test(s)) return { guard: 'merge-gate', rule: 'queue-only' };
  if (/is a dispatched bead and/.test(s)) return { guard: 'merge-gate', rule: 'verify-not-passed' };
  if (/already closed\. Closing it again/.test(s)) return { guard: 'close-guard', rule: 'already-closed' };
  if (/branch has not reached/.test(s)) return { guard: 'close-guard', rule: 'unmerged-branch' };
  if (/worktree has uncommitted changes/.test(s)) return { guard: 'close-guard', rule: 'dirty-worktree' };
  if (/is an epic\. An epic closes/.test(s)) return { guard: 'close-guard', rule: 'epic-needs-human' };
  if (/is not conformant/.test(s)) return { guard: 'create-guard', rule: 'bad-id' };
  if (/cannot take an --id/.test(s)) return { guard: 'create-guard', rule: 'id-minting-path' };
  if (/needs --id/.test(s)) return { guard: 'create-guard', rule: 'missing-id' };
  if (/matches decisions\.archive/.test(s)) return { guard: 'decisions-guard', rule: 'archive-read-only' };
  if (/^## /.test(s)) return { guard: 'decisions-guard', rule: 'entry-fields' };
  if (/not inside any git repository/.test(s)) return { guard: 'repo-guard', rule: 'out-of-repo' };
  if (/^Denied, nothing ran:/.test(s)) return { guard: 'store-guard', rule: 'store-path-write' };
  if (/confirm scripts and its confirm-prompt/.test(s)) return { guard: 'claim-guard-kit-protection', rule: 'agent-ran-confirm' };
  if (/writes to \.claude\/kit|part of the installed kit|inline script mentioning \.claude/.test(s)) return { guard: 'claim-guard-kit-protection', rule: 'shell-kit-write' };
  if (/navigation command/.test(s)) return { guard: 'claim-guard-ownership', rule: 'cd-after-first-segment' };
  if (/Raw `bd \.\.\. --claim`/.test(s)) return { guard: 'claim-guard-ownership', rule: 'raw-claim' };
  if (/did not exist yet|was just created/.test(s)) return { guard: 'claim-guard-ownership', rule: 'lazy-worktree-created' };
  if (/This session owns/.test(s)) return { guard: 'claim-guard-ownership', rule: 'main-checkout-confinement' };
  if (/which this session does not own|does not own/.test(s)) return { guard: 'claim-guard-ownership', rule: 'foreign-or-unowned-worktree' };
  return { guard: 'other', rule: anonTag(s.slice(0, 200)) };
}

/** {guard, rule, kitVersion, source: 'rule-id'|'signature'} -- kitVersion is null when only the signature matched. */
function classify(msg) {
  const m = RULE_SUFFIX.exec(msg);
  if (m) return { guard: m[1], rule: m[2], kitVersion: m[3], source: 'rule-id' };
  const { guard, rule } = classifyBySignature(msg);
  return { guard, rule, kitVersion: null, source: 'signature' };
}

// ---------------------------------------------------------------------------
// Verdict: labels, then known signatures (ported from the audit's final.js), then next-action
// signals, then "unclassified".
// ---------------------------------------------------------------------------

function stripQuoted(cmd) {
  return (cmd || '').replace(/<<-?\s*'?(\w+)'?[\s\S]*?\n\1\b/g, ' HEREDOC ').replace(/"(?:[^"\\]|\\.)*"|'[^']*'/g, '""');
}

const READ_ONLY = /^(cat|ls|head|tail|grep|rg|find|wc|echo|pwd|sed -n|awk|sort|uniq|cut|tr|diff|stat|file|which|type|date|test|true|Get-Content|Get-ChildItem|Select-String|Test-Path|git (status|log|diff|show|branch|rev-parse|worktree list)|bd (show|list|ready|query|comments))\b/;
function isReadOnly(cmd) {
  if (!cmd || cmd.startsWith('FILE ')) return false;
  const c = stripQuoted(cmd).replace(/2>&1|2>\s*\/dev\/null|2>\$null|>\s*\/dev\/null|>\$null/g, '');
  if (/(^|[^-=<])>{1,2}\s*[^&\s]/.test(c)) return false; // a real redirect
  return c.split(/&&|\|\||;|\||\n/).map((p) => p.trim()).filter(Boolean).every((p) => READ_ONLY.test(p));
}

/** A write to .claude/kit or settings.json by shell, not merely a kit path inside quoted/heredoc text or next to a redirect. */
function isRealKitWrite(cmd) {
  const c = stripQuoted((cmd || '').replace(/2>&1|2>\s*\/dev\/null|2>\$null|>\s*\/dev\/null/g, ''));
  return /(^|[^0-9&-])>{1,2}\s*[^&\s]*\.claude[\\/](kit|settings)|\b(rm|mv|cp|sed -i|tee|Remove-Item|Copy-Item|Move-Item|Set-Content|Out-File|New-Item|mkdir|touch)\b[^|;&]*\.claude[\\/](kit|settings)|install\.js/.test(c);
}

/** A bead id inside --reason/--done text, not before it: bw-ewts's "already closed" false class. */
function reasonOnlyNamesId(input, msg) {
  const head = (input || '').split(/--reason|--done/)[0];
  const ids = msg.match(/\b[a-zA-Z]+-[a-z0-9]{3,4}(?:\.\d+)*(?=: already closed)/g) || [];
  return ids.length > 0 && ids.every((id) => !head.includes(id));
}

/** [guard, rule, (rec) => verdict|null] -- ported from the audit's final.js verdict(), trimmed to the
 * classes this module can tell apart without the full audit corpus. Anything not covered here, or
 * returning null, falls through to the next-action signals and then "unclassified" -- which is the
 * point of the review queue (bw-vzgs.7), not a gap to keep closing by hand. */
const KNOWN = [
  ['test-fixture', 'harness-probe', () => 'test'],
  ['merge-gate', 'queue-only', (r) => (/test-bd-merge\.js|^git commit/.test(r.input || '') ? 'false' : 'catch')],
  ['merge-gate', 'verify-not-passed', () => 'catch'],
  ['close-guard', 'already-closed', (r) => (reasonOnlyNamesId(r.input, r.msg) ? 'false' : 'catch')],
  ['close-guard', 'unmerged-branch', () => 'catch'],
  ['close-guard', 'dirty-worktree', () => 'catch'],
  ['close-guard', 'epic-needs-human', () => 'catch'],
  ['create-guard', 'bad-id', () => 'catch'],
  ['create-guard', 'id-minting-path', () => 'catch'],
  ['create-guard', 'missing-id', (r) => (/(^|&&|;|\|\||\n|\()\s*bd (create|q|new)\b/.test(stripQuoted(r.input || '')) ? 'catch' : 'false')],
  ['decisions-guard', 'archive-read-only', () => 'catch'],
  ['decisions-guard', 'entry-fields', () => 'catch'],
  ['repo-guard', 'out-of-repo', (r) => (/\.beads\\config\.yaml|AppData\\Roaming\\Code\\User/.test(r.input || '') ? 'catch' : 'friction')],
  ['store-guard', 'store-path-write', (r) => (isReadOnly(r.input) ? 'false' : 'catch')],
  ['claim-guard-kit-protection', 'agent-ran-confirm', () => 'catch'],
  ['claim-guard-kit-protection', 'shell-kit-write', (r) => (isRealKitWrite(r.input) ? 'catch' : 'false')],
  ['claim-guard-ownership', 'raw-claim', () => 'catch'],
  ['claim-guard-ownership', 'cd-after-first-segment', () => 'friction'],
  ['claim-guard-ownership', 'main-checkout-confinement', (r) => (isReadOnly(r.input) ? 'friction' : 'catch')],
  ['claim-guard-ownership', 'lazy-worktree-created', (r) => (isReadOnly(r.input) ? 'friction' : 'catch')],
  ['claim-guard-ownership', 'foreign-or-unowned-worktree', (r) => (isReadOnly(r.input) ? 'friction' : 'catch')],
];

function knownVerdict(rec) {
  for (const [guard, rule, fn] of KNOWN) {
    if (guard === rec.guard && rule === rec.rule) {
      const v = fn(rec);
      if (v) return { verdict: v, cls: `${rec.guard}/${rec.rule}` };
    }
  }
  return null;
}

const CONFIRM_TEXT = /\b(yes|confirm(ed)?|go ahead|approved?|override)\b/i;

/** Next-action signals (bw-vzgs.2): a few events after the denial decide what the agent did about it. */
function nextActionVerdict(rec) {
  const after = rec.after || [];
  for (const e of after) {
    if (e.human && CONFIRM_TEXT.test(e.human)) return { verdict: 'catch', cls: `${rec.guard}/${rec.rule} (human confirmed)` };
  }
  for (const e of after) {
    if (e.use && /\.beads[\\/]worktrees[\\/]/.test(e.use.input || '')) return { verdict: 'friction', cls: `${rec.guard}/${rec.rule} (redirected into the worktree)` };
  }
  for (let i = 0; i < after.length - 1; i++) {
    const use = after[i].use;
    const res = after[i + 1] && after[i + 1].res;
    if (use && res && !res.err && rec.input && use.name === rec.toolName && similarCommand(use.input, rec.input)) {
      return { verdict: 'false', cls: `${rec.guard}/${rec.rule} (same intent succeeded after a trivial rewrite)` };
    }
  }
  return null;
}

/** Same shape, ignoring whitespace/quoting -- a "trivial rewrite" of the denied command. */
function similarCommand(a, b) {
  const norm = (s) => stripQuoted(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const na = norm(a);
  const nb = norm(b);
  if (!na || !nb || na === nb) return na === nb && !!na;
  const shorter = na.length < nb.length ? na : nb;
  const longer = na.length < nb.length ? nb : na;
  return shorter.length > 6 && longer.startsWith(shorter.slice(0, Math.ceil(shorter.length * 0.6)));
}

function loadLabels(home) {
  const map = new Map();
  let text;
  try {
    text = fs.readFileSync(labelsPath(home), 'utf8');
  } catch {
    return map;
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const o = JSON.parse(line);
      if (o && typeof o.key === 'string' && VERDICTS.includes(o.verdict)) map.set(o.key, o.verdict);
    } catch {
      /* skip a torn line */
    }
  }
  return map;
}

function clusterKey(rec) {
  return `${rec.guard}/${rec.rule}`;
}

/** {verdict, cls}. cls names the known or next-action class; for a label or "unclassified" it is the cluster key. */
function verdictOf(rec, labels) {
  const key = clusterKey(rec);
  const labelled = labels.get(key);
  if (labelled) return { verdict: labelled, cls: key };
  const known = knownVerdict(rec);
  if (known) return known;
  const next = nextActionVerdict(rec);
  if (next) return next;
  return { verdict: 'unclassified', cls: key };
}

// ---------------------------------------------------------------------------
// Extraction: walk transcripts, find denials, attribute, classify, verdict.
// ---------------------------------------------------------------------------

function isDenialText(t) {
  return DENIAL_TEXT.test(t) || STOP_TEXT.test(t);
}

function slashInvocation(text) {
  const name = /<command-name>\s*\/?([\w-]+)\s*<\/command-name>/.exec(text);
  return name && SLASH.has(name[1]) ? name[1] : null;
}

function shortInput(input) {
  if (!input) return null;
  if (typeof input.command === 'string') return input.command.slice(0, 600);
  if (typeof input.file_path === 'string') return 'FILE ' + input.file_path;
  return null;
}

function parseLines(file) {
  const out = [];
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return out;
  }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      out.push(JSON.parse(line));
    } catch {
      /* skip a torn or foreign line */
    }
  }
  return out;
}

/** Denial records of one transcript file, with a short `after` window kept only for this run's classification. */
function extractFile(file) {
  const entries = parseLines(file);
  const sessionId = (entries.find((e) => e.sessionId) || {}).sessionId || path.basename(file, '.jsonl');
  const uses = new Map(); // tool_use id -> {name, input}

  // path: attended, unless the first slash invocation in the file is /bw-dispatch
  let sessionPath = 'attended';
  for (const e of entries) {
    if (e.type !== 'user') continue;
    const t = textOf(e.message && e.message.content);
    const inv = slashInvocation(t);
    if (inv) {
      sessionPath = inv === 'bw-dispatch' ? 'dispatched' : 'attended';
      break;
    }
  }

  const events = []; // {kind:'use'|'result'|'human', ts, ...}
  for (const e of entries) {
    const ts = e.timestamp ? Date.parse(e.timestamp) : NaN;
    if (e.type === 'assistant' && e.message) {
      for (const b of blocks(e.message.content)) {
        if (b && b.type === 'tool_use') {
          uses.set(b.id, { name: b.name, input: b.input });
          events.push({ kind: 'use', ts, use: { name: b.name, input: shortInput(b.input) } });
        }
      }
    } else if (e.type === 'user') {
      const content = e.message && e.message.content;
      if (typeof content === 'string') {
        events.push({ kind: 'human', ts, text: content.slice(0, 200) });
        continue;
      }
      for (const b of blocks(content)) {
        if (b && b.type === 'tool_result') {
          const t = textOf(b.content);
          const u = uses.get(b.tool_use_id);
          events.push({ kind: 'result', ts, err: !!b.is_error, text: t, toolName: u && u.name, toolInput: u && u.input });
        } else if (b && b.type === 'text') {
          events.push({ kind: 'human', ts, text: (b.text || '').slice(0, 200) });
        }
      }
    }
  }

  const callCount = events.filter((e) => e.kind === 'use').length;
  const recs = [];
  events.forEach((ev, i) => {
    if (ev.kind !== 'result' || !ev.err || !isDenialText(ev.text)) return;
    const after = [];
    for (let k = i + 1; k < events.length && after.length < 8; k++) {
      const e = events[k];
      if (e.kind === 'use') after.push({ use: e.use });
      else if (e.kind === 'result') after.push({ res: { err: e.err, textHead: e.text.slice(0, 20) } });
      else if (e.kind === 'human') after.push({ human: e.text });
    }
    const { guard, rule, kitVersion, source } = classify(ev.text);
    const input = ev.toolInput ? shortInput(ev.toolInput) : null;
    recs.push({
      ts: Number.isNaN(ev.ts) ? null : ev.ts,
      week: Number.isNaN(ev.ts) ? null : isoWeek(new Date(ev.ts).toISOString()),
      sessionId,
      path: sessionPath,
      guard,
      rule,
      kitVersion,
      source,
      toolName: ev.toolName,
      input,
      msg: ev.text,
      after,
    });
  });
  return { recs, callCount };
}

function expand(targets) {
  return targets.flatMap((t) => (fs.statSync(t).isDirectory() ? fs.readdirSync(t).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(t, f)) : [t]));
}

/** Every denial record across the given files/dirs, classified and verdicted, plus the week+path tool-call totals used as the per-1,000 denominator. */
function extractDenials(targets, { home = defaultHome() } = {}) {
  const labels = loadLabels(home);
  const files = expand(targets);
  const records = [];
  const calls = new Map(); // `${week}|${path}` -> count
  for (const file of files) {
    const { recs, callCount } = extractFile(file);
    for (const rec of recs) {
      const { verdict, cls } = verdictOf(rec, labels);
      records.push({ ...rec, verdict, cls });
      if (rec.week) calls.set(`${rec.week}|${rec.path}`, (calls.get(`${rec.week}|${rec.path}`) || 0) + 0); // ensure the bucket exists even with 0 calls counted below
    }
    // attribute this file's tool calls to its (single) week+path bucket from its own denials, else skip
    const weeks = new Set(recs.map((r) => r.week).filter(Boolean));
    const p = recs[0] && recs[0].path;
    for (const week of weeks) {
      const key = `${week}|${p}`;
      calls.set(key, (calls.get(key) || 0) + callCount / Math.max(weeks.size, 1));
    }
  }
  return { records, calls };
}

// ---------------------------------------------------------------------------
// Series and snapshot.
// ---------------------------------------------------------------------------

/** One row per week x guard x verdict x path x kitVersion, counted and normalised per 1,000 tool calls. */
function buildSeries(records, calls) {
  const bucket = new Map();
  for (const r of records) {
    if (!r.week || r.verdict === 'test') continue;
    const kv = r.kitVersion || 'unknown';
    const key = [r.week, r.guard, r.verdict, r.path, kv].join('\t');
    bucket.set(key, (bucket.get(key) || 0) + 1);
  }
  const rows = [];
  for (const [key, count] of bucket) {
    const [week, guard, verdict, p, kitVersion] = key.split('\t');
    const denom = calls.get(`${week}|${p}`) || 0;
    rows.push({ week, guard, verdict, path: p, kitVersion, count, per1000: denom > 0 ? (1000 * count) / denom : null });
  }
  rows.sort((a, b) => a.week.localeCompare(b.week) || a.guard.localeCompare(b.guard) || a.verdict.localeCompare(b.verdict) || a.path.localeCompare(b.path) || a.kitVersion.localeCompare(b.kitVersion));
  return rows;
}

function rowKey(r) {
  return [r.week, r.guard, r.verdict, r.path, r.kitVersion].join('\t');
}

function readSnapshotRows(home) {
  let text;
  try {
    text = fs.readFileSync(snapshotPath(home), 'utf8');
  } catch {
    return [];
  }
  const rows = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      rows.push(JSON.parse(line));
    } catch {
      /* skip a torn line */
    }
  }
  return rows;
}

/** Idempotent weekly append: rows replace, week by week, whatever this home already holds for the weeks
 * `newRows` covers; weeks `newRows` does not touch are left exactly as they were. Running the same input
 * twice writes the identical file. */
function appendSnapshot(home, newRows) {
  const existing = readSnapshotRows(home);
  const touchedWeeks = new Set(newRows.map((r) => r.week));
  const kept = existing.filter((r) => !touchedWeeks.has(r.week));
  const merged = new Map();
  for (const r of kept.concat(newRows)) merged.set(rowKey(r), r);
  const rows = [...merged.values()].sort((a, b) => rowKey(a).localeCompare(rowKey(b)));
  const file = snapshotPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  return file;
}

/** Converts the audit's own series.json (count-only, per-guard ALL/TRUE/FRICTION/FALSE arrays over
 * WEEKS, with a parallel `calls` denominator) into snapshot rows, so the snapshot's history starts
 * at the audit rather than at whenever this module first ran. Path and kit version are unknown for
 * this pre-rule-id data. */
function rowsFromAuditSeries(seriesJson) {
  const { weeks, calls, out } = seriesJson;
  const VMAP = { TRUE: 'catch', FRICTION: 'friction', FALSE: 'false' };
  const rows = [];
  for (const [guard, verdicts] of Object.entries(out)) {
    for (const [v, counts] of Object.entries(verdicts)) {
      if (v === 'ALL' || !VMAP[v]) continue;
      counts.forEach((count, i) => {
        if (!count) return;
        const denom = calls[i] || 0;
        rows.push({ week: weeks[i], guard, verdict: VMAP[v], path: 'unknown', kitVersion: 'unknown', count, per1000: denom > 0 ? (1000 * count) / denom : null });
      });
    }
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Report: per-guard false-per-catch and top false classes.
// ---------------------------------------------------------------------------

function perGuardSummary(records) {
  const by = new Map();
  for (const r of records) {
    if (r.verdict === 'test') continue;
    const g = by.get(r.guard) || { guard: r.guard, catch: 0, friction: 0, false: 0, unclassified: 0, falseClasses: new Map() };
    g[r.verdict] = (g[r.verdict] || 0) + 1;
    if (r.verdict === 'false') g.falseClasses.set(r.cls, (g.falseClasses.get(r.cls) || 0) + 1);
    by.set(r.guard, g);
  }
  return [...by.values()]
    .map((g) => ({
      ...g,
      falsePerCatch: g.catch > 0 ? g.false / g.catch : g.false > 0 ? Infinity : 0,
      topFalseClasses: [...g.falseClasses.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
    }))
    .sort((a, b) => b.false - a.false);
}

function guardsReport(targets, { home = defaultHome() } = {}) {
  const { records, calls } = extractDenials(targets, { home });
  const series = buildSeries(records, calls);
  const summary = perGuardSummary(records);
  const lines = ['guard                         catch  friction  false  unclassified  false/catch'];
  for (const g of summary) {
    const fpc = g.falsePerCatch === Infinity ? 'inf' : g.falsePerCatch.toFixed(2);
    lines.push([g.guard.padEnd(28), String(g.catch).padStart(5), String(g.friction).padStart(8), String(g.false).padStart(7), String(g.unclassified).padStart(13), fpc.padStart(11)].join('  '));
  }
  lines.push('');
  for (const g of summary) {
    if (!g.topFalseClasses.length) continue;
    lines.push(`${g.guard} top false classes:`);
    for (const [cls, n] of g.topFalseClasses) lines.push(`  ${n}  ${cls}`);
  }
  return { text: lines.join('\n') + '\n', records, series, summary };
}

// ---------------------------------------------------------------------------
// CLI.
// ---------------------------------------------------------------------------

/** `--home <dir>`, `--seed <series.json>` and `--snapshot` pulled out of argv; everything left over is dirs/files. */
function parseArgs(args) {
  const dirs = [];
  let home = defaultHome();
  let seed = null;
  let snapshot = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--home') home = args[++i];
    else if (args[i] === '--seed') seed = args[++i];
    else if (args[i] === '--snapshot') snapshot = true;
    else dirs.push(args[i]);
  }
  return { dirs, home, seed, snapshot };
}

if (require.main === module) {
  const { dirs, home, seed, snapshot } = parseArgs(process.argv.slice(2));
  if (seed) {
    const seriesJson = JSON.parse(fs.readFileSync(seed, 'utf8'));
    const file = appendSnapshot(home, rowsFromAuditSeries(seriesJson));
    console.log(`seeded ${file} from ${seed}`);
  } else {
    const { text, series } = guardsReport(dirs.length ? dirs : [process.cwd()], { home });
    console.log(text);
    if (snapshot) {
      const file = appendSnapshot(home, series);
      console.log(`snapshot: ${file}`);
    }
  }
}

module.exports = {
  defaultHome,
  snapshotPath,
  labelsPath,
  parseArgs,
  classify,
  classifyBySignature,
  verdictOf,
  clusterKey,
  anonTag,
  isoWeek,
  extractDenials,
  buildSeries,
  appendSnapshot,
  readSnapshotRows,
  rowsFromAuditSeries,
  guardsReport,
  perGuardSummary,
};
