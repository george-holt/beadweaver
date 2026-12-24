#!/usr/bin/env node
'use strict';

/*
 * bw-dhns.8: under an OS boundary that Beadweaver recorded at launch (session_boundary on the bead dispatched to this
 * session), the guards stop refusing a command for how it looks, except where the boundary itself leaves a way into the
 * main checkout or the bead store open. With no record nothing changes. Real guards, copied into a throwaway git+bd
 * sandbox so they govern it. The OS's refusal is stood in for by fixtures/os-boundary.js, loaded only while `confined`.
 *
 *   node kit/test/test-session-boundary.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { execFileSync } = require('child_process');
const H = require('./bead-workspace-helpers');

const BOUNDED = 'boundary-dispatched';
const MANUAL = 'boundary-manual';

const { record, results } = H.makeRecorder();

const sandbox = H.setup('bd-boundary-');
const home = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'bd-boundary-home-')).replace(/\\/g, '/');

const OS_REFUSES = `--require "${path.join(__dirname, 'fixtures', 'os-boundary.js').replace(/\\/g, '/')}"`;
let confined = true;

function run(guard, session, tool, input, cwd) {
  const env = { ...process.env, CLAUDE_CODE_SESSION_ID: session, HOME: home, USERPROFILE: home };
  if (confined) env.NODE_OPTIONS = `${env.NODE_OPTIONS || ''} ${OS_REFUSES}`.trim();
  delete env.BW_SHELL_WRITES;
  delete env.BEADWEAVER_HOME;
  const stdout = execFileSync(process.execPath, [path.join(sandbox, '.claude', 'kit', 'hooks', `${guard}.js`)], {
    encoding: 'utf8',
    input: JSON.stringify({ session_id: session, tool_name: tool, cwd, tool_input: input }),
    env,
  });
  if (!stdout.trim()) return { denied: false, reason: '' };
  const out = JSON.parse(stdout).hookSpecificOutput;
  return { denied: out.permissionDecision === 'deny', reason: out.permissionDecisionReason || '' };
}

try {
  fs.mkdirSync(path.join(sandbox, '.claude', 'kit'), { recursive: true });
  fs.cpSync(H.HOOKS_DIR, path.join(sandbox, '.claude', 'kit', 'hooks'), { recursive: true });

  const id = H.createBead(sandbox, 'Dispatched bead', 'task');
  const worktree = `${sandbox}/.beads/worktrees/${id}`;
  H.git(['-C', sandbox, 'worktree', 'add', '-q', '-b', `bead/${id}`, worktree]);
  H.runBd(['update', id, '--set-metadata', `dispatch_session=${BOUNDED}`, '--set-metadata', `git_worktree_path=${worktree}`], { cwd: sandbox });
  const boundary = (value) => H.runBd(['update', id, '--set-metadata', `session_boundary=${value}`], { cwd: sandbox });

  const bash = (guard, command, session = BOUNDED) => run(guard, session, 'Bash', { command }, worktree);
  const allows = (guard, command, session) => {
    const r = bash(guard, command, session);
    assert.strictEqual(r.denied, false, `expected ${command} to go through: ${r.reason}`);
  };
  const refuses = (guard, command, rule, session) => {
    const r = bash(guard, command, session);
    assert.ok(r.denied, `expected ${command} to be refused`);
    // "guard/a|b": either rule of that guard may be the one that fires.
    const [owner, names] = rule.split('/');
    const hit = names.split('|').some((n) => r.reason.includes(`[rule:${owner}/${n} `));
    assert.ok(hit, `${command}: expected ${rule}, got ${r.reason}`);
  };

  // What a boundary makes redundant: [guard, command, the rule that refuses it without one].
  const redundant = [
    ['bd-claim-guard', "sed -i 's/a/b/' README.md", 'claim-guard/shell-edit'],
    ['bd-claim-guard', 'echo hello > notes.txt', 'claim-guard/shell-edit'],
    ['bd-claim-guard', "perl -pi -e 's/a/b/' README.md", 'claim-guard/shell-edit'],
    ['bd-claim-guard', 'cat script.js | node -', 'claim-guard/shell-edit'],
    ['bd-claim-guard', `echo hi > ${home}/notes.txt`, 'claim-guard/shell-edit|shell-write-outside'],
    ['bd-claim-guard', `rm -rf ${home}/old`, 'claim-guard/shell-write-outside'],
    ['bd-claim-guard', 'echo x > .claude/kit/hooks/bd-claim-guard.js', 'claim-guard/kit-edit'],
    ['bd-store-guard', 'echo x > .beads/metadata.json', 'store-guard/shell-write'],
    ['gate-approval-guard', `echo x > ${home}/.beadweaver/settings.json`, 'gate-approval-guard/gate-settings'],
  ];

  // What the boundary leaves open, or what only the guard protects.
  const kept = [
    ['bd-claim-guard', `echo x > ${sandbox}/.git/beadweaver/state/store-guard-confirmed.json`, 'claim-guard/kit-edit'],
    ['bd-claim-guard', `rm -rf ${sandbox}/.git/objects`, 'claim-guard/shell-write-outside'],
    ['bd-claim-guard', `echo x > ${sandbox}/.git/refs/heads/bead/other`, 'claim-guard/shell-edit'],
    ['bd-claim-guard', `sed -i 's/a/b/' ${sandbox}/.git/config`, 'claim-guard/shell-edit'],
    ['bd-claim-guard', `rm -rf ${sandbox}/.beads/embeddeddolt`, 'claim-guard/shell-write-outside'],
    ['bd-claim-guard', 'echo "gitdir: elsewhere" > .git', 'claim-guard/shell-edit'],
    ['bd-claim-guard', `node -e "require('fs').writeFileSync('${sandbox}/.git/x', '')"`, 'claim-guard/shell-edit'],
    ['bd-claim-guard', 'echo {} > .claude/settings.json', 'claim-guard/kit-edit'],
    ['bd-claim-guard', 'rm -rf .claude', 'claim-guard/kit-edit'],
    ['bd-store-guard', `echo x > ${sandbox}/.beads/metadata.json`, 'store-guard/shell-write'],
    ['bd-store-guard', `echo x >${sandbox}/.beads/config.yaml`, 'store-guard/shell-write'],
  ];

  // What an independent check got past the first version: a target the guard cannot read, or that holds an open place.
  const main = sandbox;
  kept.push(
    ['bd-claim-guard', 'G=../../..; echo x > $G/.git/beadweaver/state/x', 'claim-guard/kit-edit'],
    ['bd-claim-guard', 'echo x > ../../../.g?t/beadweaver/state/x', 'claim-guard/shell-edit|shell-write-outside'],
    ['bd-claim-guard', 'rm -rf ../../../.g*/objects', 'claim-guard/shell-write-outside'],
    ['bd-claim-guard', 'rm -rf ../../..', 'claim-guard/shell-write-outside'],
    ['bd-claim-guard', `echo x > /proc/cygdrive/c/${main.slice(3)}/.git/x`, 'claim-guard/shell-edit|shell-write-outside'],
    ['bd-claim-guard', 'true && cd ../../../.git && echo x > y', 'claim-guard/shell-edit'],
    ['bd-claim-guard', `find ${main}/.git/refs -type f -exec sed -i 's/./0/' {} +`, 'claim-guard/shell-edit'],
    ['bd-claim-guard', 'echo {} > .claude/s*.json', 'claim-guard/shell-edit'],
    ['bd-claim-guard', 'git checkout HEAD -- .claude/kit .claude', 'claim-guard/kit-edit'],
    ['bd-claim-guard', `node -e "require('fs').rmSync('.claude',{recursive:true}) //.claude/kit"`, 'claim-guard/kit-edit'],
  );

  // What the second pass got past: a directory change or a link that is not a segment of its own, and braces.
  kept.push(
    ['bd-claim-guard', '(cd ../../../.git/beadweaver/state; echo {} > x.json)', 'claim-guard/shell-edit|shell-write-outside'],
    ['bd-claim-guard', '{ cd ../../../.git; echo 0 > refs/heads/bead/other; }', 'claim-guard/shell-edit|shell-write-outside'],
    ['bd-claim-guard', 'true; \\cd ../../../.git && echo 0 > refs/heads/bead/other', 'claim-guard/shell-edit|shell-write-outside'],
    ['bd-claim-guard', 'if cd ../../../.git; then echo 0 > refs/heads/bead/other; fi', 'claim-guard/shell-edit|shell-write-outside'],
    ['bd-claim-guard', 'ln -s ../../../.git g && echo {} > g/beadweaver/state/x', 'claim-guard/shell-edit|shell-write-outside'],
    ['bd-claim-guard', 'cd .claude && echo {} > s*.json', 'claim-guard/shell-edit|shell-write-outside|kit-edit'],
    ['bd-claim-guard', 'echo {} | tee {.claude,}/settings.json', 'claim-guard/shell-edit|shell-write-outside|kit-edit'],
  );

  for (const value of ['windows', 'linux']) {
    record(`AC1: with session_boundary=${value}, a shell edit in the worktree, sed -i and the other redundant rules refuse nothing`, () => {
      boundary(value);
      for (const [guard, command] of redundant) allows(guard, command);
    });
  }

  record('with a boundary, a shell write into the main .git, the bead store or the kit hooks is still refused', () => {
    boundary('windows');
    for (const [guard, command, rule] of kept) refuses(guard, command, rule);
  });

  record('with a boundary, bd commands and gate metadata are refused as before', () => {
    boundary('windows');
    refuses('bd-store-guard', 'bd migrate --force', 'store-guard/migrate');
    refuses('gate-approval-guard', `bd update ${id} --set-metadata review_approval=x`, 'gate-approval-guard/gate-metadata');
    refuses('gate-approval-guard', `echo x > ${home}/.beadweaver/settings.json && bd update ${id} --set-metadata gate_override=x`, 'gate-approval-guard/gate-metadata');
  });

  for (const value of ['detection-only', 'linux-unsealed']) {
    record(`AC2: with session_boundary=${value} every rule refuses as before`, () => {
      boundary(value);
      for (const [guard, command, rule] of redundant) {
        const r = bash(guard, command);
        assert.ok(r.denied, `expected ${command} to be refused`);
        assert.match(r.reason, new RegExp(`\\[rule:(${rule.replace('|', '|claim-guard/')}) `));
      }
    });
  }

  record('AC3: a session cannot set the record itself', () => {
    for (const command of [
      `bd update ${id} --set-metadata session_boundary=windows`,
      `bd update ${id} --metadata '{"session_boundary":"windows"}'`,
      `bd create --id bw-abcd --title x --metadata '{"session_boundary":"windows"}'`,
    ]) {
      for (const session of [BOUNDED, MANUAL]) refuses('gate-approval-guard', command, 'gate-approval-guard/gate-metadata', session);
    }
  });

  // However the record got there (a bd spelling the gate guard cannot read), the OS must refuse the write too.
  record('AC3: a record the session wrote itself switches nothing off where the OS refuses no write', () => {
    boundary('windows');
    confined = false;
    try {
      for (const [guard, command, rule] of redundant) {
        const r = bash(guard, command);
        assert.ok(r.denied, `expected ${command} to be refused`);
        assert.match(r.reason, new RegExp(`\\[rule:(${rule.replace('|', '|claim-guard/')}) `));
      }
      assert.deepStrictEqual(fs.readdirSync(path.join(sandbox, '.git')).filter((n) => n.includes('probe')), []);
    } finally {
      confined = true;
    }
  });

  record('AC3: a record on a bead that was not dispatched to the session switches nothing off', () => {
    boundary('windows');
    const own = H.createBead(sandbox, 'Manual bead', 'task');
    H.runBd(['update', own, '--set-metadata', `claude_session_id=${MANUAL}`, '--set-metadata', 'session_boundary=windows'], { cwd: sandbox });
    refuses('bd-claim-guard', `sed -i 's/a/b/' ${sandbox}/README.md`, 'claim-guard/shell-edit', MANUAL);
  });
} finally {
  H.teardown(sandbox);
  fs.rmSync(home, { recursive: true, force: true });
}
process.exit(H.finish(results));
