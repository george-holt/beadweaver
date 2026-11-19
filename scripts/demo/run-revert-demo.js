#!/usr/bin/env node
'use strict';

/*
 * bw-zwmx.5: the demo of the bw-zwmx epic -- a break caught after merge is found and reverted without the human.
 *
 *   npm run demo:revert            (writes docs/demos/bw-zwmx/: screenshots + walkthrough.md)
 *   node scripts/demo/run-revert-demo.js [--out <dir>]
 *
 * A scripted run in a scratch git repo (a local bare origin) with the real code of bw-zwmx.1-4 and the real merge queue:
 *   1. three beads merge through the cheap gate; one of them breaks a test only the slow suite runs;
 *   2. the interval run (IntervalChecks) goes red and files a red-main bead;
 *   3. the bisect (locateCulprits) names the commit and its bead; respondToRedMain (revert) makes a revert bead;
 *   4. the merge queue lands the revert through its ordinary gate;
 *   5. the reconciler's return step (revertReturns/applyRevertReturn) reopens the culprit with the reason and closes
 *      the red-main bead; the next interval run is green.
 * Then a second, short run under onPostMergeFailure: fixForward, where nothing is reverted and the red-main bead is
 * linked to its culprit.
 *
 * Only the issue store (the in-memory fake the integration tests use) and the "slow suite" (a 20-line script) are
 * stand-ins. Screenshots are the REAL bead panel (renderBeadPanel) rendered to a page and shot headless by Edge/Chrome:
 * not a VS Code window, so colours are approximate; content and layout are the renderer's.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const out = (p) => require(path.join(ROOT, 'out', p));

const { renderBeadPanel } = out('views/beadPanelHtml.js');
const { respondToRedMain } = out('dispatch/autoRevert.js');
const { gitCommits, locateCulprits } = out('dispatch/culprit.js');
const { fileRedMain, IntervalChecks } = out('dispatch/intervalChecks.js');
const { gitQueueGit, gitRevertGit } = out('dispatch/mergeGit.js');
const { MergeQueue } = out('dispatch/mergeQueue.js');
const { gitVerifyWorkspace } = out('dispatch/verifyWorkspace.js');
const { applyRevertReturn, revertReturns } = out('dispatch/reconcile.js');
const { MemoryBackend, queuedBead } = out('test/fakes/memoryBackend.js');

const FAILING_TITLE = 'greeting keeps the name';

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function removeTree(dir) {
  const clear = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) clear(full);
      else fs.chmodSync(full, 0o666);
    }
  };
  try {
    clear(dir);
  } catch {
    // already gone
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

/** The stand-in "slow suite": prints `not ok - <title>` for each failing check, exit 1 if any (what a slow integration suite does). */
const SUITE = `const { greet } = require('./src/greeting.js');
const checks = [
  ['greeting keeps the name', () => greet('Ada').includes('Ada')],
  ['greeting ends with an exclamation mark', () => greet('Ada').endsWith('!')],
];
let bad = 0;
for (const [title, ok] of checks) {
  if (ok()) console.log('ok - ' + title);
  else { console.log('not ok - ' + title); bad++; }
}
process.exit(bad ? 1 : 0);
`;
/** The cheap gate every merge runs: it does not exercise the greeting at all, which is the point. */
const CHEAP = `const fs = require('fs');
for (const f of ['src/greeting.js', 'suite.js']) { if (!fs.existsSync(f)) { console.error('missing ' + f); process.exit(1); } }
console.log('cheap gate ok');
`;
const GREETING = `exports.greet = (name) => 'Hello, ' + name + '!';\n`;

function commit(repo, file, content, message) {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), content);
  git(repo, 'add', file);
  git(repo, 'commit', '-q', '-m', message);
}

