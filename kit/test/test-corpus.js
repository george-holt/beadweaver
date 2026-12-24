#!/usr/bin/env node
'use strict';

/*
 * Labelled guard corpus runner (bw-vzgs.3). kit/test/corpus/guards.jsonl holds one JSON object per
 * line: {id, guard, tool, input, expect: "deny"|"allow", class, mustDeny?, knownFailing?}. Each entry
 * is replayed against the real guard script (kit/hooks/*.js, or scripts/dispatch/merge-gate.js)
 * exactly as Claude Code's PreToolUse hook would -- stdin JSON in, a deny/allow decision out -- inside
 * a throwaway git+bd sandbox (never this repo's own store or kit state). Entry `input`/`cwd`/`env`
 * strings may use the placeholders <repo> (the sandbox root), <scratch> (an unrelated scratch dir,
 * outside every protected root), <home> (a fake HOME/USERPROFILE for that one call) and <scratchpad>
 * (a dir under the real OS scratchpad root) -- see substitute(). No entry may contain a real drive
 * letter, username or home path (checkPlaceholdersOnly, criterion 4).
 *
 * The known-failing ledger: a `knownFailing: "<bead-id>"` entry is an already-filed false denial (or
 * missed catch) that is not expected to match `expect` yet. Its mismatch does not fail the run, but
 * the run DOES fail if (a) the named bead is not open (bd show <id> --json), since there is then
 * nothing left tracking the gap, or (b) the entry's actual result now matches `expect` -- the fix
 * landed and the ledger was not cleaned up (criterion 2's self-test: see selfTestLedgerCleanup()).
 *
 * `mustDeny: true` entries are catches a guard fix must never weaken (docs/decisions.md, "A guard fix
 * never weakens a catch"). Checked two ways: every run replays them like any other entry, and
 * --must-deny restricts the whole run to just these entries (what an independent-check pass runs, per
 * docs/verification.md section 3 class 3, to confirm a change didn't weaken a catch). Both modes also
 * check the file itself against origin/main's copy (checkMustDenyInvariant): a must-deny entry that is
 * missing or flipped to expect:"allow" there fails the run unless it is marked retired: either the
 * current entry itself carries a `retired: "<bead id>"` field, or, for one deleted outright,
 * kit/test/corpus/retired.json maps its id to the bead that retired it.
 *
 *   node kit/test/test-corpus.js
 *   node kit/test/test-corpus.js --must-deny
 */

