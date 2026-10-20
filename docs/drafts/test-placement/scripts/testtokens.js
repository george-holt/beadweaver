'use strict';
// bw-fgxs: tokens spent in test episodes (a test command plus the turns that only rerun it or read
// its output), by tier and outcome, from Claude transcripts since 2026-10-15. Run with no arguments.
const fs = require('fs'), path = require('path'), os = require('os');
const SINCE = Date.parse('2026-10-15T00:00:00Z');
const root = path.join(os.homedir(), '.claude', 'projects');
const dirs = fs.readdirSync(root).filter((d) => /^[Cc]--Users-Georg-source-beadweaver/.test(d));
const files = [];
for (const d of dirs) for (const f of fs.readdirSync(path.join(root, d))) if (f.endsWith('.jsonl')) files.push(path.join(root, d, f));

function tierOf(cmd) {
  const c = cmd.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/'[^']*'/g, "''");
  if (/^\s*(git|bd|echo|grep|rg|cat|gh)\b/.test(c)) return null;
  if (/npm run demo:(?!setup|tts-setup|narrate)|npm run test:e2e/.test(c)) return 'e2e';
  if (/test:integration|run-integration\.js/.test(c) || (/BW_TEST_GREP/.test(cmd) && /integration/.test(cmd))) return 'integration';
  if (/test:kit|kit[\\/]test[\\/]/.test(c)) return 'kit';
  if (/test:scripts|run-script-tests|node\s+--test/.test(c)) return 'script';
  if (/test:linux/.test(c)) return 'linux';
  if (/npm\s+run\s+test:coverage|npm\s+test(\s|$|&|;|\|)|npm\s+run\s+test(\s|$|&|;)|test:all|out[\\/]test[\\/]runTest\.js/.test(c)) return 'unit';
  return null;
}
const EDIT = new Set(['Edit', 'Write', 'NotebookEdit']);
const isShell = (t) => (t.name === 'Bash' || t.name === 'PowerShell') && t.input && typeof t.input.command === 'string';
function isTestish(t) {
  const inp = t.input || {};
  if (['TaskOutput', 'BashOutput', 'Monitor', 'Sleep'].includes(t.name)) return true;
  if (['Read', 'Grep', 'Glob'].includes(t.name)) return /test|\.output|[\\/]tasks[\\/]|results/i.test(String(inp.file_path || inp.path || inp.pattern || ''));
  if (isShell(t)) {
    if (tierOf(inp.command)) return true;
    return /^\s*(tail|cat|head|grep|rg|sed|type|Get-Content|ls|wc|sleep|Start-Sleep|Select-String)\b/.test(inp.command) && /log|test|\.output|results/i.test(inp.command);
  }
  return false;
}
const txt = (c) => typeof c === 'string' ? c : Array.isArray(c) ? c.map((b) => (b && b.text) || '').join('\n') : '';
function failedText(t, isErr) {
  if (isErr) return true;
  if (/Exit code [1-9]/.test(t)) return true;
  const m = /(\d+)\s+failing/.exec(t); if (m && +m[1] > 0) return true;
  if (/npm ERR!/.test(t)) return true;
  return false;
}
const seenId = new Set();
const fileData = [];
for (const f of files) {
  let first = Infinity; const ents = [];
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    if (!line.trim()) continue; let e; try { e = JSON.parse(line); } catch { continue; }
    ents.push(e); const ts = Date.parse(e.timestamp); if (ts < first) first = ts;
  }
  fileData.push({ f, first, ents });
}
fileData.sort((a, b) => a.first - b.first);
const totals = { output: 0, uncached: 0, cacheRead: 0, turns: 0 };
const allTurns = []; const sessions = []; const days = []; let transcripts = 0;
for (const { f, ents } of fileData) {
  const results = new Map(), notes = new Map(); const msgs = []; const byId = new Map();
  for (const e of ents) {
    const c = e.message && e.message.content;
    if (e.type === 'user' && Array.isArray(c)) for (const b of c) if (b && b.type === 'tool_result') results.set(b.tool_use_id, { err: !!b.is_error, text: txt(b.content) });
    const s = typeof c === 'string' ? c : (e.type === 'queue-operation' ? e.content : txt(c));
    if (typeof s === 'string' && s.includes('<task-notification>')) {
      const g = (r) => (r.exec(s) || [])[1];
      const tu = g(/<tool-use-id>([^<]+)</);
      if (tu) notes.set(tu, { status: g(/<status>([^<]+)</), exit: g(/exit code (-?\d+)/) });
    }
    if (e.type !== 'assistant' || !e.message || !e.message.usage || e.message.model === '<synthetic>') continue;
    const ts = Date.parse(e.timestamp); if (!(ts >= SINCE)) continue;
    const id = e.message.id;
    if (byId.has(id)) { const m = byId.get(id); for (const b of e.message.content || []) if (b.type === 'tool_use') m.tools.push(b); continue; }
    if (id && seenId.has(id)) continue;
    if (id) seenId.add(id);
    const u = e.message.usage;
    const m = { id, ts, side: !!e.isSidechain, out: u.output_tokens || 0, unc: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), cr: u.cache_read_input_tokens || 0, tools: (e.message.content || []).filter((b) => b.type === 'tool_use') };
    byId.set(id, m); msgs.push(m);
    totals.output += m.out; totals.uncached += m.unc; totals.cacheRead += m.cr; totals.turns++; days.push(ts); allTurns.push(m);
  }
  if (msgs.length) transcripts++;
  sessions.push({ f, msgs: msgs.filter((m) => !m.side), results, notes });
}
const med = (a) => { if (!a.length) return 0; const s = [...a].sort((x, y) => x - y); const n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const mOut = med(allTurns.map((m) => m.out)), mUnc = med(allTurns.map((m) => m.unc)), mCr = med(allTurns.map((m) => m.cr));
let unmatched = 0, bgTotal = 0; const eps = [];
const cmdsOf = (m, idx) => m.tools.filter(isShell).map((t) => ({ t, tier: tierOf(t.input.command), msgIdx: idx })).filter((c) => c.tier);
for (const S of sessions) {
  const { msgs, results, notes } = S;
  for (let i = 0; i < msgs.length;) {
    if (!cmdsOf(msgs[i], i).length) { i++; continue; }
    let j = i; const all = [];
    for (;;) {
      all.push(...cmdsOf(msgs[j], j));
      if (!msgs[j].tools.length) break;
      if (j + 1 < msgs.length && msgs[j + 1].tools.length && msgs[j + 1].tools.every(isTestish)) j++;
      else if (j + 1 < msgs.length && !msgs[j + 1].tools.length) { j++; break; }
      else break;
    }
    for (const c of all) {
      const r = results.get(c.t.id); const bg = c.t.input.run_in_background || (r && /running in background/.test(r.text));
      if (bg) {
        bgTotal++; const n = notes.get(c.t.id);
        if (!n) { c.out = 'unknown'; unmatched++; } else c.out = (n.status !== 'completed' || (n.exit && n.exit !== '0')) ? 'fail' : 'pass';
      } else if (!r) c.out = 'unknown'; else c.out = failedText(r.text, r.err) ? 'fail' : 'pass';
    }
    const sl = msgs.slice(i, j + 1);
    const outc = all.some((c) => c.out === 'fail') ? 'fail' : all.some((c) => c.out === 'unknown') ? 'unknown' : 'pass';
    const tier = all[0].tier;
    const firstFail = all.findIndex((c) => c.out === 'fail');
    const inRetry = firstFail >= 0 && all.slice(firstFail + 1).some((c) => c.tier === tier);
    let next = 'none';
    if (outc === 'fail') {
      let edit = false;
      for (let k = j + 1; k < msgs.length; k++) {
        if (msgs[k].tools.some((t) => EDIT.has(t.name))) edit = true;
        if (cmdsOf(msgs[k], k).some((c) => c.tier === tier)) { next = edit ? 'fix' : 'retry'; break; }
      }
    }
    eps.push({ tier, outc, turns: sl.length, out: sl.reduce((a, m) => a + m.out, 0), unc: sl.reduce((a, m) => a + m.unc, 0), cr: sl.reduce((a, m) => a + m.cr, 0), inRetry, next });
    i = j + 1;
  }
}
const minD = Math.min(...days), maxD = Math.max(...days);
const nDays = Math.floor((maxD - minD) / 864e5) + 1;
const wk = 7 / nDays;
const f = (n) => Math.round(n).toLocaleString('en-US');
console.log(`window ${new Date(minD).toISOString().slice(0, 10)}..${new Date(maxD).toISOString().slice(0, 10)} days=${nDays} transcripts=${transcripts} files=${files.length}`);
console.log(`ALL turns=${totals.turns} out=${f(totals.output)} uncached=${f(totals.uncached)} cacheRead=${f(totals.cacheRead)}`);
console.log(`global median/turn out=${mOut} unc=${mUnc} cr=${mCr}`);
console.log(`bg test cmds=${bgTotal} unmatched=${unmatched}`);
console.log('\n| tier | outcome | eps | out tot | out med | unc tot | unc med | cr tot | cr med | med turns | marg out | marg unc | marg cr | wk out | wk unc | wk cr |\n|-|-|-|-|-|-|-|-|-|-|-|-|-|-|-|-|');
const row = (tier, oc, E) => { if (!E.length) return; const s = (k) => E.reduce((a, e) => a + e[k], 0); const T = s('turns');
  console.log(`| ${tier} | ${oc} | ${E.length} | ${f(s('out'))} | ${f(med(E.map((e) => e.out)))} | ${f(s('unc'))} | ${f(med(E.map((e) => e.unc)))} | ${f(s('cr'))} | ${f(med(E.map((e) => e.cr)))} | ${med(E.map((e) => e.turns))} | ${f(T * mOut)} | ${f(T * mUnc)} | ${f(T * mCr)} | ${f(s('out') * wk)} | ${f(s('unc') * wk)} | ${f(s('cr') * wk)} |`); };
for (const tier of ['unit', 'integration', 'e2e', 'kit', 'script', 'linux']) for (const oc of ['pass', 'fail', 'unknown']) row(tier, oc, eps.filter((e) => e.tier === tier && e.outc === oc));
for (const oc of ['pass', 'fail', 'unknown']) row('ALL', oc, eps.filter((e) => e.outc === oc));
const s = (k) => eps.reduce((a, e) => a + e[k], 0);
console.log(`\nTEST SHARE: out ${(100 * s('out') / totals.output).toFixed(1)}% unc ${(100 * s('unc') / totals.uncached).toFixed(1)}% cr ${(100 * s('cr') / totals.cacheRead).toFixed(1)}% turns ${(100 * s('turns') / totals.turns).toFixed(1)}%`);
console.log('\nfail follow-up per tier: tier fails inEpisodeRetry nextRun=retry fix none');
for (const tier of ['unit', 'integration', 'e2e', 'kit', 'script', 'linux']) { const F = eps.filter((e) => e.tier === tier && e.outc === 'fail'); if (F.length) console.log(tier, F.length, F.filter((e) => e.inRetry).length, F.filter((e) => e.next === 'retry').length, F.filter((e) => e.next === 'fix').length, F.filter((e) => e.next === 'none').length); }
