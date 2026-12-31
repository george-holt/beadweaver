#!/usr/bin/env node
'use strict';

/*
 * bw-ptue: a REAL Claude Code session, confined by the Windows launcher in a repo with nothing installed, asks a
 * question; the bead must read as waiting on the user while it is pending. No fake can prove this: it rests on when
 * Claude Code writes its session file and transcript, which changes between its versions.
 *
 *   npm run check:question-waiting
 *
 * Needs Windows and a signed-in `claude` (CLAUDE_CODE_OAUTH_TOKEN, ANTHROPIC_API_KEY, or .credentials.json, which is
 * copied into the run's temp config folder and removed with it). Costs a few cents of --model haiku.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
/** The bead's own promise: waiting within a minute of the question. */
const LIMIT_MS = 60_000;
const START_LIMIT_MS = 120_000;

function git(cwd, ...args) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
}

/** A repo with no hooks or kit, and a bead worktree in it. */
function makeRepo(tmp) {
  const repo = path.join(tmp, 'repo');
  fs.mkdirSync(path.join(repo, '.beads'), { recursive: true });
  git(repo, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'README.md'), 'x\n');
  git(repo, 'add', 'README.md');
  git(repo, '-c', 'user.name=check', '-c', 'user.email=check@example.invalid', 'commit', '-q', '-m', 'first');
  const worktree = path.join(repo, '.beads', 'worktrees', 'check-1');
  git(repo, 'worktree', 'add', '-q', '-b', 'bead/check-1', worktree);
  return { repo, worktree };
}

/** The confined config folder: signed in, onboarded, and trusting the repo, so no first-run screen stands in the way. */
function makeConfig(configDir, repo) {
  fs.mkdirSync(configDir, { recursive: true });
  if (!process.env.CLAUDE_CODE_OAUTH_TOKEN && !process.env.ANTHROPIC_API_KEY) {
    const own = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), '.credentials.json');
    if (!fs.existsSync(own)) throw new Error(`no sign-in: no token in the environment and no ${own}`);
    fs.copyFileSync(own, path.join(configDir, '.credentials.json'));
  }
  const state = { hasCompletedOnboarding: true, theme: 'dark', projects: { [repo.replace(/\\/g, '/')]: { hasTrustDialogAccepted: true } } };
  fs.writeFileSync(path.join(configDir, '.claude.json'), JSON.stringify(state));
}

async function main() {
  if (process.platform !== 'win32') throw new Error('the Windows boundary needs Windows');
  const out = (m) => require(path.join(ROOT, 'out', m));
  const { confinePlan, confinedConfigDir, prepareWindows } = out('dispatch/windowsBoundary');
  const { ClaudeSessionReader, attributeSessions } = out('dispatch/claudeSessions');
  const { nodeSessionFiles } = out('dispatch/claudeSessionFiles');
  const { claudeSessionsDir } = out('dispatch/claudeConfigDir');
  const { sessionAskedFromDisk } = out('dispatch/sessionAsked');
  const { reconcileBead } = out('dispatch/reconcile');
  const pty = require('node-pty');

  const { tempWorkspace, removeTempWorkspace } = require('../temp-workspace.js');
  const tmp = fs.realpathSync.native(tempWorkspace('bw-question-'));
  let term;
  try {
    const { repo, worktree } = makeRepo(tmp);
    const home = path.join(tmp, 'beadweaver-home');
    const configDir = confinedConfigDir(home);
    makeConfig(configDir, repo);
    const prepared = await prepareWindows(home, ROOT);
    const plan = confinePlan({ worktree, beadsDir: path.join(repo, '.beads'), scratch: path.join(home, 'sandbox', 'tmp'), configDir, npmCache: path.join(home, 'sandbox', 'npm-cache'), gitRoot: prepared.gitRoot });
    const planFile = path.join(home, 'bin', 'check-1.txt');
    fs.writeFileSync(planFile, `${plan.lines.join('\n')}\n`);

    const session = crypto.randomUUID();
    const bead = { id: 'check-1', status: 'in_progress', labels: ['dispatch-running'], dependencies: [], metadata: { dispatch_session: session, git_worktree_path: worktree, session_boundary: 'windows' } };
    const prompt = 'Call the AskUserQuestion tool with one question, "Which colour?", with the options Red and Blue. Do nothing else.';
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('CLAUDE') || k === 'CLAUDE_CODE_OAUTH_TOKEN'));
    // Spaces are stripped from the screen: the terminal places text by cursor moves.
    let screen = '';
    term = pty.spawn(prepared.launcher, ['--plan', planFile, '--', prepared.claude, '--model', 'haiku', '--setting-sources', 'project', '--strict-mcp-config', '--session-id', session, prompt], { name: 'xterm-256color', cols: 140, rows: 40, cwd: worktree, env });
    term.onData((d) => {
      screen = (screen + d.replace(/\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007]*\u0007/g, '').replace(/\s+/g, '')).slice(-4000);
    });

    const reader = new ClaudeSessionReader(nodeSessionFiles(claudeSessionsDir(configDir)));
    const started = Date.now();
    let askedAt;
    for (;;) {
      await new Promise((r) => setTimeout(r, 500));
      reader.refresh();
      const now = Date.now();
      // On screen: the question is the only place both option labels stand next to their numbers.
      if (askedAt === undefined && /1\.Red/.test(screen) && /2\.Blue/.test(screen)) {
        askedAt = now;
        console.log('the question is on screen');
      }
      const found = attributeSessions(reader.sessions(), [bead], { now }, (s) => sessionAskedFromDisk(s, configDir));
      const proposal = reconcileBead(bead, {
        live: found.live.has(bead.id),
        sessionStatus: found.waiting.has(bead.id) ? 'waiting' : found.working.has(bead.id) ? 'busy' : undefined,
        sessionDeadTurn: found.deadTurn.has(bead.id),
        verifyInFlight: false,
        now,
        graceMs: LIMIT_MS,
      });
      if (proposal.kind === 'session-waiting') {
        const s = reader.sessions().find((x) => x.sessionId === session);
        console.log(`session file: status ${s.status}, waitingFor ${s.waitingFor}`);
        console.log(`transcript holds the question: ${sessionAskedFromDisk(s, configDir) !== false}`);
        console.log(`PASS: the bead goes to ${proposal.relabel.to} (${proposal.relabel.waitingReason})${askedAt === undefined ? '' : ` ${((now - askedAt) / 1000).toFixed(1)} s after the question showed`}`);
        return;
      }
      const late = askedAt === undefined ? now - started > START_LIMIT_MS : now - askedAt > LIMIT_MS;
      if (late) {
        const what = askedAt === undefined ? 'the session asked nothing' : `the bead still reads ${bead.labels} after ${LIMIT_MS / 1000} s`;
        throw new Error(`${what}; session ${JSON.stringify(reader.sessions())}; screen ${screen.slice(-600)}`);
      }
    }
  } finally {
    try {
      term?.kill();
    } catch {
      /* already gone */
    }
    await new Promise((r) => setTimeout(r, 1500));
    // The sign-in copy goes first: a locked folder, or BW_KEEP_TEMP, must not leave it behind.
    fs.rmSync(path.join(tmp, 'beadweaver-home', 'sandbox', 'claude-config', '.credentials.json'), { force: true });
    removeTempWorkspace(tmp);
  }
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(`FAIL: ${e.message}`);
    process.exit(1);
  },
);