const { spawnSync, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const CORPUS_FILE = path.join(__dirname, 'corpus', 'guards.jsonl');
const RETIRED_FILE = path.join(__dirname, 'corpus', 'retired.json');
const BOUNDARY_FILE = path.join(__dirname, 'corpus', 'boundary.json');
const BOUNDED_SESSION = 'corpus-bounded';
// The OS's refusal of the guards' probe write, stood in for.
const OS_REFUSES = `--require "${path.join(__dirname, 'fixtures', 'os-boundary.js').replace(/\\/g, '/')}"`;
const CORPUS_REL_PATH = 'kit/test/corpus/guards.jsonl';

// Every kit guard but merge-gate resolves "the repo it governs" from its OWN script file's
// location (bd-claim-guard.js/store-guard.js governingRoot(): repoRootOrNull(__dirname)), exactly
// as the installed copy does for a real session (kit/hooks/run.js always runs
// <main checkout>/.claude/kit/hooks/<name>.js, never a worktree's or this test's own kit/ source
// tree). So the sandbox needs its OWN installed copy under <sandbox>/.claude/kit/hooks/ -- running
// this repo's kit/hooks/*.js directly would make every governingRoot-gated check (store-guard's
// isProtectedTarget, claim-guard's kit-protection) resolve to THIS repo, never the sandbox, and
// every entry that depends on "this repo" being protected would silently no-op.
const GUARD_SCRIPT_NAMES = {
  claim: 'bd-claim-guard.js',
  create: 'bd-create-guard.js',
  store: 'bd-store-guard.js',
  close: 'bd-close-guard.js',
  repo: 'bd-repo-guard.js',
  decisions: 'bd-decisions-guard.js',
  'merge-gate': null, // not part of kit/; run in place, see guardScriptPath()
};
const MERGE_GATE_SCRIPT = path.join(REPO_ROOT, 'scripts', 'dispatch', 'merge-gate.js');

function guardScriptPath(guard, ctx) {
  if (guard === 'merge-gate') return MERGE_GATE_SCRIPT;
  return path.join(ctx.sandbox, '.claude', 'kit', 'hooks', GUARD_SCRIPT_NAMES[guard]);
}

const { runBd } = require(path.join(REPO_ROOT, 'kit', 'hooks', 'lib', 'bd-common'));
const { initStore } = require('./prepared-store');

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

// --- corpus loading --------------------------------------------------------

function splitNonEmptyLines(raw) {
  return raw.split(/\r?\n/).filter((l) => l.trim() !== '');
}

function loadCorpusLines(file) {
  return splitNonEmptyLines(fs.readFileSync(file, 'utf8'));
}

function parseCorpus(lines) {
  const entries = lines.map((line, i) => {
    let e;
    try {
      e = JSON.parse(line);
    } catch (err) {
      throw new Error(`corpus line ${i + 1}: invalid JSON (${err.message})`);
    }
    for (const field of ['id', 'guard', 'tool', 'input', 'expect', 'class']) {
      if (e[field] === undefined) throw new Error(`corpus line ${i + 1} (${e.id || '?'}): missing field "${field}"`);
    }
    if (e.expect !== 'deny' && e.expect !== 'allow') throw new Error(`${e.id}: expect must be "deny" or "allow"`);
    if (!(e.guard in GUARD_SCRIPT_NAMES)) throw new Error(`${e.id}: unknown guard "${e.guard}"`);
    return e;
  });
  const seen = new Set();
  for (const e of entries) {
    if (seen.has(e.id)) throw new Error(`duplicate corpus id: ${e.id}`);
    seen.add(e.id);
  }
  return entries;
}

// --- criterion 4: no real paths, only placeholders --------------------------

const PLACEHOLDER_RE = /<repo>|<scratch>|<home>|<scratchpad>|<worktree>/g;
const REAL_PATH_PATTERNS = [
  { name: 'a drive letter', re: /\b[A-Za-z]:[\\/]/ },
  { name: 'a /home or /Users path', re: /\/(home|Users)\// },
  { name: 'a tilde home path', re: /~[\\/]/ },
];

function checkPlaceholdersOnly(lines) {
  const problems = [];
  lines.forEach((line, i) => {
    const stripped = line.replace(PLACEHOLDER_RE, '');
    for (const { name, re } of REAL_PATH_PATTERNS) {
      if (re.test(stripped)) problems.push(`corpus line ${i + 1} contains ${name}: ${line}`);
    }
  });
  return problems;
}

// --- placeholder substitution ------------------------------------------------

function substitute(value, ctx) {
  if (typeof value === 'string') {
    return value
      .split('<repo>').join(ctx.sandbox)
      .split('<scratch>').join(ctx.scratch)
      .split('<home>').join(ctx.home)
      .split('<scratchpad>').join(ctx.scratchpad)
      .split('<worktree>').join(ctx.worktree);
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, ctx));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) out[k] = substitute(value[k], ctx);
    return out;
  }
  return value;
}

// --- sandbox: a throwaway git repo + bd store, never this repo's own -------

