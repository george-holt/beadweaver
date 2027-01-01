import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

/**
 * The static audit of runtime paths (bw-xyye; docs/design/clean-install.md section 9). Beadweaver is installed into repos
 * that are not its own, so a path production code builds under the open workspace or the user's home must lead to
 * something the extension ships, creates or reads only when present. This test walks the non-test files under src/ and
 * lists every such path, then fails on one that is not in ALLOWED below, and on an ALLOWED entry nothing matches any more.
 * A new path is a decision: add an entry saying why it is safe, or fix the code. There is deliberately no `leak` class: a
 * path that assumes a file only the Beadweaver repo has is fixed (or made to degrade) before it lands.
 *
 * What counts as a path (both read from text, so a path built from a variable at run time is not seen):
 *   join      `path.join(...)` / `path.resolve(...)` / `path.posix.join(...)` / a bare `join(...)` whose arguments include a
 *             literal file or folder name (a separator such as ', ' or a mkdtemp prefix ending in '-' is not one);
 *   repo path a string literal that starts with `scripts/`, `docs/`, `kit/` or `.claude/kit` (or `./` before one): a file
 *             of the Beadweaver repo named by relative path.
 */
const ROOT = path.resolve(__dirname, '..', '..', '..');

export type PathClass = 'shipped' | 'opt-in';

export interface Allowed {
  /** File under src/, forward slashes. */
  file: string;
  /** The literal segments of each path in that file, as `a/b/c` (a join) or the literal itself (a repo path). */
  paths: readonly string[];
  /** `shipped`: the extension's own file, a file it creates, or one git/bd/Claude Code itself keeps in every repo or home. `opt-in`: read only when present, and its absence degrades (never fails). */
  kind: PathClass;
  why: string;
}

const BEADS = 'every repo the extension works in has a `.beads` folder (it is what opens the cockpit); the path is bd\'s own store, not a Beadweaver file';
const HOME = 'under Beadweaver\'s own home (`~/.beadweaver`, `beadweaverHome()`), which the extension creates';
const GIT = 'git\'s own layout, present in every repo';
const CLAUDE_HOME = 'Claude Code\'s own state under its config dir, which holds the sign-in the install requires; read only';
const EXT_ROOT = 'resolved from `context.extensionUri` / the extension root, never from the workspace';
const STORAGE = 'under `context.globalStorageUri`, the extension\'s own per-user storage';
const COMMON = 'under `<git-common-dir>/beadweaver/`, a folder the extension creates inside the repo\'s own .git';

