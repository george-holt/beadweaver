'use strict';
// bw-encf: context size per API call by session kind, and what fills it, from Claude transcripts
// (top-level sessions and their subagents) since 2026-10-15. Run with no arguments.
//
// Context of a call = input + cache creation + cache read tokens from its usage (deduped by
// message id). Attribution: every piece of content (prompt, attachment, tool result, the
// assistant's own output) is measured in characters and stays in context for every later call
// until a compaction; its cost is chars x calls ("char-calls"). Chars convert to tokens with one
// ratio fitted on the growth of measured context after each session's first call, so the
// breakdown sums to roughly the measured cache-read volume (the fit is printed).
const fs = require('fs'), path = require('path'), os = require('os');
const SINCE = Date.parse(process.env.SINCE || '2026-10-15T00:00:00Z');
const root = path.join(os.homedir(), '.claude', 'projects');
const dirs = fs.readdirSync(root).filter((d) => /^[Cc]--Users-Georg-source-beadweaver/.test(d));
const files = [];
for (const d of dirs) {
  for (const f of fs.readdirSync(path.join(root, d))) {
    const p = path.join(root, d, f);
    if (f.endsWith('.jsonl')) files.push({ p, sub: false });
    else if (fs.statSync(p).isDirectory() && fs.existsSync(path.join(p, 'subagents'))) {
      for (const g of fs.readdirSync(path.join(p, 'subagents'))) if (g.endsWith('.jsonl')) files.push({ p: path.join(p, 'subagents', g), sub: true });
    }
  }
}

const IMAGE_CHARS = 6000; // an image block counts as ~1.5k tokens
const txt = (c) => typeof c === 'string' ? c.length : Array.isArray(c) ? c.reduce((a, b) => a + (!b ? 0 : b.type === 'image' ? IMAGE_CHARS : typeof b.text === 'string' ? b.text.length : JSON.stringify(b).length), 0) : 0;

function bashClass(cmd) {
  const c = String(cmd);
  if (/\bbd\s+prime\b/.test(c)) return 'bd prime';
  if (/\bbd\s+(show|list|ready|search|memories|query)\b/.test(c)) return 'bd read';
  if (/\bbd\b/.test(c)) return 'bd other';
  if (/npm\s+(run\s+)?test|test:|node\s+--test|run-integration|demo:/.test(c)) return 'tests';
  if (/npm\s+run\s+compile|tsc\b|esbuild/.test(c)) return 'compile';
  if (/\bgit\s+(diff|show|log)\b/.test(c)) return 'git diff/show/log';
  if (/\bgit\b/.test(c)) return 'git other';
  if (/\bgh\b/.test(c)) return 'gh';
  if (/handoff\.js|bd-submit|bw-phase|kit[\\/]hooks|kit[\\/]scripts/.test(c)) return 'kit/handoff scripts';
  if (/^\s*(cat|head|tail|sed|grep|rg|ls|find|type|Get-Content|Select-String|wc)\b/.test(c)) return 'shell read';
  if (/^\s*node\b/.test(c)) return 'node script';
  return 'other';
}
function attChars(a) {
  switch (a.type) {
    case 'hook_additional_context': return { cat: `hook:${a.hookEvent || '?'}${a.hookEvent === 'SessionStart' ? ' (bd prime)' : ''}`, n: [].concat(a.content || []).reduce((s, x) => s + (typeof x === 'string' ? x : JSON.stringify(x)).length, 0) };
    case 'hook_success': return { cat: `hook:${a.hookEvent || '?'}`, n: (a.content || '').length };
    case 'hook_blocking_error': case 'hook_non_blocking_error': case 'hook_cancelled': return { cat: `hook error:${a.hookEvent || '?'}`, n: (a.stderr || a.blockingError && JSON.stringify(a.blockingError) || '').length };
    case 'instructions': return { cat: 'CLAUDE.md + memory', n: (a.files || []).reduce((s, f) => s + (f.content || '').length, 0) };
    case 'skill_listing': return { cat: 'skill listing', n: (a.content || '').length };
    case 'deferred_tools_delta': case 'agent_listing_delta': case 'mcp_instructions_delta': return { cat: 'tool/agent/mcp listings', n: JSON.stringify(a).length };
    case 'total_tokens_reminder': case 'silent_turn_reminder': return { cat: 'reminders', n: (a.text || '').length };
    case 'queued_command': return { cat: 'task notifications', n: (a.prompt || '').length };
    case 'invoked_skills': return { cat: 'skill bodies (re-injected)', n: (a.skills || []).reduce((s, k) => s + (k.content || '').length, 0) };
    case 'prompt_snapshot': case 'deferred_tools_record': case 'credential_org': case 'command_permissions': case 'auto_mode': case 'remote_session_change': return null;
    default: return { cat: 'other attachments', n: JSON.stringify(a).length };
  }
}

