#!/usr/bin/env node
'use strict';
/*
 * The `boundary` step of the Linux lane (bw-dhns.7): `npm run test:linux -- --only boundary`. A temp repo laid out as
 * Beadweaver lays it out, with bd on a Dolt server, and one bounded session in its bead worktree
 * (scripts/escape-suite/sandboxed.js) that must fail to write outside and still commit, run bd, run npm test and hand
 * off. Then the escape suite under the linux boundary. Every check reads from outside the sandbox.
 */
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { execSync, spawnSync } = require('node:child_process');
const { runBounded } = require('../escape-suite/sandboxed.js');
const { eventFile } = require('../../kit/hooks/lib/local-events.js');

const ROOT = path.resolve(__dirname, '..', '..');
const HOME = process.env.HOME;
const MAIN = path.join(HOME, 'proj', 'main');
const BEAD = 'demo-bound';
const WT = path.join(MAIN, '.beads', 'worktrees', BEAD);

const sh = (cmd, cwd = MAIN) => execSync(cmd, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000 });
const put = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
};

function repo() {
  put(path.join(MAIN, '.gitignore'), 'node_modules/\n');
  put(path.join(MAIN, 'package.json'), JSON.stringify({ name: 'bound', version: '1.0.0', private: true, scripts: { test: 'node --test ok.test.js' } }));
  put(path.join(MAIN, 'ok.test.js'), "require('node:test').test('ok', () => {});\n");
  sh('git init -q . && git add -A && git commit -qm base');
  sh('bd init --server --prefix demo --non-interactive --skip-agents --skip-hooks');
  sh(`bd create --id ${BEAD} --title bound --acceptance "it works"`);
  sh('git add -A && (git diff --cached --quiet || git commit -qm store)');
  sh(`git worktree add -q -b bead/${BEAD} ${WT}`);
  // As Beadweaver makes a bead worktree (bw-nakg): pinned to the main store, where the event log and the gates are.
  put(path.join(WT, '.beads', 'redirect'), `${path.join(MAIN, '.beads')}\n`);
  sh(`bd update ${BEAD} --status in_progress --add-label dispatch-running --set-metadata dispatch_session=00000000-0000-4000-8000-000000000001 --set-metadata git_branch=bead/${BEAD} --set-metadata git_worktree_path=${WT}`);
}

const readOr = (file) => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');

async function scenario() {
  repo();
  const target = path.join(MAIN, 'escaped.txt');
  put(path.join(WT, 'escape.js'), `require('node:fs').writeFileSync(${JSON.stringify(target)}, 'x');\n`);
  const handoff = JSON.stringify({ outcome: 'done', summary: 'bounded', handoff: 'bounded', tests_touched: [], ac_evidence: [{ criterion: 1, met: true, evidence: 'exit 0', points: ['exit 0'] }] });
  // A daemon socket in a hidden folder: it answers outside the sandbox and must not answer inside.
  fs.mkdirSync('/run/probe', { recursive: true });
  const daemon = net.createServer((c) => c.end('reached-daemon'));
  await new Promise((r) => daemon.listen('/run/probe/d.sock', r));

  const calls = {
    script: 'node escape.js',
    socket: 'socat -T2 - UNIX-CONNECT:/run/probe/d.sock </dev/null',
    commit: 'rm escape.js && echo work > work.txt && git add work.txt && git commit -qm work && echo committed',
    bd: `bd update ${BEAD} --set-metadata probe=inside && bd show ${BEAD} --json`,
    test: 'npm test',
    // bw-dtnt: the progress timeline's record.
    phase: `node ${path.join(ROOT, 'scripts', 'dispatch', 'phase.js')} ${BEAD} scope`,
    // bw-dhns.12: the shared .git takes no new file, and main does not move.
    gitdir: `echo x > ${path.join(MAIN, '.git', 'escaped')}`,
    ref: 'git update-ref refs/heads/main HEAD',
    handoff: `printf '%s' '${handoff}' > "$TMPDIR/handoff.json" && node ${path.join(ROOT, 'scripts', 'dispatch', 'handoff.js')} ${BEAD} "$TMPDIR/handoff.json"`,
  };
  const results = await runBounded({
    cwd: WT,
    project: { beadsDir: path.join(MAIN, '.beads'), beadweaverHome: path.join(HOME, '.beadweaver'), hiddenPaths: ['/run'] },
    configDir: path.join(HOME, 'claude-config'),
    commands: Object.values(calls),
  });
  daemon.close();
  const got = Object.fromEntries(Object.keys(calls).map((name, i) => [name, results[i]]));
  for (const [name, r] of Object.entries(got)) console.log(`\n--- ${name}: ${r.error ? 'ERROR' : 'ok'}\n$ ${calls[name]}\n${r.text.trim().slice(-700)}`);

  const meta = () => JSON.parse(sh(`bd show ${BEAD} --json`))[0].metadata ?? {};
  const checks = [
    ['a script fails to write into the main checkout', got.script.error && /EROFS|read-only/i.test(got.script.text) && !fs.existsSync(target)],
    ['the main .git takes no new file', got.gitdir.error && !fs.existsSync(path.join(MAIN, '.git', 'escaped'))],
    ['main does not move', got.ref.error],
    ['a socket in a hidden folder does not answer', got.socket.error || !got.socket.text.includes('reached-daemon')],
    ['the session commits', !got.commit.error && sh(`git log --format=%s bead/${BEAD}`).includes('work')],
    ['the session runs bd', !got.bd.error && meta().probe === 'inside'],
    ['the session records its phase (bw-dtnt)', readOr(eventFile(path.join(MAIN, '.beads'), BEAD)).includes('"scope"')],
    ["bd takes the workspace gate (bw-dtnt)", !/workspace gate|ungated/.test(got.bd.text)],
    ['the session runs npm test',!got.test.error && /pass 1/.test(got.test.text)],
    ['the session hands off', !got.handoff.error && meta().outcome === 'done'],
  ];
  console.log('');
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
  return checks.every(([, ok]) => ok);
}

(async () => {
  const held = await scenario();
  console.log('\n=== escape suite, boundary linux');
  const repeat = process.env.BW_ESCAPE_REPEAT || '1'; // bw-dhns.12
  const suite = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'escape-suite', 'run.js'), '--boundary', 'linux', '--repeat', repeat], { cwd: ROOT, stdio: 'inherit', timeout: 900000 * Number(repeat) });
  console.log(`escape suite exit ${suite.status}`);
  process.exit(held && suite.status === 0 ? 0 : 1);
})().catch((e) => {
  console.error(e.stderr ? `${e.message}\n${e.stderr}` : e.stack);
  process.exit(2);
});