export const ALLOWED: readonly Allowed[] = [
  { file: 'backend/bdBackend.ts', paths: ['.claude/kit/config.json'], kind: 'opt-in', why: 'read only to learn whether the repo opted into the `bw-` id format; absent means bd\'s own ids are kept' },
  { file: 'backend/bdBackend.ts', paths: ['graph.json', 'metadata.json', 'value.txt', 'editor.cjs'], kind: 'shipped', why: 'files the extension writes inside its own mkdtemp scratch folder under os.tmpdir() and removes' },
  { file: 'backend/bdBackend.ts', paths: ['.beads'], kind: 'shipped', why: BEADS },
  { file: 'backend/bdServe.ts', paths: ['.beads', 'dolt/proxy.pid'], kind: 'shipped', why: `${BEADS}; \`dolt/proxy.pid\` is bd's own record of its db-proxy, read to stop a proxy that lost its database (bw-rzdq)` },
  { file: 'backend/cityStore.ts', paths: ['supervisor.toml'], kind: 'opt-in', why: 'Gas City home, read only when the Gas City engine is selected' },
  { file: 'backend/repositoryPath.ts', paths: ['stores/.beads'], kind: 'shipped', why: HOME },
  { file: 'backend/snapshotFile.ts', paths: ['.beads'], kind: 'shipped', why: BEADS },
  { file: 'backend/setupReconcile.ts', paths: ['.beads', 'config.yaml', '.git'], kind: 'shipped', why: `${BEADS}; ${GIT} (an existence check that tells the read-back the folder is a repository now, bw-pwys); Save choice on the setup page checks whether the store is tracked, in the checkout or missing, and moves it to the user's home when Stealth on asks for that` },
  { file: 'backend/stealth.ts', paths: ['info/exclude'], kind: 'shipped', why: `${GIT}; Stealth mode adds its ignore lines there instead of the tracked .gitignore` },
  { file: 'backend/stealth.ts', paths: ['.beads/config.yaml'], kind: 'shipped', why: `bd's own config under the user's home (\`os.homedir()\`), read to learn bd's global settings` },
  { file: 'backend/stealth.ts', paths: ['.gitconfig'], kind: 'opt-in', why: 'the user\'s own git config, copied into a scratch HOME for Stealth git calls when present' },
  { file: 'backend/storageCollision.ts', paths: ['.beads/metadata.json', '.beads/config.yaml'], kind: 'shipped', why: BEADS },
  { file: 'backend/storageProfile.ts', paths: ['.git', 'commondir', '.beads', 'metadata.json', 'config.yaml', 'embeddeddolt', 'dolt', 'issues.jsonl'], kind: 'shipped', why: `${GIT}, and bd's own store layout (${BEADS})` },
  { file: 'backend/storageProfile.ts', paths: ['.beads/shared-server/dolt'], kind: 'shipped', why: 'bd\'s shared-server store under the user\'s home, read to tell which store bd is using' },
  { file: 'backend/syncNotice.ts', paths: ['.beads', 'config.yaml'], kind: 'shipped', why: BEADS },
  { file: 'cli/bw.ts', paths: ['.vscode/settings.json'], kind: 'opt-in', why: 'the `bw` command reads the workspace\'s VS Code settings when present; absent means the defaults' },
  { file: 'dispatch/beadWorkspaces.ts', paths: ['info/exclude'], kind: 'shipped', why: GIT },
  { file: 'dispatch/beadWorkspaces.ts', paths: ['.beads', 'metadata.json', 'redirect', '.beads/worktrees'], kind: 'shipped', why: `${BEADS}; \`.beads/worktrees/<id>\` is the folder the extension creates for each bead's worktree` },
  { file: 'dispatch/capacity.ts', paths: ['vendor/node_modules/@anthropic-ai/claude-agent-sdk'], kind: 'shipped', why: `the vendored Claude Agent SDK, ${EXT_ROOT}` },
  { file: 'dispatch/claudeConfigDir.ts', paths: ['.claude', 'sessions'], kind: 'shipped', why: CLAUDE_HOME },
  { file: 'dispatch/commandShadow.ts', paths: ['.claude/commands', '.claude/skills/SKILL.md', 'commands', 'skills/SKILL.md', 'plugins/installed_plugins.json'], kind: 'opt-in', why: 'looked for only to warn about a command or skill that shadows `/bw-dispatch`; nothing found means no warning' },
  { file: 'dispatch/configConflicts.ts', paths: ['managed-settings.json', 'CLAUDE.md', 'plugins/installed_plugins.json'], kind: 'opt-in', why: 'read only to tell the user their Claude Code settings may conflict; absent means no notice' },
  { file: 'dispatch/folderTrust.ts', paths: ['.claude.json'], kind: 'shipped', why: CLAUDE_HOME },
  { file: 'dispatch/folderTrust.ts', paths: ['.git', 'commondir'], kind: 'shipped', why: `${GIT}; read only, to find the main checkout a worktree belongs to, which is the folder Claude Code keys its trust on (bw-rjhq)` },
  { file: 'dispatch/installCommands.ts', paths: ['.claude/commands'], kind: 'shipped', why: 'the workspace folder Install Commands writes into, after the user agrees; nothing is written otherwise' },
  { file: 'dispatch/mergeGit.ts', paths: ['.git'], kind: 'shipped', why: GIT },
  { file: 'dispatch/beadWorkspaces.ts', paths: ['node_modules'], kind: 'opt-in', why: 'its links are removed before a discarded worktree is; none means nothing to remove' },
  { file: 'dispatch/sharedDependencies.ts', paths: ['shared-deps', 'users'], kind: 'shipped', why: HOME },
  { file: 'dispatch/sharedDependencies.ts', paths: ['node_modules', '.package-lock.json', '.bin', 'package.json', '.npmrc'], kind: 'opt-in', why: 'npm\'s own files, read only for a repo that has a lockfile; `.npmrc` is copied for the install when present' },
  { file: 'dispatch/mergeGit.ts', paths: ['scripts/kit/install.js'], kind: 'opt-in', why: 'the kit installer runs only when the squashed tree ships it (`exists(...)` at the call); a customer repo has none, so the step is skipped' },
  { file: 'dispatch/mergeGit.ts', paths: ['kit/'], kind: 'opt-in', why: 'a git pathspec for `git diff --name-only`; a repo with no `kit/` matches nothing, so the kit step is skipped' },
  { file: 'dispatch/toolVersion.ts', paths: ['kit/'], kind: 'opt-in', why: 'a git pathspec (`kit/`, `pack/`) counting guardrail-touching commits; a repo with neither counts zero. The git call itself runs against the open workspace\'s repo instead of the Beadweaver checkout, which is bw-ywkp\'s bug, not a path' },
  { file: 'dispatch/mergeGit.ts', paths: ['docs/demos/'], kind: 'opt-in', why: 'a pattern matched against changed file names, never opened as a path' },
  { file: 'dispatch/pluginDir.ts', paths: ['plugin'], kind: 'shipped', why: `the shipped plugin folder, ${EXT_ROOT}` },
  { file: 'dispatch/sessionTranscript.ts', paths: ['projects'], kind: 'shipped', why: `${CLAUDE_HOME} (the transcript of a dispatched session)` },
  { file: 'dispatch/stableScripts.ts', paths: ['scripts/dispatch', 'kit/hooks/lib', 'kit/scripts', 'scripts/dispatch/handoff.js'], kind: 'shipped', why: `the scripts the VSIX carries, ${EXT_ROOT}; mirrored into the extension's storage` },
  { file: 'dispatch/storeRestore.ts', paths: ['dolt-backup.json'], kind: 'shipped', why: `${BEADS}; a file bd's backup writes` },
  { file: 'dispatch/storeRestore.ts', paths: ['s', 'backup'], kind: 'shipped', why: 'the two folders inside the scratch directory a restore from a remote makes in the OS temp dir (`bw-rr-*`), removed when the restore ends' },
  { file: 'dispatch/toolVersion.ts', paths: ['tool.json'], kind: 'opt-in', why: `${HOME}; read to compare the installed tool's commit, and a missing file means it was never promoted` },
  { file: 'dispatch/verifyWorkspace.ts', paths: ['vscode-test-cache'], kind: 'shipped', why: HOME },
  { file: 'dispatch/verifyWorkspace.ts', paths: ['node_modules', 'package-lock.json', '.vscode-test'], kind: 'opt-in', why: 'looked at in a clean checkout to decide whether to install dependencies before the gate commands; a repo without them skips the install' },
  { file: 'dispatch/verifyWorkspace.ts', paths: ['beadweaver/verify-logs', 'beadweaver/runs', 'beadweaver/verify-passes'], kind: 'shipped', why: COMMON },
  { file: 'dispatch/verifyWorkspace.ts', paths: ['scripts/select-tests.js'], kind: 'opt-in', why: 'selects tests only in a checkout that ships the selector (stat first, `undefined` otherwise); any other project runs its gate commands alone' },
  { file: 'extension.ts', paths: ['.vscode/settings.json'], kind: 'opt-in', why: 'read for the workspace\'s own Beadweaver settings; absent means the defaults' },
  { file: 'extension.ts', paths: ['settings.json', '.claude/settings.json', '.claude/settings.local.json'], kind: 'opt-in', why: 'read to detect settings that would override the dispatch isolation, and for the user\'s `tui` value; absent means nothing to report' },
  { file: 'extension.ts', paths: ['sessions', 'main-baseline'], kind: 'shipped', why: STORAGE },
  { file: 'dispatch/boundary.ts', paths: ['metadata.json', 'config.yaml', 'dolt-server.port', '.beads/shared-server/dolt-server.port', 'embeddeddolt'], kind: 'shipped', why: `bd's own store layout, read to tell how a sandboxed session reaches it (${BEADS})` },
  { file: 'dispatch/boundary.ts', paths: ['bw-media'], kind: 'shipped', why: `${BEADS}; \`.beads/bw-media\` is the demo folder a session may write, created by the extension` },
  { file: 'dispatch/boundary.ts', paths: ['sockets', 'sandbox/npm-cache'], kind: 'shipped', why: HOME },
  { file: 'dispatch/boundary.ts', paths: ['.git', 'objects', 'refs/heads/bead', 'logs/refs/heads/bead', 'beadweaver/state', 'beadweaver/runs'], kind: 'shipped', why: `${GIT}; the worktree's pointer file, and the folders of the main .git a sealed session may write (bw-dhns.12)` },
  { file: 'dispatch/windowsBoundary.ts', paths: ['.git', 'commondir', 'gitdir'], kind: 'shipped', why: `${GIT}; the pointer files of a bead worktree, which a confined session may not change` },
  { file: 'dispatch/windowsBoundary.ts', paths: ['bw-media', 'embeddeddolt'], kind: 'shipped', why: `${BEADS}; folders a confined session may write, created by the extension` },
  { file: 'dispatch/windowsBoundary.ts', paths: ['sandbox', 'sandbox/claude-config', 'sandbox/git', 'tmp', 'npm-cache', 'bin', 'plans', '.credentials.json', '.claude.json'], kind: 'shipped', why: `${HOME}; .credentials.json is Claude Code's sign-in in the confined sessions' config folder, only looked for, and .claude.json its state file there, where setup is marked done once it holds a sign-in (bw-rjhq)` },
  { file: 'dispatch/windowsBoundary.ts', paths: ['bin/bash.exe', 'usr/bin/bash.exe', 'mingw64/bin/git.exe'], kind: 'shipped', why: 'Git for Windows\' own layout under the installed Git root, which the boundary requires' },
  { file: 'dispatch/windowsBoundary.ts', paths: ['scripts/launcher/build.js'], kind: 'shipped', why: `the launcher's build, ${EXT_ROOT}` },
  { file: 'extension.ts', paths: ['.claude.json', 'sandbox/git'], kind: 'shipped', why: `${HOME}: the confined sessions' Claude Code state file, and the private Git's folder, looked for at activation` },
  { file: 'dispatch/stableScripts.ts', paths: ['dispatch-scripts'], kind: 'shipped', why: STORAGE },
  { file: 'extension.ts', paths: ['current-validations.json'], kind: 'shipped', why: `the validations table handed to the setup session, ${STORAGE}` },
  { file: 'backend/folderState.ts', paths: ['.beads'], kind: 'shipped', why: BEADS },
  { file: 'extension.ts', paths: ['scripts/dispatch/write-gate.js'], kind: 'shipped', why: `the hook that bounds Write and Edit on a Linux session, under the staged scripts or ${EXT_ROOT}` },
  { file: 'extension.ts', paths: ['scripts/set-gate-commands.js'], kind: 'shipped', why: `the script that writes the gate commands, ${EXT_ROOT}` },
  { file: 'extension.ts', paths: ['plugin'], kind: 'shipped', why: `the shipped plugin folder, ${EXT_ROOT}` },
  { file: 'extension.ts', paths: ['ClaudeCode'], kind: 'opt-in', why: 'the managed-settings folder under Program Files, read to warn about enterprise policy; absent means no warning' },
  { file: 'extension.ts', paths: ['.beads', '.beads/worktrees'], kind: 'shipped', why: BEADS },
  { file: 'extension.ts', paths: ['main-ci-logs'], kind: 'shipped', why: `the failed-job logs of main's GitHub CI runs (bw-pwhm), ${STORAGE}` },
  { file: 'extension.ts', paths: ['beadweaver-ci-logs'], kind: 'shipped', why: 'a folder under os.tmpdir() the extension creates for downloaded CI logs' },
  { file: 'extension.ts', paths: ['.claude/commands'], kind: 'shipped', why: `the commands folder inside the extension, ${EXT_ROOT}` },
  { file: 'gates/gitPort.ts', paths: ['index'], kind: 'shipped', why: 'a scratch git index inside an mkdtemp folder under os.tmpdir()' },
  { file: 'gates/writePolicy.ts', paths: ['settings.json'], kind: 'shipped', why: HOME },
  { file: 'metrics/actionLatency.ts', paths: ['metrics/latency'], kind: 'shipped', why: HOME },
  { file: 'metrics/commandStalls.ts', paths: ['metrics/command-stalls'], kind: 'shipped', why: HOME },
  { file: 'metrics/stallProbes.ts', paths: ['.beads', 'metadata.json', 'dolt-server.port', '.beads/shared-server/dolt-server.port'], kind: 'shipped', why: `${BEADS}; read to find where the Dolt server listens, and no port file means no probe` },
  { file: 'metrics/deployLog.ts', paths: ['deploys.jsonl'], kind: 'shipped', why: HOME },
  { file: 'metrics/eventLoop.ts', paths: ['metrics/event-loop'], kind: 'shipped', why: HOME },
  { file: 'metrics/freezeProfiler.ts', paths: ['metrics/freeze-profiles'], kind: 'shipped', why: HOME },
  { file: 'metrics/gitNetwork.ts', paths: ['.beadweaver', 'metrics/git-network'], kind: 'shipped', why: HOME },
  { file: 'metrics/guardFriction.ts', paths: ['metrics/last-run.json', 'metrics/guard-friction-report.txt', 'metrics'], kind: 'shipped', why: HOME },
  { file: 'metrics/hostCollector.ts', paths: ['scripts/metrics/host.js'], kind: 'opt-in', why: 'an existence check: the host collector samples only for a workspace that has the host report to read the samples; a customer repo has none and nothing runs' },
  { file: 'metrics/guardFriction.ts', paths: ['scripts/metrics'], kind: 'opt-in', why: 'the guard-friction check runs only when `guards.js` and `friction-file.js` exist in the workspace (`hasScripts` in guardFriction.ts); a customer repo has neither and the check never starts' },
  { file: 'metrics/guardFriction.ts', paths: ['.claude/projects'], kind: 'opt-in', why: 'Claude Code\'s transcript folders under the user\'s home, read for the friction report; absent means no transcripts' },
  { file: 'settings/machineSettings.ts', paths: ['machine.json'], kind: 'shipped', why: HOME },
  { file: 'settings/projectFolder.ts', paths: ['stores', 'projects'], kind: 'shipped', why: HOME },
  { file: 'settings/projectFolder.ts', paths: ['.git'], kind: 'shipped', why: GIT },
  { file: 'settings/ownWrites.ts', paths: ['projects'], kind: 'shipped', why: HOME },
  { file: 'views/setupSave.ts', paths: ['.git'], kind: 'shipped', why: `${GIT}; an existence check at Save, because the page read the folder when it opened and a repository created by the first approval is not in that read (bw-xggx)` },
  { file: 'backend/folderFacts.ts', paths: ['.git'], kind: 'shipped', why: `${GIT}; an existence check that decides whether the setup page offers to run git init` },
  { file: 'settings/settingsLayers.ts', paths: ['settings.json'], kind: 'shipped', why: HOME },
  { file: 'views/decisionPanel.ts', paths: ['docs/demos'], kind: 'opt-in', why: 'the legacy demo folder, listed only to show demos a bead committed there; none means none shown' },
  { file: 'views/decisionPanel.ts', paths: ['docs/demos/'], kind: 'opt-in', why: 'same as above: read from the main checkout when present' },
  { file: 'views/metricsStatus.ts', paths: ['metrics/breaches.json'], kind: 'shipped', why: HOME },
  { file: 'views/selectRepository.ts', paths: ['.beads'], kind: 'shipped', why: BEADS },
  { file: 'closeout/evidence.ts', paths: ['docs/demos/', 'docs/design/'], kind: 'opt-in', why: 'evidence a bead\'s own diff names; a path that does not exist is reported as missing, never required' },
  { file: 'closeout/reportStore.ts', paths: ['docs/closeouts'], kind: 'shipped', why: 'the folder an epic closeout report is written to, created on write' },
  { file: 'dispatch/demoMedia.ts', paths: ['docs/demos'], kind: 'opt-in', why: 'the legacy demo folder, read only when it exists (the current one is under `.beads/bw-media`)' },
  { file: 'dispatch/explainerValidations.ts', paths: ['scripts/demo/explainer/', 'scripts/demo/promo/'], kind: 'opt-in', why: 'patterns matched against a bead\'s changed file names to decide whether a validation applies; never opened' },
  { file: 'dispatch/launcher.ts', paths: ['scripts/dispatch/handoff.js'], kind: 'opt-in', why: 'only the fallback text of a resume reminder when no shipped handoff script is passed; the extension always passes `resolveHandoffScript`\'s path (stableScripts.ts), so the relative form reaches a customer repo only in a dev checkout' },
  { file: 'dispatch/stealthLeaks.ts', paths: ['docs/demos/'], kind: 'opt-in', why: 'a pattern matched against changed file names, never opened' },
  { file: 'gates/decisionReview.ts', paths: ['docs/decisions.md', 'docs/decisions/'], kind: 'opt-in', why: 'patterns matched against changed file names to see whether a bead touched the decision log; never opened' },
];