const seenId = new Set();
const sessions = [];
for (const { p, sub } of files) {
  let lines; try { lines = fs.readFileSync(p, 'utf8').split('\n'); } catch { continue; }
  // events: one per tool result or assistant call, with the call index from which it is in context
  // and its compaction epoch, so its own token-calls can be counted later.
  const S = { p, sub, kind: null, calls: [], events: [], used: {}, shape: null };
  const cur = {}; const toolCat = new Map(); const toolMeta = new Map(); let lastId = null; let otok = 0; let epoch = 0;
  const add = (cat, n) => { if (n > 0) cur[cat] = (cur[cat] || 0) + n; };
  for (const line of lines) {
    if (!line.trim()) continue; let e; try { e = JSON.parse(line); } catch { continue; }
    if (e.type === 'api-request-shape' && !S.shape && e.shape) S.shape = { system: (e.shape.system || []).reduce((a, s) => a + (s.text || '').length, 0), tools: Object.fromEntries((e.shape.tools || []).map((t) => [t.name, JSON.stringify(t).length])) };
    if (e.type === 'system' && e.subtype === 'compact_boundary') { for (const k of Object.keys(cur)) delete cur[k]; otok = 0; epoch++; continue; }
    if (e.type === 'attachment' && e.attachment) { const r = attChars(e.attachment); if (r) add(r.cat, r.n); continue; }
    const c = e.message && e.message.content;
    if (e.type === 'user') {
      if (typeof c === 'string') {
        if (!S.kind && !e.isMeta) { const m = /<command-name>\/?([^<]+)<\/command-name>/.exec(c); S.kind = sub ? 'subagent' : m ? m[1].replace(/^beadweaver-kit:/, '') : 'interactive'; }
        add(e.isCompactSummary ? 'compaction summary' : /<command-name>/.test(c) || e.isMeta ? 'launch prompt / skill body' : 'human messages', c.length);
      } else if (Array.isArray(c)) {
        for (const b of c) {
          if (!b) continue;
          if (b.type === 'tool_result') {
            const cat = toolCat.get(b.tool_use_id) || 'tool result:?', n = txt(b.content);
            add(cat, n);
            S.events.push({ kind: 'result', cat, chars: n, at: S.calls.length, epoch, ...(toolMeta.get(b.tool_use_id) || {}) });
          }
          else if (b.type === 'text') { if (!S.kind && !e.isMeta) S.kind = sub ? 'subagent' : /<command-name>\/?([^<]+)/.test(b.text) ? /<command-name>\/?([^<]+)/.exec(b.text)[1].replace(/^beadweaver-kit:/, '') : 'interactive'; add(e.isMeta || /<command-name>/.test(b.text) ? 'launch prompt / skill body' : 'human messages', b.text.length); }
          else add('other user blocks', txt([b]));
        }
      }
      continue;
    }
    if (e.type !== 'assistant' || !e.message || !e.message.usage || e.message.model === '<synthetic>') continue;
    const id = e.message.id;
    // Each streamed block is its own entry with the same id: usage counts once, on the first one,
    // and is recorded before this call's own output joins the context.
    if (id !== lastId) {
      lastId = id;
      const ts = Date.parse(e.timestamp);
      if (!(id && seenId.has(id)) && ts >= SINCE) {
        if (id) seenId.add(id);
        const u = e.message.usage;
        const ctx = (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
        S.calls.push({ ts, ctx, cr: u.cache_read_input_tokens || 0, cc: u.cache_creation_input_tokens || 0, out: u.output_tokens || 0, model: e.message.model, chars: { ...cur }, otok, epoch });
        S.events.push({ kind: 'output', tok: u.output_tokens || 0, vis: 0, at: S.calls.length, epoch });
      } else if (id) seenId.add(id);
      otok += e.message.usage.output_tokens || 0;
    }
    const outEv = S.events.length && S.events[S.events.length - 1].kind === 'output' ? S.events[S.events.length - 1] : null;
    for (const b of c || []) {
      const vis = b.type === 'text' ? b.text.length : b.type === 'thinking' ? (b.thinking || '').length : b.type === 'tool_use' ? JSON.stringify(b.input || {}).length : 0;
      add('assistant output', vis); if (outEv) outEv.vis += vis;
      if (b.type === 'tool_use') {
        const inp = b.input || {};
        S.used[b.name] = (S.used[b.name] || 0) + 1;
        toolMeta.set(b.id, { tool: b.name, file: b.name === 'Read' ? String(inp.file_path || '').toLowerCase().replace(/\\/g, '/').replace(/^.*\.beads\/worktrees\/[^/]+\//, '') : null, ranged: b.name === 'Read' && (inp.offset != null || inp.limit != null) });
        let cat = `tool result:${b.name}`;
        if ((b.name === 'Bash' || b.name === 'PowerShell')) cat = `tool result:shell ${bashClass(inp.command)}`;
        else if (b.name === 'Read') cat = `tool result:Read ${/[\\/]\.claude[\\/]projects[\\/]|tool-results|tasks[\\/].*\.output/i.test(inp.file_path || '') ? 'persisted output' : /docs[\\/]/.test(inp.file_path || '') ? 'docs' : /test/i.test(inp.file_path || '') ? 'tests' : 'source'}`;
        toolCat.set(b.id, cat);
      }
    }
  }
  if (S.calls.length) { S.kind = S.kind || (sub ? 'subagent' : 'interactive'); sessions.push(S); }
}

// Fit tokens per char on growth after each session's first call (least squares through the origin).
// Thinking text is not in transcripts (only its output tokens are), so two models are fitted:
// A: earlier output tokens (thinking included) stay in context, other content is chars x ratio;
// B: only visible assistant chars stay (thinking dropped), everything is chars x ratio.
// The one with the lower median error is used.
const sum = (o, skip) => Object.entries(o).reduce((a, [c, n]) => a + (c === skip ? 0 : n), 0);
function fit(model) {
  let sxy = 0, sxx = 0; const xy = (S, c) => {
    const P = S.calls[0].ctx, c0 = S.calls[0];
    const dx = model === 'A' ? sum(c.chars, 'assistant output') - sum(c0.chars, 'assistant output') : sum(c.chars) - sum(c0.chars);
    const dy = c.ctx - P - (model === 'A' ? c.otok - c0.otok : 0);
    return { P, dx, dy };
  };
  for (const S of sessions) for (const c of S.calls.slice(1)) { const { dx, dy } = xy(S, c); if (dx > 0) { sxy += dx * dy; sxx += dx * dx; } }
  const r = sxy / sxx; const errs = [];
  for (const S of sessions) for (const c of S.calls.slice(1)) { const { dx, dy } = xy(S, c); errs.push(Math.abs(dx * r - dy) / c.ctx); }
  return { model, r, errs };
}
const fits = [fit('A'), fit('B')];
const q = (a, p) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * (s.length - 1) + 0.5))]; };
const best = fits.sort((x, y) => q(x.errs, 0.5) - q(y.errs, 0.5))[0];
const tokPerChar = best.r;