function makeRepo(root) {
  const origin = path.join(root, 'origin.git');
  const repo = path.join(root, 'repo');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(root, 'init', '-q', '-b', 'main', repo);
  git(repo, 'config', 'user.name', 'Beadweaver demo');
  git(repo, 'config', 'user.email', 'demo@localhost');
  git(repo, 'config', 'commit.gpgsign', 'false');
  git(repo, 'remote', 'add', 'origin', origin);
  fs.appendFileSync(path.join(repo, '.git', 'info', 'exclude'), '.beads/\n');
  commit(repo, 'src/greeting.js', GREETING, 'Add the greeting');
  commit(repo, 'suite.js', SUITE, 'Add the slow suite');
  commit(repo, 'cheap.js', CHEAP, 'Add the cheap gate');
  git(repo, 'push', '-q', '-u', 'origin', 'main');
  return repo;
}

/** A bead branch in its own worktree with one commit, handed off and queued (`dispatch-merging`). */
function beadBranch(repo, id, title, file, content) {
  const wt = path.join(repo, '.beads', 'worktrees', id).split(path.sep).join('/');
  git(repo, 'worktree', 'add', '-q', '-b', `bead/${id}`, wt, 'main');
  git(wt, 'config', 'user.name', 'Beadweaver demo');
  git(wt, 'config', 'user.email', 'demo@localhost');
  git(wt, 'config', 'commit.gpgsign', 'false');
  commit(wt, file, content, `${title} (${id})`);
  return queuedBead(id, wt, { title, description: `${title}.`, issueType: 'task' });
}

/** The interval run's `run`: the suite in a clean checkout of `sha` (a real `git worktree`), titles read from its output. */
function suiteRunner(repo) {
  return async (sha) => {
    const dir = require('../temp-workspace.js').tempWorkspace('bw-revert-run-');
    try {
      git(repo, 'worktree', 'add', '-q', '--detach', dir, sha);
      let stdout = '';
      let failed = false;
      try {
        stdout = execFileSync(process.execPath, ['suite.js'], { cwd: dir, encoding: 'utf8' });
      } catch (err) {
        failed = true;
        stdout = String(err.stdout ?? '');
      }
      const failingTests = stdout.split('\n').filter((l) => l.startsWith('not ok - ')).map((l) => l.slice('not ok - '.length));
      return { failingTests, failedCommands: failed && failingTests.length === 0 ? ['node suite.js'] : [] };
    } finally {
      try {
        git(repo, 'worktree', 'remove', '--force', dir);
      } catch {
        // pruned below
      }
      removeTree(dir);
      git(repo, 'worktree', 'prune');
    }
  };
}

// ---- screenshots -------------------------------------------------------------------------------------------------

const FALLBACK_VARS = `:root {
  --vscode-font-family: 'Segoe UI', sans-serif; --vscode-font-size: 13px; --vscode-foreground: #1e1e1e;
  --vscode-descriptionForeground: #717171; --vscode-panel-border: #d4d4d4; --vscode-badge-foreground: #fff;
  --vscode-badge-background: #007acc; --vscode-charts-green: #388a34; --vscode-charts-red: #d1332e;
  --vscode-editor-font-family: Consolas, monospace; --vscode-editor-background: #fff;
  --vscode-input-background: #fff; --vscode-input-foreground: #1e1e1e; --vscode-input-border: #c8c8c8;
  --vscode-button-background: #007acc; --vscode-button-foreground: #fff;
}
body { background: #fff; max-width: 980px; margin: 0 auto; padding: 8px 20px; }
.caption { background: #fff8c5; border: 1px solid #d4b106; padding: 8px 12px; margin: 8px 0 14px; font: 14px 'Segoe UI', sans-serif; color: #1e1e1e; }
`;

function browser() {
  const candidates = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  const hit = candidates.find((c) => fs.existsSync(c));
  if (!hit) throw new Error(`the screenshots are shot headless by Edge or Chrome; found neither at ${candidates.join(', ')}`);
  return hit;
}

function dependentsOf(backend, id) {
  return backend
    .snapshot()
    .filter((i) => i.dependencies.some((d) => d.dependsOnId === id))
    .map((i) => ({ id: i.id, type: i.dependencies.find((d) => d.dependsOnId === id).type }));
}

const shots = [];