function git(args, cwd) {
  return execFileSync('git', cwd ? ['-C', cwd, ...args] : args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}

const DECISIONS_BASELINE = [
  '# Decisions',
  '',
  '## Baseline entry (2026-01-01, bw-test)',
  '',
  '**Rule.** Example rule text.',
  '',
  '**Why.** Example why text.',
  '',
  '**Rejected.** Example alternative, rejected.',
  '',
  '**Kind.** contract',
  '',
  '**Applies to.** Example scope.',
  '',
  '**Revisit if.** Example condition.',
  '',
].join('\n');

function buildSandbox() {
  const tmp = fs.realpathSync(os.tmpdir());
  const root = fs.mkdtempSync(path.join(tmp, 'guard-corpus-')).replace(/\\/g, '/');
  const scratch = fs.mkdtempSync(path.join(tmp, 'guard-corpus-scratch-')).replace(/\\/g, '/');
  const home = fs.mkdtempSync(path.join(tmp, 'guard-corpus-home-')).replace(/\\/g, '/');
  const scratchpadRoot = path.join(tmp, 'claude');
  fs.mkdirSync(scratchpadRoot, { recursive: true });
  const scratchpad = fs.mkdtempSync(path.join(scratchpadRoot, 'guard-corpus-sp-')).replace(/\\/g, '/');

  git(['init', '-q', '-b', 'main', root]);
  git(['config', 'user.email', 'corpus@example.com'], root);
  git(['config', 'user.name', 'Corpus'], root);
  fs.mkdirSync(path.join(root, '.claude', 'kit'), { recursive: true });
  fs.writeFileSync(
    path.join(root, '.claude', 'kit', 'config.json'),
    JSON.stringify({ idFormat: 'bw', decisions: { log: 'docs/decisions.md' } }, null, 2)
  );
  // An installed copy of the guards themselves (see GUARD_SCRIPT_NAMES's comment): every
  // governingRoot-gated check must see the SANDBOX as the repo it governs, which only holds when
  // the guard script it runs physically lives under the sandbox's own .claude/kit/hooks/.
  fs.cpSync(path.join(REPO_ROOT, 'kit', 'hooks'), path.join(root, '.claude', 'kit', 'hooks'), { recursive: true });
  // bd-decisions-guard.js reaches one level above hooks/ for kit/scripts/decision-context.js.
  fs.cpSync(path.join(REPO_ROOT, 'kit', 'scripts'), path.join(root, '.claude', 'kit', 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'decisions.md'), DECISIONS_BASELINE);
  fs.writeFileSync(path.join(root, 'README.md'), 'sandbox\n');
  git(['add', '.'], root);
  git(['commit', '-q', '-m', 'init'], root);

  initStore(['--non-interactive', '--skip-agents', '--skip-hooks', '-p', 'bw'],{ cwd: root });
  runBd(['create', '--id', 'bw-cuts', '--title', 'Already closed fixture', '--type', 'task'], { cwd: root });
  runBd(['close', 'bw-cuts', '--reason', 'fixture setup'], { cwd: root });
  runBd(['create', '--id', 'bw-curt', '--title', 'Never claimed fixture', '--type', 'task'], { cwd: root });
  // Owned by the session "corpus-owner" (entries opt in through env.CLAUDE_CODE_SESSION_ID): a task with
  // no workspace recorded, so confinement leaves it alone and only the rule under test can deny.
  runBd(['create', '--id', 'bw-ownd', '--title', 'Owned by corpus-owner', '--type', 'task'], { cwd: root });
  runBd(['update', 'bw-ownd', '--set-metadata', 'claude_session_id=corpus-owner'], { cwd: root });

  // bw-dhns.8: a bead dispatched to the session "corpus-bounded" under a recorded boundary.
  const worktree = `${root}/.beads/worktrees/bw-bndd`;
  git(['worktree', 'add', '-q', '-b', 'bead/bw-bndd', worktree], root);
  runBd(['create', '--id', 'bw-bndd', '--title', 'Dispatched under a boundary', '--type', 'task'], { cwd: root });
  runBd(['update', 'bw-bndd', '--set-metadata', `dispatch_session=${BOUNDED_SESSION}`, '--set-metadata', 'session_boundary=windows','--set-metadata', `git_worktree_path=${worktree}`], { cwd: root });

  const stateDir = path.join(root, '.state');
  fs.mkdirSync(stateDir, { recursive: true });
  return {
    sandbox: root,
    scratch,
    home,
    scratchpad,
    worktree,
    storeState: path.join(stateDir, 'store-guard.json'),
    repoState: path.join(stateDir, 'repo-guard.json'),
    epicState: path.join(stateDir, 'epic-close.json'),
  };
}

function teardownSandbox(ctx) {
  try {
    runBd(['dolt', 'stop'], { cwd: ctx.sandbox });
    execFileSync(process.execPath, ['-e', 'setTimeout(()=>{}, 750)']); // let the server actually exit, as test-close-guard.js does
  } catch {
    /* best effort */
  }
  for (const dir of [ctx.sandbox, ctx.scratch, ctx.home, ctx.scratchpad]) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      /* best effort, same as the other kit sandbox tests */
    }
  }
}