const f = (n) => Math.round(n).toLocaleString('en-US');
const k = (n) => `${(n / 1000).toFixed(0)} k`;
const kindOf = (S) => S.sub ? 'subagent' : /^bw-dispatch$/.test(S.kind) ? 'dispatched (/bw-dispatch)' : /^bead$/.test(S.kind) ? 'manual (/bead)' : S.kind === 'interactive' ? 'interactive (no command)' : 'other command';
const allCalls = sessions.flatMap((S) => S.calls);
const days = allCalls.map((c) => c.ts); const nDays = (Math.max(...days) - Math.min(...days)) / 864e5; const wk = 7 / nDays;
const totCtx = allCalls.reduce((a, c) => a + c.ctx, 0), totCr = allCalls.reduce((a, c) => a + c.cr, 0), totOut = allCalls.reduce((a, c) => a + c.out, 0), totCc = allCalls.reduce((a, c) => a + c.cc, 0);
console.log(`window ${new Date(Math.min(...days)).toISOString().slice(0, 16)}..${new Date(Math.max(...days)).toISOString().slice(0, 16)} (${nDays.toFixed(1)} days) sessions=${sessions.length} calls=${allCalls.length} files=${files.length}`);
console.log(`totals: context ${f(totCtx)} cacheRead ${f(totCr)} cacheCreate ${f(totCc)} output ${f(totOut)}  (cacheRead/output = ${(totCr / totOut).toFixed(0)}x)`);
for (const F of fits) console.log(`fit ${F.model}${F === best ? ' (used)' : ''}: ${(1 / F.r).toFixed(2)} chars/token; error as share of context: median ${(100 * q(F.errs, 0.5)).toFixed(1)}%, p90 ${(100 * q(F.errs, 0.9)).toFixed(1)}% (n=${F.errs.length})`);