/** Renders the real bead panel for `id` (as the backend holds it now) under a caption, and shoots it. */
function shootBead(ctx, name, caption, id, height = 2300) {
  const issue = ctx.backend.snapshot().find((i) => i.id === id);
  if (!issue) throw new Error(`no bead ${id} to shoot for ${name}`);
  const raw = renderBeadPanel({ kind: 'bead', issue, comments: [], dependents: dependentsOf(ctx.backend, id) });
  const html = raw.replace('</style>', `${FALLBACK_VARS}</style>`).replace('<body>', `<body><div class="caption">${caption}</div>`);
  shoot(ctx, name, caption, html, height);
}

/** A page of preformatted text (git log, run output) under a caption, shot the same way. */
function shootText(ctx, name, caption, title, text, height = 700) {
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>${FALLBACK_VARS}pre { font: 13px Consolas, monospace; background: #f3f3f3; padding: 12px; white-space: pre-wrap; } h2 { font: 600 16px 'Segoe UI', sans-serif; }</style></head><body><div class="caption">${esc(caption)}</div><h2>${esc(title)}</h2><pre>${esc(text)}</pre></body></html>`;
  shoot(ctx, name, caption, html, height);
}

function shoot(ctx, name, caption, html, height) {
  const page = path.join(ctx.work, `${name}.html`);
  const png = path.join(ctx.outDir, 'screenshots', `${name}.png`);
  fs.writeFileSync(page, html);
  fs.mkdirSync(path.dirname(png), { recursive: true });
  // its own profile: without one a running Edge/Chrome takes the request and no screenshot is written
  execFileSync(browser(), ['--headless=new', '--disable-gpu', `--user-data-dir=${path.join(ctx.work, 'browser-profile')}`, `--screenshot=${png}`, `--window-size=1040,${height}`, '--allow-file-access-from-files', `file:///${page.split(path.sep).join('/')}`], { stdio: 'ignore' });
  // headless Edge can return before the file is written
  for (let i = 0; i < 100 && !fs.existsSync(png); i++) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
  if (!fs.existsSync(png)) throw new Error(`no screenshot written for ${name}`);
  shots.push({ name, caption, file: `screenshots/${name}.png` });
}

// ---- the scenario ------------------------------------------------------------------------------------------------

async function scenario(mode, ctx) {
  const root = require('../temp-workspace.js').tempWorkspace(`bw-revert-demo-${mode}-`);
  const log = [];
  const say = (m) => {
    log.push(m);
    console.log(`  [${mode}] ${m}`);
  };
  try {
    const repo = makeRepo(root);
    const backend = new MemoryBackend([]);
    ctx.backend = backend;
    const run = suiteRunner(repo);
    const commands = ['node suite.js'];

    // the interval checks, as extension.ts wires them (same file/locate/respond sequence), with a clock that is always due
    let state = {};
    let tip = git(repo, 'rev-parse', 'HEAD');
    const worktreeDir = (id) => path.join(repo, '.beads', 'worktrees', id).split(path.sep).join('/');
    const checks = new IntervalChecks({
      commands: () => commands,
      intervalMinutes: () => 0,
      mainTip: async () => {
        git(repo, 'fetch', '-q', 'origin', 'main');
        return git(repo, 'rev-parse', 'origin/main');
      },
      run,
      file: async (titles, sha, since) => {
        await fileRedMain(backend, titles, sha, since);
        if (since) {
          await locateCulprits(backend, { commits: gitCommits(repo), run }, commands, titles);
          await respondToRedMain(mode, { backend, git: gitRevertGit(repo), worktreeDir, now: () => new Date() }, titles);
        }
      },
      state: { get: async () => state, set: async (s) => void (state = s) },
      now: () => Date.now(),
    });

    say(`interval run on the starting main: ${JSON.stringify(await checks.tick())}`);

    // three beads merge through the cheap gate; the second silently breaks a slow-suite test
    const queue = new MergeQueue({
      backend,
      git: gitQueueGit(repo),
      workspaceFor: (issue) => gitVerifyWorkspace(String(issue.metadata?.git_worktree_path)),
      commands: ['node cheap.js'],
    });
    const beads = [
      beadBranch(repo, 'bw-docs', 'Document the greeting', 'docs/greeting.md', '# Greeting\n'),
      beadBranch(repo, 'bw-shorten', 'Shorten the greeting', 'src/greeting.js', `exports.greet = () => 'Hello!';\n`),
      beadBranch(repo, 'bw-footer', 'Add a footer line to the README', 'README.md', 'Footer\n'),
    ];
    for (const b of beads) {
      backend.seed(b);
      const outcome = (await queue.process([...backend.all.values()]))[0];
      if (!outcome || outcome.kind !== 'merged') throw new Error(`${b.id} did not merge: ${JSON.stringify(outcome)}`);
      say(`${b.id} merged through the cheap gate (${outcome.kind})`);
    }
    ctx.mainLog = () => git(repo, 'log', '--first-parent', '--format=%h %s', 'origin/main');
    git(repo, 'fetch', '-q', 'origin', 'main');
    shootBead(ctx, `${mode === 'revert' ? '01' : '07'}-merged-through-the-cheap-gate`, `${mode}: bw-shorten merged through the cheap gate (it is closed, with its merged_commit). Nothing the cheap gate runs exercises the greeting.`, 'bw-shorten');

    // the interval run goes red; the bisect names the bead; the response runs
    const tick = await checks.tick();
    say(`interval run after the merges: ${JSON.stringify(tick)}`);
    if (tick.kind !== 'red') throw new Error(`expected a red interval run, got ${JSON.stringify(tick)}`);
    const red = backend.snapshot().find((i) => i.metadata && i.metadata.red_main_test === FAILING_TITLE);
    if (!red) throw new Error('no red-main bead was filed');
    say(`red-main bead ${red.id}: culprit_bead=${red.metadata.culprit_bead}, culprit_commit=${String(red.metadata.culprit_commit).slice(0, 10)}`);
    if (red.metadata.culprit_bead !== 'bw-shorten') throw new Error(`the bisect named ${red.metadata.culprit_bead}, not bw-shorten`);

    if (mode === 'fixForward') {
      shootBead(ctx, '08-fix-forward-linked-to-its-culprit', `fixForward: the red-main bead is the fix bead. It is linked caused-by bw-shorten (still merged, nothing reverted), carries the bisect result in its notes, and is ready to dispatch.`, red.id);
      shootText(ctx, '09-fix-forward-main-untouched', 'fixForward: main still has the culprit; no revert bead exists.', 'git log --first-parent origin/main; beads', `${ctx.mainLog()}\n\nbeads: ${backend.snapshot().map((i) => `${i.id} [${i.status}]`).join(', ')}`);
      return { log, red };
    }

    shootBead(ctx, '02-interval-run-red-and-bisected', `The interval run went red; Beadweaver filed this red-main bead and the bisect filled in culprit_commit and culprit_bead (bw-shorten) -- nobody searched.`, red.id);
    const revertBead = backend.snapshot().find((i) => i.metadata && i.metadata.reverts_commit);
    if (!revertBead) throw new Error('no revert bead was made');
    say(`revert bead ${revertBead.id} made, branch ${revertBead.metadata.git_branch}`);
    shootBead(ctx, '03-revert-bead-queued', `onPostMergeFailure: revert (the default) made ${revertBead.id} on its own: a bead branch holding git revert of the culprit commit, a system-written handoff, dispatch-merging. No approval step.`, revertBead.id);

    // the revert goes through the queue as an ordinary change, with the same gate
    const landed = (await queue.process([...backend.all.values()]))[0];
    if (!landed || landed.kind !== 'merged') throw new Error(`the revert did not merge: ${JSON.stringify(landed)}`);
    git(repo, 'fetch', '-q', 'origin', 'main');
    say(`${revertBead.id} merged through the queue`);
    shootText(ctx, '04-revert-landed-on-main', 'The queue landed the revert as an ordinary squash commit. Later work (the README footer) is kept; only the culprit change is gone.', 'git log --first-parent origin/main', ctx.mainLog());

    // the reconciler's return step: reopen the culprit with the reason; close the red-main bead
    const issues = backend.snapshot();
    const returns = revertReturns(issues);
    if (returns.length !== 1) throw new Error(`expected one revert return, got ${returns.length}`);
    for (const r of returns) {
      await applyRevertReturn(backend, issues.find((i) => i.id === r.culpritId), r);
    }
    say('culprit returned to its agent, red-main bead closed');
    shootBead(ctx, '05-culprit-returned-to-its-agent', `bw-shorten is back: reopened and ready for its agent, with the failing test, the bisect result and the revert commit as its reason (failure_reason and notes). The human found nothing.`, 'bw-shorten');
    shootBead(ctx, '06-red-main-closed-citing-the-revert', `The red-main bead closed itself, citing the revert; the next interval run on the new main is green.`, red.id);
    const after = await checks.tick();
    say(`interval run after the revert: ${JSON.stringify(after)}`);
    if (after.kind !== 'green') throw new Error(`expected a green interval run after the revert, got ${JSON.stringify(after)}`);
    return { log, red, revertBead };
  } finally {
    try {
      removeTree(root);
    } catch (err) {
      console.warn(`could not remove ${root}: ${err.message}`);
    }
  }
}

function walkthrough(outDir, results) {
  const section = (prefix, title, text) =>
    `## ${title}\n\n${text}\n\n${shots.filter((s) => s.name.slice(0, 2) >= prefix[0] && s.name.slice(0, 2) <= prefix[1]).map((s, i) => `${i + 1}. ![${s.name}](${s.file})\n   ${s.caption}`).join('\n\n')}\n`;
  const body = `# bw-zwmx: a post-merge break is found and reverted without the human

Made by \`npm run demo:revert\` ([scripts/demo/run-revert-demo.js](../../../scripts/demo/run-revert-demo.js)). It runs the real
bisect, revert, merge queue and return-to-agent code (bw-zwmx.1-4) in a scratch git repo with a local bare origin; only the
issue store (the in-memory fake the integration tests use) and the "slow suite" (a 20-line script that prints \`not ok - <title>\`)
are stand-ins. The screenshots are the real bead panel rendered to a page and shot headless -- not a VS Code window, so colours
are approximate; the content and layout are the renderer's.

${section(['01', '06'], 'Run 1: onPostMergeFailure: revert (the default)', 'Three beads merge through the cheap gate. One of them ("Shorten the greeting") makes the greeting drop the name, which only the slow suite checks.')}
${section(['07', '09'], 'Run 2: onPostMergeFailure: fixForward', 'Same break, same bisect; this time nothing is reverted and the red-main bead is linked to its culprit instead.')}
## What to judge

- The slow-suite break is found by the interval run, and the culprit bead and commit are named by the bisect, with no human search.
- The revert lands through the ordinary queue gate; the culprit comes back to its agent with the reason.
- Under fixForward the red-main bead is linked \`caused-by\` its culprit and nothing is reverted.

## Run output

\`\`\`
${results.map((r) => r.log.join('\n')).join('\n---\n')}
\`\`\`
`;
  fs.writeFileSync(path.join(outDir, 'walkthrough.md'), body);
}

async function main() {
  const argv = process.argv.slice(2);
  const outIdx = argv.indexOf('--out');
  const outDir = path.resolve(outIdx >= 0 ? argv[outIdx + 1] : path.join(ROOT, 'docs', 'demos', 'bw-zwmx'));
  fs.mkdirSync(path.join(outDir, 'screenshots'), { recursive: true });
  const work = require('../temp-workspace.js').tempWorkspace('bw-revert-pages-');
  const ctx = { outDir, work, backend: undefined, mainLog: () => '' };
  try {
    const results = [];
    console.log('Run 1: onPostMergeFailure: revert');
    results.push(await scenario('revert', ctx));
    console.log('Run 2: onPostMergeFailure: fixForward');
    results.push(await scenario('fixForward', ctx));
    walkthrough(outDir, results);
    console.log(`Wrote ${shots.length} screenshots and walkthrough.md to ${outDir}`);
  } finally {
    try {
      removeTree(work); // headless Edge can still hold its profile lockfile for a moment
    } catch (err) {
      console.warn(`could not remove ${work}: ${err.message}`);
    }
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Revert demo failed:', err);
    process.exit(1);
  });
}