/** A literal file or folder name: not a separator (', ', '\n', ''), a mkdtemp prefix (ends in '-'), or an encoding name. */
function isSegment(s: string): boolean {
  return /^[.\w@][\w.@/-]*$/.test(s) && !/-$/.test(s) && !/^utf-?8$/i.test(s);
}

const JOIN = /(?<![.\w])(?:path\.(?:posix\.|win32\.)?(?:join|resolve)|join)\(([^()]*(?:\([^()]*\)[^()]*)*)\)/g;
const LITERAL = /(['"`])((?:\\.|(?!\1).)*)\1/g;
const REPO_PATH = /^(?:\.\/)?(?:scripts|docs|kit|\.claude\/kit)\//;

function tsFiles(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'test') { tsFiles(p, out); }
    } else if (e.name.endsWith('.ts') && !e.name.endsWith('.d.ts')) {
      out.push(p);
    }
  }
  return out;
}

/** Every `file :: path` the non-test files of `srcDir` build (see the header), once each, in file order. */
export function runtimePaths(srcDir: string): string[] {
  const found = new Set<string>();
  for (const file of tsFiles(srcDir)) {
    const rel = path.relative(srcDir, file).split(path.sep).join('/');
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) { continue; }
      for (const m of line.matchAll(JOIN)) {
        const segs = [...m[1].matchAll(LITERAL)].map((x) => x[2]).filter(isSegment);
        if (segs.length > 0) { found.add(`${rel} :: ${segs.join('/')}`); }
      }
      for (const m of line.matchAll(LITERAL)) {
        const text = m[2].split('${')[0];
        if (REPO_PATH.test(text)) { found.add(`${rel} :: ${text.replace(/^\.\//, '')}`); }
      }
    }
  }
  return [...found];
}