console.log('\n## Context per call by session kind\n\n| kind | sessions | calls | median | p90 | first-call median | calls/session median | share of context volume |\n|-|-|-|-|-|-|-|-|');
const kinds = ['dispatched (/bw-dispatch)', 'manual (/bead)', 'interactive (no command)', 'other command', 'subagent'];
for (const kd of [...kinds, 'ALL']) {
  const Ss = sessions.filter((S) => kd === 'ALL' || kindOf(S) === kd); if (!Ss.length) continue;
  const cs = Ss.flatMap((S) => S.calls.map((c) => c.ctx));
  console.log(`| ${kd} | ${Ss.length} | ${f(cs.length)} | ${k(q(cs, 0.5))} | ${k(q(cs, 0.9))} | ${k(q(Ss.map((S) => S.calls[0].ctx), 0.5))} | ${q(Ss.map((S) => S.calls.length), 0.5)} | ${(100 * cs.reduce((a, b) => a + b, 0) / totCtx).toFixed(0)}% |`);
}
const other = {}; for (const S of sessions) if (kindOf(S) === 'other command') other[S.kind] = (other[S.kind] || 0) + 1;
console.log('\nother commands:', JSON.stringify(other));

// Attribution: each call's context = first-call prefix + growth. The prefix splits into the
// categories present before the first call and a residual (system prompt + tool schemas, which
// the transcript does not carry as text); growth by category.
const tokOf = (c, cat) => cat === 'assistant output' && best.model === 'A' ? c.otok : (c.chars[cat] || 0) * tokPerChar;
const startTok = (S, cat) => tokOf(S.calls[0], cat);
const catsOf = (c) => new Set([...Object.keys(c.chars), 'assistant output']);
const sysTools = (S) => Math.max(0, S.calls[0].ctx - [...catsOf(S.calls[0])].reduce((a, cat) => a + startTok(S, cat), 0));
const cc = {};
const bump = (cat, v) => { if (v > 0) cc[cat] = (cc[cat] || 0) + v; };
for (const S of sessions) {
  const st = sysTools(S);
  for (const c of S.calls) {
    bump('[start] system prompt + tool schemas (residual)', st);
    for (const cat of catsOf(c)) {
      const v = tokOf(c, cat), pre = Math.min(v, startTok(S, cat));
      bump(`[start] ${cat}`, pre); bump(cat, v - pre);
    }
  }
}
const modeled = Object.values(cc).reduce((a, b) => a + b, 0);
console.log(`\n## Contributors (token-calls: tokens x calls they stay in context)\n\nmodeled ${f(modeled)} vs measured context ${f(totCtx)} (${(100 * modeled / totCtx).toFixed(0)}%)\n\n| contributor | token-calls (window) | share of measured context | per week |\n|-|-|-|-|`);
for (const [cat, v] of Object.entries(cc).sort((a, b) => b[1] - a[1]).slice(0, 40)) console.log(`| ${cat} | ${f(v)} | ${(100 * v / totCtx).toFixed(1)}% | ${f(v * wk)} |`);

// Per-kind view of the biggest contributors.
console.log('\n## Prefix (first call) composition by kind, median tokens\n\n| kind | first call | system+tools | CLAUDE.md+memory | bd prime hook | skill listing | listings | launch prompt |\n|-|-|-|-|-|-|-|-|');
for (const kd of kinds) {
  const Ss = sessions.filter((S) => kindOf(S) === kd); if (!Ss.length) continue;
  const g = (cat) => k(q(Ss.map((S) => startTok(S, cat)), 0.5));
  console.log(`| ${kd} | ${k(q(Ss.map((S) => S.calls[0].ctx), 0.5))} | ${k(q(Ss.map(sysTools), 0.5))} | ${g('CLAUDE.md + memory')} | ${g('hook:SessionStart (bd prime)')} | ${g('skill listing')} | ${g('tool/agent/mcp listings')} | ${g('launch prompt / skill body')} |`);
}