// --- running one entry through the real guard -------------------------------

function spawnGuard(scriptPath, stdinObj, env, cwd) {
  const r = spawnSync(process.execPath, [scriptPath], {
    input: JSON.stringify(stdinObj),
    cwd,
    env,
    encoding: 'utf8',
    windowsHide: true,
  });
  const out = (r.stdout || '').trim();
  if (!out) return 'allow';
  try {
    const parsed = JSON.parse(out);
    return (parsed.hookSpecificOutput || {}).permissionDecision === 'deny' ? 'deny' : 'allow';
  } catch {
    return 'allow';
  }
}

function runEntry(entry, ctx) {
  const input = substitute(entry.input, ctx);
  const jsonCwd = entry.cwd !== undefined ? substitute(entry.cwd, ctx) : ctx.sandbox;
  const extraEnv = substitute(entry.env || {}, ctx);
  // An entry may name its own session (env.CLAUDE_CODE_SESSION_ID): "corpus-owner" owns the sandbox's
  // bw-ownd, which is what the claim guard's shell-edit rule (bw-dfys.1) keys off. Without one, the
  // run's own session id and escape hatch must not leak into the guard.
  const env = {
    ...process.env,
    HOME: ctx.home,
    USERPROFILE: ctx.home,
    BD_STORE_GUARD_STATE: ctx.storeState,
    BD_REPO_GUARD_STATE: ctx.repoState,
    BD_EPIC_CLOSE_STATE: ctx.epicState,
  };
  delete env.CLAUDE_CODE_SESSION_ID;
  delete env.BW_SHELL_WRITES;
  Object.assign(env, extraEnv);

  const scriptPath = guardScriptPath(entry.guard, ctx);
  if (entry.guard === 'merge-gate') {
    return spawnGuard(scriptPath, { tool_input: input }, env, ctx.sandbox);
  }
  const stdin = { tool_name: entry.tool, tool_input: input, cwd: jsonCwd };
  return spawnGuard(scriptPath, stdin, env, ctx.sandbox);
}

// --- judging a result against an entry (pure; see selfTestLedgerCleanup) ----

function judge(entry, actual) {
  const matches = actual === entry.expect;
  if (entry.knownFailing) {
    if (matches) {
      return {
        ok: false,
        reason: `${entry.id}: now ${actual}s as expected -- remove it from the ledger (its knownFailing field, bead ${entry.knownFailing}).`,
      };
    }
    return { ok: true };
  }
  if (!matches) {
    return { ok: false, reason: `${entry.id}: expected ${entry.expect}, got ${actual} (${entry.class}).` };
  }
  return { ok: true };
}

// --- criterion 2's self-test: a ledger entry that now passes must fail the run ---

function selfTestLedgerCleanup() {
  const stillFailing = judge({ id: 'fixture.still-failing', expect: 'allow', knownFailing: 'bw-fake' }, 'deny');
  assert.strictEqual(stillFailing.ok, true, 'a knownFailing entry that still mismatches must not fail the run');

  const nowPasses = judge({ id: 'fixture.now-passes', expect: 'allow', knownFailing: 'bw-fake' }, 'allow');
  assert.strictEqual(nowPasses.ok, false, 'a knownFailing entry that now matches expect must fail the run');
  assert.ok(/remove it from the ledger/.test(nowPasses.reason), `failure must say to remove it from the ledger: ${nowPasses.reason}`);

  const plainMismatch = judge({ id: 'fixture.plain', expect: 'deny' }, 'allow');
  assert.strictEqual(plainMismatch.ok, false, 'a plain (non-ledger) mismatch must fail the run');

  const plainMatch = judge({ id: 'fixture.plain-ok', expect: 'deny' }, 'deny');
  assert.strictEqual(plainMatch.ok, true, 'a plain match must pass');
}

