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
    const bm = /^bead\/(.+)$/.exec(e.gitBranch || '') || /[\\/]worktrees[\\/](bw-[a-z0-9.]+)/i.exec(e.cwd || '');
    const id = e.message.id;
    if (byId.has(id)) { const m = byId.get(id); for (const b of e.message.content || []) if (b.type === 'tool_use') m.tools.push(b); continue; }
    if (id && seenId.has(id)) continue;
    if (id) seenId.add(id);
    const u = e.message.usage;
    const m = { id, ts, bead: bm ? bm[1] : null, side: !!e.isSidechain, out: u.output_tokens || 0, unc: (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0), cr: u.cache_read_input_tokens || 0, tools: (e.message.content || []).filter((b) => b.type === 'tool_use') };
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
    eps.push({ tier, outc, turns: sl.length, out: sl.reduce((a, m) => a + m.out, 0), unc: sl.reduce((a, m) => a + m.unc, 0), cr: sl.reduce((a, m) => a + m.cr, 0), inRetry, next, S, i, j, cmds: all });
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

// bw-apqt (Experiment 1): a failing episode's diagnosis runs on past the episode, up to (not
// including) the next commit, the next Edit/Write of a non-test file, or the next test command,
// whichever comes first. Each failing episode is then joined (same bead, same tier, start time) to
// test-results/runs.jsonl and classed with catch.js's rules. Pass runs.jsonl as the first argument.
const runsPath = process.argv[2] || path.join('test-results', 'runs.jsonl');
if (fs.existsSync(runsPath)) {
  const W = { out: 5, unc: 1.25, cr: 0.1 }; // price weights, input-equivalent (decision.md [A])
  const wt = (o) => o.out * W.out + o.unc * W.unc + o.cr * W.cr;
  const isCommit = (t) => isShell(t) && /\bgit\b[^|;&]*\bcommit\b/.test(t.input.command);
  const isTestPath = (p) => /[\\/](test|tests|suite|e2e)[\\/]|\.test\.[cm]?[jt]sx?$|[\\/]test-[^\\/]*\.[cm]?js$|[\\/]scratchpad[\\/]/i.test(p || '');
  const srcEdit = (t) => EDIT.has(t.name) && !isTestPath(t.input && (t.input.file_path || t.input.notebook_path));
  const failing = eps.filter((e) => e.outc === 'fail');
  for (const e of failing) {
    const { msgs } = e.S; let k = e.j + 1; e.end = 'session-end';
    for (; k < msgs.length; k++) {
      const ts = msgs[k].tools;
      if (ts.some(isCommit)) { e.end = 'commit'; break; }
      if (ts.some(srcEdit)) { e.end = 'src-edit'; break; }
      if (cmdsOf(msgs[k], k).length) { e.end = 'next-test'; break; }
    }
    const d = msgs.slice(e.j + 1, k);
    e.diag = { turns: d.length, out: d.reduce((a, m) => a + m.out, 0), unc: d.reduce((a, m) => a + m.unc, 0), cr: d.reduce((a, m) => a + m.cr, 0) };
    const first = msgs[e.i]; e.bead = msgs.slice(e.i, e.j + 1).map((m) => m.bead).find(Boolean) || null; e.ts = first.ts;
  }
  // catch.js, verbatim rules: recurring = a failing test seen on >= 3 beads or on main; a failing
  // run is recurring-only when all its failing tests are recurring; else flaky-or-TDD when the same
  // bead + commit also has a passing run; else bead-caused (catch.js's "likely catch" + "unresolved").
  const runs = fs.readFileSync(runsPath, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const nm = (x) => (typeof x === 'string' ? x : x.title || x.fullTitle || JSON.stringify(x));
  const beadsByTest = {}, byCommit = {};
  for (const r of runs) {
    for (const t of r.failingTests || []) (beadsByTest[r.tier + '|' + nm(t)] ??= new Set()).add(r.bead || 'main');
    const c = (byCommit[r.tier + '|' + r.bead + '|' + r.commit] ??= { pass: 0, fail: 0 }); r.failed > 0 ? c.fail++ : c.pass++;
  }
  const recurring = (tier, t) => { const s = beadsByTest[tier + '|' + t]; return !!s && (s.size >= 3 || s.has('main')); };
  function classOf(r) {
    if (!(r.failed > 0)) return 'passed';
    const ft = (r.failingTests || []).map(nm);
    if (ft.length && ft.every((t) => recurring(r.tier, t))) return 'recurring';
    if (byCommit[r.tier + '|' + r.bead + '|' + r.commit].pass > 0) return 'flaky-or-TDD';
    return 'bead-caused';
  }
  // Transcript tier -> runs.jsonl tiers it may have logged as (npm test / test:all log "unit" / "all").
  const runTiers = { unit: ['unit', 'all'], integration: ['integration', 'all'], e2e: ['e2e', 'demo'], kit: ['kit'], script: ['script', 'scripts'], linux: ['linux'] };
  const taken = new Set(); const runIdx = runs.map((r, n) => ({ r, n, start: Date.parse(r.at) - (r.durationMs || 0) }));
  for (const e of failing) {
    e.cls = 'unmatched';
    if (!e.bead) { e.cls = 'no-bead'; continue; }
    const ok = runTiers[e.tier] || [e.tier];
    const cand = runIdx.filter((x) => !taken.has(x.n) && x.r.bead === e.bead && ok.includes(x.r.tier) && Math.abs(x.start - e.ts) <= 15 * 60e3)
      .sort((a, b) => Math.abs(a.start - e.ts) - Math.abs(b.start - e.ts));
    const failedRun = cand.find((x) => x.r.failed > 0);
    if (failedRun) { taken.add(failedRun.n); e.cls = classOf(failedRun.r); } else if (cand.length) e.cls = 'logged-pass';
  }
  console.log(`\n== Experiment 1 (bw-apqt): failing episodes extended to the next commit / non-test edit / next test command`);
  console.log(`runs.jsonl ${runsPath}: ${runs.length} runs; tiers ${[...new Set(runs.map((r) => r.tier))].join(',')}`);
  console.log(`weights out×${W.out} unc×${W.unc} cr×${W.cr}; "mult" = (episode + diagnosis) ÷ episode, price-weighted, ratio of sums`);
  const ends = {}; for (const e of failing) ends[e.end] = (ends[e.end] || 0) + 1;
  console.log(`diagnosis ends: ${Object.entries(ends).map(([a, b]) => `${a} ${b}`).join(', ')}`);
  console.log('\n| tier | class | eps | ep out | ep unc | ep cr | diag turns (med) | diag out | diag unc | diag cr | ep wt/ep | diag wt/ep | mult | mult med |\n|-|-|-|-|-|-|-|-|-|-|-|-|-|-|');
  const CLS = ['recurring', 'flaky-or-TDD', 'bead-caused', 'logged-pass', 'unmatched', 'no-bead'];
  const row2 = (tier, cls, E) => {
    if (!E.length) return;
    const sum = (o, k) => E.reduce((a, e) => a + (o ? e[o][k] : e[k]), 0);
    const ep = { out: sum(null, 'out'), unc: sum(null, 'unc'), cr: sum(null, 'cr') }, dg = { out: sum('diag', 'out'), unc: sum('diag', 'unc'), cr: sum('diag', 'cr') };
    const mm = med(E.map((e) => (wt(e) + wt(e.diag)) / Math.max(1, wt(e))));
    console.log(`| ${tier} | ${cls} | ${E.length} | ${f(ep.out)} | ${f(ep.unc)} | ${f(ep.cr)} | ${med(E.map((e) => e.diag.turns))} | ${f(dg.out)} | ${f(dg.unc)} | ${f(dg.cr)} | ${f(wt(ep) / E.length)} | ${f(wt(dg) / E.length)} | ${((wt(ep) + wt(dg)) / wt(ep)).toFixed(2)} | ${mm.toFixed(2)} |`);
  };
  for (const tier of ['unit', 'integration', 'e2e', 'kit', 'script', 'linux']) for (const c of CLS) row2(tier, c, failing.filter((e) => e.tier === tier && e.cls === c));
  for (const c of CLS) row2('ALL', c, failing.filter((e) => e.cls === c));
  row2('ALL', 'all', failing);
  const tot = wt({ out: totals.output, unc: totals.uncached, cr: totals.cacheRead });
  const share = (E) => (100 * E.reduce((a, e) => a + wt(e) + wt(e.diag), 0) / tot).toFixed(2);
  const shareEp = (E) => (100 * E.reduce((a, e) => a + wt(e), 0) / tot).toFixed(2);
  console.log(`\nshare of all price-weighted tokens (episode only -> incl. diagnosis): recurring ${shareEp(failing.filter((e) => e.cls === 'recurring'))}% -> ${share(failing.filter((e) => e.cls === 'recurring'))}%; recurring+flaky-or-TDD ${shareEp(failing.filter((e) => ['recurring', 'flaky-or-TDD'].includes(e.cls)))}% -> ${share(failing.filter((e) => ['recurring', 'flaky-or-TDD'].includes(e.cls)))}%; all failing ${shareEp(failing)}% -> ${share(failing)}%`);
}
