#!/usr/bin/env node
'use strict';

/*
 * Hands-on smoke test for pack/ (bw-hs8.8): builds a disposable scratch city and rig in WSL
 * (never bw-demo, this repo's live store, or ~/.claude -- docs/testing.md), imports pack/ into the
 * rig, files one fixture bead, routes it to the pack's bw-worker agent, does the fixture "work"
 * (branch, worktree, commit, handoff) the way pack/agents/bw-worker/prompt.template.md -- its own
 * copy of the /bw-dispatch contract -- tells a worker to, and then watches the REAL bw-verify and
 * bw-land exec orders (not this script) carry the bead from dispatch-running to
 * dispatch-needs-merge and then to closed-on-main. The "work" step itself is done by this script,
 * not a live Claude Code session: a real agent run (scripts/gas/land-hello.sh's own pattern) is
 * slower, costs real quota and is non-deterministic, and AC2 is about proving the mechanical gate
 * -- the orders, their triggers, their exec environment, and dist/bw.js together under a real `gc`
 * controller -- not about evaluating a live agent's judgment.
 *
 * Usage: node scripts/pack/smoke.js  (or `npm run pack:smoke`, which builds dist/bw.js first)
 * Prerequisites: scripts/gas/setup-city.sh's own (WSL 2, systemd, claude signed in natively; see
 * docs/testing.md "Gas City: a scratch city in WSL").
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');
const BW_JS = path.join(REPO_ROOT, 'dist', 'bw.js');
const HANDOFF_JS = path.join(REPO_ROOT, 'scripts', 'dispatch', 'handoff.js');
const HANDOFF_LIB = path.join(REPO_ROOT, 'kit', 'hooks', 'lib', 'handoff.js');
const MAIN_BRANCH_LIB = path.join(REPO_ROOT, 'kit', 'hooks', 'lib', 'main-branch.js');
const PACK_DIR = path.join(REPO_ROOT, 'pack');
const SETUP_CITY = path.join(REPO_ROOT, 'scripts', 'gas', 'setup-city.sh');
const TEARDOWN_CITY = path.join(REPO_ROOT, 'scripts', 'gas', 'teardown-city.sh');

const POLL_TIMEOUT_MS = 180000;
const POLL_INTERVAL_MS = 5000;

const RUN_ID = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const TMP_PREFIX = path.join(os.tmpdir(), `bw-pack-smoke-${RUN_ID}-`);
let tmpCounter = 0;

function log(line) {
  process.stdout.write(`${line}\n`);
}

function sleepMs(ms) {
  spawnSync(process.execPath, ['-e', `setTimeout(()=>{}, ${ms})`]);
}

/** Runs `wsl.exe <args>` directly (no shell), so there is no MSYS path-conversion to fight. */
function wsl(args, opts = {}) {
  const res = spawnSync('wsl.exe', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, ...opts });
  if (res.error) {
    throw new Error(`wsl.exe ${args.join(' ')} could not run: ${res.error.message}`);
  }
  return res;
}

/** `C:\Users\x\y` -> `/mnt/c/Users/x/y` (WSL's default drive mount), without going through
 * `wsl.exe wslpath`: passed as an argv element, wsl.exe's own command-line parsing eats a bare
 * backslash (confirmed hands-on -- `C:\Users\...` arrives as `C:Users...`), so the translation is
 * done here in JS instead of relying on it surviving the trip through wsl.exe's argv. */
function wslPathOf(winPath) {
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(winPath);
  if (!m) {
    throw new Error(`not an absolute Windows path: ${winPath}`);
  }
  return `/mnt/${m[1].toLowerCase()}/${m[2].replace(/\\/g, '/')}`;
}

/** Writes `scriptText` to a temp .sh file, runs it in WSL with cwd $HOME (never under /mnt --
 * scripts/gas/setup-city.sh's own safety rail), and returns {status, stdout, stderr}. */