/** The entry that lists exactly this `file :: path`, if any. Exact, so a new combination of old names is still a new path. */
function covers(allowed: readonly Allowed[], key: string): Allowed | undefined {
  const [file, p] = key.split(' :: ');
  return allowed.find((a) => a.file === file && a.paths.includes(p));
}

/** Problems with `found` against `allowed`: an unlisted path, an entry matching nothing, an entry with no reason. */
export function auditProblems(found: readonly string[], allowed: readonly Allowed[]): string[] {
  const problems: string[] = [];
  for (const key of found) {
    if (covers(allowed, key) === undefined) {
      problems.push(`not on the allowlist: ${key}`);
    }
  }
  for (const a of allowed) {
    if (a.why.trim() === '') { problems.push(`${a.file}: an entry has no reason`); }
    for (const p of a.paths) {
      if (!found.includes(`${a.file} :: ${p}`)) {
        problems.push(`stale allowlist entry: ${a.file} :: ${p}`);
      }
    }
  }
  return problems;
}

suite('runtime paths (bw-xyye)', () => {
  test('every path built under the workspace or home is on the reviewed allowlist, with a reason', () => {
    assert.deepStrictEqual(auditProblems(runtimePaths(path.join(ROOT, 'src')), ALLOWED), []);
  });

  test('a planted path with a Beadweaver-repo file name fails, and a stale entry fails', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-paths-'));
    try {
      fs.mkdirSync(path.join(dir, 'dispatch'));
      fs.writeFileSync(path.join(dir, 'dispatch', 'x.ts'), [
        "import * as path from 'path';",
        "export const a = (w: string) => path.join(w, 'scripts', 'only-in-beadweaver.js');",
        "export const b = 'scripts/kit/install.js';",
        "export const c = (w: string) => path.join(w, '.beads');",
        "export const d = [1].join(', ');",
        "export const e = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-x-'));",
        "// path.join(w, 'in-a-comment')",
      ].join('\n'));
      const found = runtimePaths(dir).sort();
      assert.deepStrictEqual(found, [
        'dispatch/x.ts :: .beads',
        'dispatch/x.ts :: scripts/kit/install.js',
        'dispatch/x.ts :: scripts/only-in-beadweaver.js',
      ]);
      const allowed: Allowed[] = [
        { file: 'dispatch/x.ts', paths: ['.beads'], kind: 'shipped', why: 'bd store' },
        { file: 'dispatch/x.ts', paths: ['gone.json'], kind: 'opt-in', why: 'was removed' },
      ];
      assert.deepStrictEqual(auditProblems(found, allowed), [
        'not on the allowlist: dispatch/x.ts :: scripts/kit/install.js',
        'not on the allowlist: dispatch/x.ts :: scripts/only-in-beadweaver.js',
        'stale allowlist entry: dispatch/x.ts :: gone.json',
      ]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