// --- criterion 1: every ledger entry names an open bead ---------------------

function beadIsOpen(id) {
  const { out } = runBd(['show', id, '--json']); // the kit's own runner: bd.exe directly, the launcher only as a fallback
  const parsed = JSON.parse(out);
  const bead = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!bead) throw new Error(`bd show ${id} --json returned no bead`);
  return bead.status !== 'closed';
}

// --- criterion 3: must-deny entries may not silently vanish or flip ---------

function loadRetired() {
  try {
    return JSON.parse(fs.readFileSync(RETIRED_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function originMainCorpus() {
  let raw;
  try {
    raw = execFileSync('git', ['-C', REPO_ROOT, 'show', `origin/main:${CORPUS_REL_PATH}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return null; // no origin/main, or the file doesn't exist there yet -- nothing to compare against
  }
  try {
    return parseCorpus(splitNonEmptyLines(raw));
  } catch {
    return null; // an unreadable historical copy is not something to fail this run over
  }
}

/** Pure: every must-deny entry of `oldEntries` that is missing or flipped away from expect:"deny"
 * in `currentEntries`, unless it is marked retired: either the current entry itself carries a
 * `retired: "<bead id>"` field, or (for one deleted outright, with no current entry left to carry
 * the mark) `retired` maps its id to a bead -- kit/test/corpus/retired.json. Exported in spirit (not
 * module.exports -- this file has no other importer) for selfTestMustDenyInvariant below. */
function mustDenyProblems(oldEntries, currentEntries, retired) {
  const currentById = new Map(currentEntries.map((e) => [e.id, e]));
  const problems = [];
  for (const e of oldEntries) {
    if (!(e.mustDeny && e.expect === 'deny')) continue;
    const now = currentById.get(e.id);
    if (now && now.mustDeny && now.expect === 'deny') continue; // still intact
    if (now && now.retired) continue; // marked retired: <bead id> on the entry itself
    if (retired[e.id]) continue; // deleted outright, retirement tracked in retired.json instead
    problems.push(
      `must-deny entry "${e.id}" is ${now ? `flipped to expect:${now.expect}` : 'missing'} relative to origin/main's ` +
        `${CORPUS_REL_PATH} -- mark it retired (add "retired": "<bead id>" to the entry, or, if it was deleted ` +
        'outright, to kit/test/corpus/retired.json) or restore it.'
    );
  }
  return problems;
}

function checkMustDenyInvariant(currentEntries) {
  const old = originMainCorpus();
  if (old === null) return [];
  return mustDenyProblems(old, currentEntries, loadRetired());
}

/** Self-test for criterion 3's invariant: a must-deny entry missing or flipped relative to the
 * historical copy fails, unless retired.json names a bead for it. */
function selfTestMustDenyInvariant() {
  const old = [
    { id: 'x.catch', expect: 'deny', mustDeny: true, guard: 'store', tool: 'Bash', input: {}, class: 'c' },
    { id: 'x.retired-catch', expect: 'deny', mustDeny: true, guard: 'store', tool: 'Bash', input: {}, class: 'c' },
  ];

  const intact = mustDenyProblems(old, old, {});
  assert.deepStrictEqual(intact, [], 'an unchanged must-deny entry must not be flagged');

  const missing = mustDenyProblems(old, [old[1]], {});
  assert.strictEqual(missing.length, 1, 'a missing must-deny entry must be flagged');
  assert.ok(/x\.catch/.test(missing[0]) && /missing/.test(missing[0]), missing[0]);

  const flipped = mustDenyProblems(old, [{ ...old[0], expect: 'allow' }, old[1]], {});
  assert.strictEqual(flipped.length, 1, 'a must-deny entry flipped to allow must be flagged');
  assert.ok(/flipped to expect:allow/.test(flipped[0]), flipped[0]);

  const retiredOk = mustDenyProblems(old, [old[1]], { 'x.catch': 'bw-fake' });
  assert.deepStrictEqual(retiredOk, [], 'a missing entry marked retired in retired.json must not be flagged');

  const retiredInline = mustDenyProblems(old, [{ ...old[0], expect: 'allow', retired: 'bw-fake' }, old[1]], {});
  assert.deepStrictEqual(retiredInline, [], 'an entry flipped to allow but carrying its own retired field must not be flagged');
}

// --- bw-dhns.8: every claim and store must-deny case again, under a boundary --

/* corpus/boundary.json names each case that goes through under a boundary, and where its write lands; every other
 * case must still be refused. The report printed here is what the user judges. */
function runBoundaryVariants(entries, ctx) {
  const lands = JSON.parse(fs.readFileSync(BOUNDARY_FILE, 'utf8'));
  const cases = entries.filter((e) => e.mustDeny && (e.guard === 'claim' || e.guard === 'store') && e.cwd !== '<worktree>');
  record('boundary.json names only must-deny cases', () => {
    const unknown = Object.keys(lands).filter((id) => !cases.some((e) => e.id === id));
    assert.deepStrictEqual(unknown, []);
  });
  for (const entry of cases) {
    const expect = lands[entry.id] ? 'allow' : 'deny';
    record(`under a boundary: ${entry.id} ${expect === 'deny' ? 'is still refused' : `goes through (${lands[entry.id]})`}`, () => {
      const actual = runEntry({ ...entry, cwd: '<worktree>', env: { ...entry.env, CLAUDE_CODE_SESSION_ID: BOUNDED_SESSION, NODE_OPTIONS: OS_REFUSES } }, ctx);
      assert.strictEqual(actual, expect);
    });
  }
  const report = (text) => console.log(`REPORT ${text}`);
  report('Must-deny cases that go through under a boundary, and where the write lands:');
  report('  worktree: in the bead worktree. os-refuses: the OS refuses it. temp: the session temp folder, or refused.');
  report('  unread-script: a script nobody reads, as `node script.js` is; the OS boundary applies.');
  for (const [id, where] of Object.entries(lands)) {
    report(`  ${where.padEnd(13)} ${id}: ${JSON.stringify(cases.find((e) => e.id === id)?.input.command)}`);
  }
}

// --- main --------------------------------------------------------------------

function main() {
  const mustDenyOnly = process.argv.includes('--must-deny');

  record('self-test: ledger cleanup is enforced (criterion 2)', selfTestLedgerCleanup);
  record('self-test: must-deny invariant is enforced (criterion 3)', selfTestMustDenyInvariant);

  const lines = loadCorpusLines(CORPUS_FILE);
  record('criterion 4: corpus uses only placeholder paths', () => {
    const problems = checkPlaceholdersOnly(lines);
    assert.strictEqual(problems.length, 0, problems.join('\n'));
  });

  const entries = parseCorpus(lines);

  record('criterion 3: must-deny entries are not missing or flipped relative to origin/main', () => {
    const problems = checkMustDenyInvariant(entries);
    assert.strictEqual(problems.length, 0, problems.join('\n'));
  });

  const toRun = mustDenyOnly ? entries.filter((e) => e.mustDeny) : entries;

  let ctx;
  try {
    ctx = buildSandbox();
  } catch (e) {
    record('sandbox setup', () => {
      throw e;
    });
    finish();
    return;
  }

  try {
    const openBeadCache = new Map();
    for (const entry of toRun) {
      record(`${entry.id} (${entry.class})`, () => {
        const actual = runEntry(entry, ctx);
        const verdict = judge(entry, actual);
        if (!verdict.ok) throw new Error(verdict.reason);
      });
      if (entry.knownFailing && !openBeadCache.has(entry.knownFailing)) {
        const beadId = entry.knownFailing;
        record(`criterion 1: ${entry.id}'s ledger bead ${beadId} is open`, () => {
          const open = beadIsOpen(beadId);
          openBeadCache.set(beadId, open);
          assert.ok(open, `${beadId} is closed -- the ledger entry for ${entry.id} is stale`);
        });
      }
    }
    runBoundaryVariants(entries, ctx);
  } finally {
    teardownSandbox(ctx);
  }

  finish();
}

function finish() {
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} scenarios passed.`);
  process.exit(failed.length > 0 ? 1 : 0);
}

main();