function runScript(scriptText, { timeoutMs = 120000, label = 'script' } = {}) {
  const winPath = `${TMP_PREFIX}${tmpCounter++}.sh`;
  fs.writeFileSync(winPath, scriptText, 'utf8');
  try {
    const wslScript = wslPathOf(winPath);
    const res = wsl(['--cd', '~', '--', 'bash', wslScript], { timeout: timeoutMs });
    if (res.status !== 0) {
      throw new Error(`${label} exited ${res.status}\n--- stdout ---\n${res.stdout}\n--- stderr ---\n${res.stderr}`);
    }
    return res;
  } finally {
    fs.rmSync(winPath, { force: true });
  }
}

/** Base64-embeds `content` in the script so no shell quoting of its text is needed. */
function writeFileStep(targetPathExpr, content) {
  const b64 = Buffer.from(content, 'utf8').toString('base64');
  return `printf '%s' '${b64}' | base64 -d > ${targetPathExpr}\n`;
}

/** `TARGET=...` plus sourcing the city's own `env.sh` (setup-city.sh's own PATH/GC_HOME setup):
 * each `runScript` call is a fresh bash process, so `gc`/`bd` are not already on PATH in it. */
function envPreamble(target) {
  return [`TARGET=\$HOME/${target}`, '. "$TARGET/env.sh"'].join('\n');
}

/** `bd`/`gc bd` JSON output is a bare object for one issue or an array for several; always the first issue. */
function parseFirstIssue(jsonText) {
  const trimmed = jsonText.trim();
  const parsed = JSON.parse(trimmed.startsWith('[') ? trimmed : `[${trimmed}]`);
  return parsed[0];
}

/** Polls `showIssue()` every POLL_INTERVAL_MS, up to POLL_TIMEOUT_MS, until `until(issue)` is true. */
function pollUntil(label, showIssue, until) {
  const start = Date.now();
  let issue;
  while (Date.now() - start < POLL_TIMEOUT_MS) {
    issue = showIssue();
    log(`  t+${Math.round((Date.now() - start) / 1000)}s ${label}: status=${issue.status} labels=${(issue.labels ?? []).join(',')}`);
    if (until(issue)) {
      return issue;
    }
    sleepMs(POLL_INTERVAL_MS);
  }
  return issue;
}

