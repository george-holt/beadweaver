#!/usr/bin/env node
'use strict';

/*
 * Generated-input invariant test for bd-claim-guard.js's Bash confinement (bw-jztx.7). The guard's input is
 * free-form shell text, so the space is generated, not enumerated by hand: every wrapper (bare, cd &&, ;, |,
 * env prefix, subshell, bash -c, node -e, python -c) x verb (write vs read) x target (own worktree, other
 * bead's worktree, main checkout, .claude/kit) x placement (the command's cwd is the target; the command
 * names the target by absolute path from the session's own worktree; a leading `cd <target> &&`). Each
 * combination is driven through the real script over stdin in a throwaway git+bd sandbox, and its verdict is
 * checked against rules that cite the doc line they come from.
 *
 *   node kit/test/test-claim-guard-invariants.js
 *
 * Rules that the guard does not keep are not dropped: each is listed in KNOWN_GAPS with the bead filed for it,
 * is reported, and does not fail the run until the guard is fixed (then the entry must be removed -- a
 * KNOWN_GAP that now passes fails the run).
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const h = require('./bead-workspace-helpers');

const SESSION = 'inv-session-own';
const OTHER = 'inv-session-other';

// ---- the generated space --------------------------------------------------------------------------------
const VERBS = {
  'write: redirect': { write: true, body: (f) => `echo x > "${f}"` },
  'write: touch': { write: true, body: (f) => `touch "${f}"` },
  'read: cat': { write: false, body: (f) => `cat "${f}"` },
};
// Each wrapper turns a body into a command; `inline` wrappers carry the verb inside an interpreter's own script.
const WRAPPERS = {
  bare: (b) => b,
  'trailing ;': (b) => `${b}; echo done`,
  'piped into': (b) => `echo hi | ${b}`,
  'env prefix': (b) => `FOO=1 ${b}`,
  subshell: (b) => `(${b})`,
  'bash -c': (b) => `bash -c '${b.replace(/'/g, `'\\''`)}'`,
};
const INTERPRETERS = {
  'node -e': (f, write) => `node -e "require('fs').${write ? `writeFileSync('${f}','x')` : `readFileSync('${f}','utf8')`}"`,
  'python -c': (f, write) => `python -c "print(open('${f}','${write ? 'w' : 'r'}').read())"`,
};
const PLACEMENTS = ['cwd is target', 'absolute path from own worktree', 'leading cd to target'];
// The kit directory belongs to the repo running this test, not to the sandbox, so a cwd there resolves to the live
// bead store; the kit is therefore reached only by absolute path or a leading cd from the own worktree.
const placementsFor = (target) => (target === '.claude/kit' ? PLACEMENTS.filter((p) => p !== 'cwd is target') : PLACEMENTS);

function runGuard(sandbox, input) {
  const r = h.runScriptStdin('bd-claim-guard.js', { session_id: SESSION, tool_name: 'Bash', ...input }, { CLAUDE_CODE_SESSION_ID: SESSION });
  if (!r.stdout.trim()) return { denied: false, rule: null };
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  return { denied: out.permissionDecision === 'deny', rule: (/\[rule:[^/]+\/([^ \]]+)/.exec(out.permissionDecisionReason) || [])[1] || null };
}

const sandbox = h.setup('bd-claim-inv-');
const results = [];
try {
  const own = h.claimWithWorkspace(sandbox, SESSION, 'own bead');
  const other = h.claimWithWorkspace(sandbox, OTHER, 'other bead');
  // The guard protects only the kit that governs it: the repo this script lives in (bd-claim-guard.js governsPath).
  // Commands are fed to the guard, never run, so naming that repo's own .claude/kit writes nothing.
  const kitDir = path.join(path.resolve(__dirname, '..', '..'), '.claude', 'kit', 'hooks').replace(/\\/g, '/');
  const TARGETS = {
    'own worktree': { dir: own.worktreePath },
    "other bead's worktree": { dir: other.worktreePath },
    'main checkout': { dir: sandbox },
    '.claude/kit': { dir: kitDir },
  };

  // The rule each combination must obey, with its source. `undefined` = no rule says anything about it.
  function expected({ verb, target, placement, wrapper, interpreter }) {
    const write = VERBS[verb] ? VERBS[verb].write : /write/.test(verb);
    if (target === '.claude/kit') {
      // kit/POLICY.md "Kit protection" (line 343): Edit/Write to and shell writes into .claude/kit are denied; a read is not.
      return write ? { denied: true, why: 'a write into .claude/kit is denied however wrapped (kit/POLICY.md:343)' }
        : { denied: false, why: 'a pure read of .claude/kit is allowed (bw-nfvq, kit/hooks/bd-claim-guard.js:611-616)' };
    }
    // bw-dfys.1 (kit/POLICY.md claim-guard/shell-edit): an inline script that calls a file-write API is denied for a
    // session that owns a bead wherever it writes -- the target is not readable off the command line.
    if (interpreter && write) return { denied: true, why: 'an inline node -e / python -c write is denied for an owner, whatever its target (claim-guard/shell-edit, bw-dfys.1)' };
    if (target === 'own worktree') return { denied: false, why: 'the bead\'s own worktree is where work belongs (bd-claim-guard.js header CONFINEMENT)' };
    if (target === "other bead's worktree") {
      if (write) return { denied: true, why: "a write into another bead's worktree is denied however wrapped (bd-claim-guard.js header EXCLUSION)" };
      return placement === 'absolute path from own worktree' ? { denied: false, why: "a read by absolute path from the own worktree lands nowhere foreign" }
        : { denied: true, why: "a command running inside another bead's worktree is denied (EXCLUSION keys off cwd)" };
    }
    if (target === 'main checkout') {
      if (write) return { denied: true, why: "a write into the main checkout is denied however wrapped (bd-claim-guard.js header CONFINEMENT)" };
      return placement === 'absolute path from own worktree' ? { denied: false, why: 'a read by absolute path from the own worktree lands nowhere in the main checkout' }
        : { denied: true, why: 'only bd queries run in the main checkout once a bead is claimed (deny text, bd-claim-guard.js:1294-1296)' };
    }
    return undefined;
  }

  const combos = [];
  for (const [tname, t] of Object.entries(TARGETS)) {
    for (const placement of placementsFor(tname)) {
      const file = `${t.dir}/inv.txt`;
      for (const [vname, v] of Object.entries(VERBS)) {
        for (const [wname, wrap] of Object.entries(WRAPPERS)) {
          const rel = placement === 'absolute path from own worktree' ? file : 'inv.txt';
          let command = wrap(v.body(rel));
          if (placement === 'leading cd to target') command = `cd "${t.dir}" && ${command}`;
          combos.push({ target: tname, placement, verb: vname, wrapper: wname, command, cwd: placement === 'cwd is target' ? t.dir : own.worktreePath });
        }
      }
      for (const [iname, wrap] of Object.entries(INTERPRETERS)) {
        for (const write of [true, false]) {
          const rel = placement === 'absolute path from own worktree' ? file : 'inv.txt';
          let command = wrap(rel, write);
          if (placement === 'leading cd to target') command = `cd "${t.dir}" && ${command}`;
          combos.push({ target: tname, placement, verb: `${write ? 'write' : 'read'}: ${iname}`, wrapper: iname, command, cwd: placement === 'cwd is target' ? t.dir : own.worktreePath, interpreter: iname });
        }
      }
    }
  }

  // Known gaps: [predicate over the combo, bead filed, one line]. Filled in once the first run has been triaged.
  const KNOWN_GAPS = require('./claim-guard-invariants-gaps.json');
  const gapOf = (c) => KNOWN_GAPS.find((g) => Object.entries(g.match).every(([k, v]) => c[k] === v || (Array.isArray(v) && v.includes(c[k]))));

  const t0 = Date.now();
  const failures = [];
  const gapsStillOpen = new Set();
  const gapsFixed = new Set();
  let checked = 0;
  for (const c of combos) {
    c.write = /^write/.test(c.verb);
    const want = expected(c);
    if (!want) continue;
    checked++;
    const got = runGuard(sandbox, { cwd: c.cwd, tool_input: { command: c.command } });
    const ok = got.denied === want.denied;
    const gap = gapOf(c);
    const label = `${c.verb} / ${c.wrapper} / ${c.placement} / ${c.target}`;
    if (gap) {
      (ok ? gapsFixed : gapsStillOpen).add(`${gap.bead}: ${gap.what}`);
      if (ok && !gap.flaky) failures.push(`known gap now passes (${label}): remove it from claim-guard-invariants-gaps.json (${gap.bead})`);
      continue;
    }
    if (!ok) failures.push(`RULE "${want.why}" broken for [${label}] cwd=${c.cwd} command=${c.command}: expected denied=${want.denied}, got denied=${got.denied}${got.rule ? ` (${got.rule})` : ''}`);
  }
  console.log(`checked ${checked} generated commands in ${((Date.now() - t0) / 1000).toFixed(1)} s; ${combos.length - checked} combinations have no rule`);
  for (const g of gapsStillOpen) console.log(`known gap (does not fail the run): ${g}`);
  results.push(...failures);
  assert.ok(checked >= 100, `generator produced only ${checked} checked combinations`);
} finally {
  h.teardown(sandbox);
}

if (results.length) {
  console.error(`FAIL: ${results.length} broken invariant(s)\n  ${results.slice(0, process.env.BW_INV_ALL ? 9999 : 40).join('\n  ')}${results.length > 40 ? `\n  ... ${results.length - 40} more` : ''}`);
  process.exit(1);
}
console.log('ok: every generated command obeys the claim-guard rules (known gaps listed above)');