// Largest single tool results: how much of tool-result cost comes from the biggest few percent.
const big = []; for (const S of sessions) { let prev = {}; for (const c of S.calls) { for (const [cat, n] of Object.entries(c.chars)) if (cat.startsWith('tool result') && n - (prev[cat] || 0) > 0) big.push(n - (prev[cat] || 0)); prev = c.chars; } }
const bigS = big.sort((a, b) => b - a); const tot = bigS.reduce((a, b) => a + b, 0);
console.log(`\ntool-result growth steps: n=${bigS.length} median ${f(q(bigS, 0.5) * tokPerChar)} tok, p90 ${f(q(bigS, 0.9) * tokPerChar)} tok, p99 ${f(q(bigS, 0.99) * tokPerChar)} tok; steps over 5k tokens carry ${(100 * bigS.filter((n) => n * tokPerChar > 5000).reduce((a, b) => a + b, 0) / tot).toFixed(0)}% of tool-result chars`);
const models = {}; for (const c of allCalls) models[c.model] = (models[c.model] || 0) + 1;
console.log('models:', JSON.stringify(models));

// Per-event token-calls: an event's tokens x the calls of its session and epoch from `at` on.
const remaining = (S, ev) => { let n = 0; for (let i = ev.at; i < S.calls.length; i++) if (S.calls[i].epoch === ev.epoch) n++; else if (S.calls[i].epoch > ev.epoch) break; return n; };
for (const S of sessions) for (const ev of S.events) ev.rem = remaining(S, ev);
const pct = (v) => `${(100 * v / totCtx).toFixed(1)}%`;
const D = sessions.filter((S) => kindOf(S) === 'dispatched (/bw-dispatch)');

// 1. Thinking kept in context: output tokens beyond the visible text and tool calls.
let outTC = 0, hidTC = 0, hidTok = 0, allOut = 0;
for (const S of sessions) for (const ev of S.events) if (ev.kind === 'output') { const h = Math.max(0, ev.tok - ev.vis * tokPerChar); outTC += ev.tok * ev.rem; hidTC += h * ev.rem; hidTok += h; allOut += ev.tok; }
console.log(`\n## Thinking\n\nassistant output token-calls ${f(outTC)} (${pct(outTC)}); of which not visible in the transcript (thinking) ${f(hidTC)} (${pct(hidTC)}); thinking is ${(100 * hidTok / allOut).toFixed(0)}% of output tokens`);
const byModel = {}; for (const S of sessions) for (const ev of S.events) if (ev.kind === 'output') { const m = (S.calls[ev.at - 1] || {}).model; const o = byModel[m] = byModel[m] || { tok: 0, hid: 0, n: 0 }; o.tok += ev.tok; o.hid += Math.max(0, ev.tok - ev.vis * tokPerChar); o.n++; }
for (const [m, o] of Object.entries(byModel)) console.log(`  ${m}: calls ${o.n}, output/call ${f(o.tok / o.n)}, thinking share ${(100 * o.hid / o.tok).toFixed(0)}%`);