function main() {
  if (!fs.existsSync(BW_JS)) {
    throw new Error(`${BW_JS} is missing; run \`npm run compile\` first (pack:smoke does this for you)`);
  }
  for (const p of [HANDOFF_JS, HANDOFF_LIB, MAIN_BRANCH_LIB, SETUP_CITY, TEARDOWN_CITY, PACK_DIR]) {
    if (!fs.existsSync(p)) {
      throw new Error(`required file/dir missing: ${p}`);
    }
  }

  const target = `bw-pack-smoke-${RUN_ID}`; // under WSL $HOME; never ~/gas-exp, never /mnt, never port 3308 (setup-city.sh's own rails)
  const repoWsl = wslPathOf(REPO_ROOT);
  const record = [];
  const note = (line) => {
    log(line);
    record.push(line);
  };
  /** `gc bd show <id> --json`, run from the fixture rig, parsed. */
  const showBead = (id) => parseFirstIssue(runScript(`${envPreamble(target)}\ncd "$TARGET/rig1"\ngc bd show ${id} --json`, { timeoutMs: 20000, label: 'bd show' }).stdout);

  let outcome = 'done';
  try {
    note(`[1/6] setup-city.sh \$HOME/${target} (pinned gc/bd/dolt/jq, own supervisor, no mayor)`);
    const setup = runScript(`bash ${wslPathOf(SETUP_CITY)} \$HOME/${target}`, { timeoutMs: 180000, label: 'setup-city.sh' });
    note(setup.stdout.trim());

    note('[2/6] fixture rig: git init, dist/bw.js + handoff.js copied in, one commit on main; import pack/');
    const rigSetup = runScript(
      [
        'set -euo pipefail',
        envPreamble(target),
        'RIG=$TARGET/rig1',
        'mkdir -p "$RIG"',
        'cd "$RIG"',
        'git init -q -b main',
        'git config user.name "Beadweaver pack smoke test"',
        'git config user.email "bw-pack-smoke@localhost"',
        'mkdir -p dist scripts/dispatch kit/hooks/lib',
        `cp ${repoWsl}/dist/bw.js dist/bw.js`,
        `cp ${repoWsl}/scripts/dispatch/handoff.js scripts/dispatch/handoff.js`,
        `cp ${repoWsl}/kit/hooks/lib/handoff.js kit/hooks/lib/handoff.js`,
        `cp ${repoWsl}/kit/hooks/lib/dispatch-labels.js kit/hooks/lib/dispatch-labels.js`,
        `cp ${repoWsl}/kit/hooks/lib/main-branch.js kit/hooks/lib/main-branch.js`,
        'echo "fixture rig for bw-hs8.8 pack smoke test (disposable)" > README.md',
        'git add -A',
        'git commit -q -m initial',
        'mkdir -p "$RIG/.beadweaver-home/projects"',
        // dist/bw.js's "rerun" check fails with zero gate commands configured; "true" keeps the
        // smoke test fast and deterministic without needing a real build/test suite in the fixture.
        // Scoped to the rig, not ~/.beadweaver: bw-verify.sh / bw-land.sh export BEADWEAVER_HOME to
        // this same path, so the gate's own configuration travels with the rig (confirmed hands-on
        // this has to be explicit: the order's own environment does not inherit it otherwise).
        writeFileStep(
          '"$RIG/.beadweaver-home/projects/rig1.json"',
          JSON.stringify({ gateCommands: ['true'], allowedCommands: [], mergePath: 'queue', idPrefix: '', sessionCap: 30 }),
        ),
        `cp -r ${repoWsl}/pack \$TARGET/bw-pack`,
        `cd \$TARGET/city`,
        `gc rig add "$RIG" --prefix r1 --include \$TARGET/bw-pack --json`,
        'gc reload --json',
      ].join('\n'),
      { timeoutMs: 60000, label: 'fixture rig setup' },
    );
    note(rigSetup.stdout.trim());

    note('[3/6] file the fixture bead, sling it to bw-worker (--no-formula: the pull path, not the formula)');
    const create = runScript(
      [
        'set -euo pipefail',
        envPreamble(target),
        'cd "$TARGET/rig1"',
        'OUT=$(gc bd create "fixture: write hello.txt" -d "Create hello.txt in your current directory containing exactly: landed" --acceptance "1. hello.txt exists in the worktree with content exactly: landed" --json)',
        'echo "$OUT"',
        'ID=$(printf \'%s\' "$OUT" | jq -r \'if type=="array" then .[0].id else .id end\')',
        '[ -n "$ID" ] && [ "$ID" != null ] || { echo "smoke: could not parse bead id from: $OUT" >&2; exit 1; }',
        'echo "BEAD_ID=$ID"',
        'AGENT=$(gc agent list --json | jq -r \'.agents[] | select(.qualified_name | test("bw-worker$")) | .qualified_name\' | head -1)',
        '[ -n "$AGENT" ] || { echo "smoke: bw-worker agent not found in gc agent list" >&2; exit 1; }',
        'echo "AGENT=$AGENT"',
        'cd "$TARGET/city"',
        'gc sling "$AGENT" "$ID" --no-formula --json',
        'cd "$TARGET/rig1"',
        'gc hook bw-worker --claim --drain-ack --json',
      ].join('\n'),
      { timeoutMs: 60000, label: 'create + sling + claim' },
    );
    note(create.stdout.trim());
    const beadId = (create.stdout.match(/^BEAD_ID=(\S+)/m) || [])[1];
    const agentName = (create.stdout.match(/^AGENT=(\S+)/m) || [])[1];
    if (!beadId || !agentName) {
      throw new Error('could not recover BEAD_ID/AGENT from the create+sling+claim script output');
    }

    note(`[4/6] do the fixture work as ${agentName}: branch, worktree, commit, handoff, release claim`);
    const handoff = {
      outcome: 'done',
      summary: 'Wrote hello.txt containing landed.',
      handoff: 'Fixture task for the pack smoke test; nothing left.',
      tests_touched: [],
      ac_evidence: [{ criterion: 1, met: true, evidence: 'hello.txt exists with content exactly: landed' }],
    };
    const work = runScript(
      [
        'set -euo pipefail',
        envPreamble(target),
        'RIG=$TARGET/rig1',
        `ID=${beadId}`,
        `export BEADS_ACTOR="${agentName}"`, // the real worker session's own actor matches its claim; this script stands in for it
        'cd "$RIG"',
        'gc bd update "$ID" --add-label dispatch-running --json',
        'git branch "bead/$ID" main',
        'WT="$RIG/.beads/worktrees/$ID"',
        'git worktree add "$WT" "bead/$ID"',
        'cd "$WT"',
        "printf 'landed' > hello.txt",
        'git add hello.txt',
        'git commit -q -m "Write hello.txt"',
        'cd "$RIG"',
        'gc bd update "$ID" --set-metadata "git_worktree_path=$WT" --set-metadata "git_branch=bead/$ID" --json',
        writeFileStep('"$TARGET/handoff.json"', JSON.stringify(handoff)),
        'cd "$WT"',
        'node "$RIG/scripts/dispatch/handoff.js" "$ID" "$TARGET/handoff.json"',
        'cd "$RIG"',
        // Releases bd's own assignee/lease: bw-verify and bw-land run as a different actor and
        // cannot close a bead this claim still holds (confirmed hands-on: `bd close` refuses a
        // mismatched actor without --force). The dispatch-* labels, not bd's native assignee, are
        // what the gate reads from here on -- same as Lite.
        'gc bd update "$ID" --assignee "" --json',
      ].join('\n'),
      { timeoutMs: 60000, label: 'fixture work + handoff' },
    );
    note(work.stdout.trim());

    note('[5/6] wait for the real bw-verify exec order (event: bead.updated) to reach dispatch-needs-merge');
    const verified = pollUntil('bw-verify', () => showBead(beadId), (issue) => (issue.labels ?? []).some((l) => l === 'dispatch-needs-merge' || l === 'dispatch-waiting'));
    if (!(verified.labels ?? []).includes('dispatch-needs-merge')) {
      throw new Error(`bw-verify did not reach dispatch-needs-merge within ${POLL_TIMEOUT_MS / 1000}s: ${JSON.stringify(verified)}`);
    }
    note('bw-verify: reached dispatch-needs-merge.');

    note('[6/6] simulate a human Merge click (dispatch-merging), wait for the real bw-land exec order (cooldown) to land it');
    runScript(`${envPreamble(target)}\ncd "$TARGET/rig1"\ngc bd update ${beadId} --set-labels dispatch-merging --json`, { timeoutMs: 20000, label: 'trigger merge' });
    const landed = pollUntil('bw-land', () => showBead(beadId), (issue) => issue.status === 'closed');
    if (landed.status !== 'closed' || !landed.metadata || !landed.metadata.merged_commit) {
      throw new Error(`bw-land did not land ${beadId} within ${POLL_TIMEOUT_MS / 1000}s: ${JSON.stringify(landed)}`);
    }
    note(`bw-land: landed. status=closed merged_commit=${landed.metadata.merged_commit} close_reason="${landed.close_reason}"`);
    note(`bead reached verified, then landed: ${beadId} -> ${landed.metadata.merged_commit}`);
  } catch (e) {
    outcome = 'failed';
    note(`SMOKE TEST FAILED: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    note('[teardown] teardown-city.sh --rm (gc stop, kill orphaned Dolt/proxy/poller processes, remove the city\'s own supervisor unit, delete the scratch dir)');
    try {
      // gc stop alone leaves the city's own gascity-supervisor-gc-home-* systemd unit
      // activating/auto-restarting and a locked gc-home/ behind (confirmed hands-on: a bare `gc
      // stop` + `rm -rf` left that one directory undeletable) -- teardown-city.sh is the proven
      // full sequence (docs/testing.md), reused here rather than re-deriving it.
      runScript(`bash ${wslPathOf(TEARDOWN_CITY)} \$HOME/${target} --rm`, { timeoutMs: 60000, label: 'teardown' });
      note('teardown: done.');
    } catch (e) {
      note(`teardown: best-effort cleanup failed (nothing further to do automatically): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const logPath = path.join(os.tmpdir(), `bw-pack-smoke-${RUN_ID}.log`);
  fs.writeFileSync(logPath, record.join('\n'), 'utf8');
  log(`\nFull output: ${logPath}`);

  if (outcome !== 'done') {
    process.exitCode = 1;
  }
}

main();