// 2. Tool schemas: chars per token of the prefix residual, then the schemas dispatched sessions never call.
const ratios = sessions.filter((S) => S.shape && sysTools(S) > 0).map((S) => (S.shape.system + Object.values(S.shape.tools).reduce((a, b) => a + b, 0)) / sysTools(S));
const pr = q(ratios, 0.5);
console.log(`\n## Tool schemas (prefix chars/token median ${pr.toFixed(2)}, n=${ratios.length})\n\n| tool | schema tokens (median) | dispatched sessions that call it | token-calls in dispatched sessions | share of all context |\n|-|-|-|-|-|`);
const toolStats = {};
for (const S of D) if (S.shape) for (const [t, n] of Object.entries(S.shape.tools)) { const o = toolStats[t] = toolStats[t] || { sizes: [], users: 0, sessions: 0, tc: 0 }; o.sizes.push(n / pr); o.sessions++; if (S.used[t]) o.users++; o.tc += (n / pr) * S.calls.length; }
let unusedTC = 0;
for (const [t, o] of Object.entries(toolStats).sort((a, b) => b[1].tc - a[1].tc)) {
  console.log(`| ${t} | ${f(q(o.sizes, 0.5))} | ${o.users}/${o.sessions} | ${f(o.tc)} | ${pct(o.tc)} |`);
  if (o.users / o.sessions < 0.02) unusedTC += o.tc;
}
console.log(`\nschemas called in <2% of dispatched sessions: ${f(unusedTC)} token-calls (${pct(unusedTC)})`);
const sysTC = D.filter((S) => S.shape).reduce((a, S) => a + (S.shape.system / pr) * S.calls.length, 0);
console.log(`system prompt text in dispatched sessions: ${f(sysTC)} token-calls (${pct(sysTC)}); median ${f(q(D.filter((S) => S.shape).map((S) => S.shape.system / pr), 0.5))} tokens`);

// 3. Reads: whole files, re-reads of a file already read in the same context, large results.
const reads = sessions.flatMap((S) => S.events.filter((ev) => ev.kind === 'result' && ev.tool === 'Read').map((ev) => ({ ...ev, S })));
const rTC = (ev) => ev.chars * tokPerChar * ev.rem;
const sumTC = (a) => a.reduce((s, ev) => s + rTC(ev), 0);
const seen = new Map(); const reread = [];
for (const ev of reads) { const key = `${ev.S.p}|${ev.epoch}|${ev.file}`; if (seen.has(key)) reread.push(ev); seen.set(key, true); }
const full = reads.filter((ev) => !ev.ranged), bigFull = reads.filter((ev) => !ev.ranged && ev.chars * tokPerChar > 5000);
console.log(`\n## Reads\n\nall Read results: n=${reads.length}, ${f(sumTC(reads))} token-calls (${pct(sumTC(reads))}); median result ${f(q(reads.map((ev) => ev.chars * tokPerChar), 0.5))} tok`);
console.log(`whole-file reads (no offset/limit): n=${full.length}, ${pct(sumTC(full))}; over 5k tokens: n=${bigFull.length}, ${pct(sumTC(bigFull))}`);
console.log(`re-reads of a file already read in the same context: n=${reread.length}, ${pct(sumTC(reread))}`);
const byFile = {}; for (const ev of reads) byFile[ev.file] = (byFile[ev.file] || 0) + rTC(ev);
console.log('top files by token-calls:'); for (const [fl, v] of Object.entries(byFile).sort((a, b) => b[1] - a[1]).slice(0, 15)) console.log(`  ${pct(v)} ${fl}`);

// 4. Where in a session the volume sits: calls bucketed by index in dispatched sessions.
console.log('\n## Dispatched sessions: context volume by call index\n\n| calls | share of dispatched calls | share of dispatched context volume | median context |\n|-|-|-|-|');
const dc = D.flatMap((S) => S.calls.map((c, i) => ({ i, ctx: c.ctx }))); const dTot = dc.reduce((a, c) => a + c.ctx, 0);
for (const [lo, hi] of [[0, 25], [25, 50], [50, 100], [100, 200], [200, 1e9]]) { const b = dc.filter((c) => c.i >= lo && c.i < hi); console.log(`| ${lo}-${hi === 1e9 ? '' : hi - 1} | ${(100 * b.length / dc.length).toFixed(0)}% | ${(100 * b.reduce((a, c) => a + c.ctx, 0) / dTot).toFixed(0)}% | ${k(q(b.map((c) => c.ctx), 0.5))} |`); }
const cost = (o) => o.out * 5 + o.inp + o.cc * 1.25 + o.cr * 0.1;
const tIn = allCalls.reduce((a, c) => a + c.ctx - c.cr - c.cc, 0);
const w = cost({ out: totOut, inp: tIn, cc: totCc, cr: totCr });
console.log(`\nprice-weighted (input-equivalent; output 5x, cache write 1.25x, cache read 0.1x): total ${f(w)}, cache read ${(100 * totCr * 0.1 / w).toFixed(0)}%, cache write ${(100 * totCc * 1.25 / w).toFixed(0)}%, output ${(100 * totOut * 5 / w).toFixed(0)}%, input ${(100 * tIn / w).toFixed(1)}%`);
