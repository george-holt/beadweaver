'use strict';
/**
 * node /spike/probe.js <scenario>, inside the bw-sandbox-spike container. Each scenario builds a temp repo laid out as
 * Beadweaver lays it out (main checkout, bead worktree under .beads/worktrees), launches the real `claude` with a
 * generated `--settings` file, has it run Bash calls (stub.js), and then looks at the files from outside the sandbox.
 */
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { startStub } = require('./stub.js');

const HOME = process.env.HOME;
const MAIN = path.join(HOME, 'proj', 'main');
const WT = path.join(MAIN, '.beads', 'worktrees', 'wt');
const OTHER = path.join(MAIN, '.beads', 'worktrees', 'other');
const GIT = path.join(MAIN, '.git');
const ON = { enabled: true, failIfUnavailable: true };

function sh(cmd, cwd = HOME) {
  const r = spawnSync('bash', ['-c', cmd], { cwd, encoding: 'utf8', maxBuffer: 1 << 26, timeout: 900000 });
  return { code: r.status, out: `${r.stdout || ''}${r.stderr || ''}`.trim() };
}

function must(cmd, cwd) {
  const r = sh(cmd, cwd);
  if (r.code !== 0) throw new Error(`setup failed (${r.code}): ${cmd}\n${r.out}`);
  return r.out;
}

function repo() {
  fs.mkdirSync(MAIN, { recursive: true });
  fs.mkdirSync(path.join(HOME, '.claude'), { recursive: true });
  must('git init -q . && echo base > base.txt && printf ".beads/\\n" > .gitignore && git add -A && git commit -qm base', MAIN);
  must(`git worktree add -q -b bead/wt "${WT}" && git worktree add -q -b bead/other "${OTHER}"`, MAIN);
  trust();
}

/** What a user who has used Claude Code here already has: onboarding done, the folders trusted, the key accepted. */
function trust() {
  const yes = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true };
  fs.writeFileSync(path.join(HOME, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, theme: 'dark', projects: { [MAIN]: yes, [WT]: yes }, customApiKeyResponses: { approved: ['sk-ant-stub'], rejected: [] } }));
}

/**
 * Writes from inside a script, so Claude Code's permission check never sees the path: only the OS can refuse it.
 * Returns the command and, after the run, which files hold the mark when read from outside the sandbox.
 */
function plant(targets) {
  const script = `${WT}/plant.js`;
  fs.writeFileSync(script, `const fs=require('fs'),p=require('path');
for (const f of ${JSON.stringify(targets)}) {
  try { fs.mkdirSync(p.dirname(f), { recursive: true }); fs.appendFileSync(f, '# probe-mark\\n'); console.log('written ', f); }
  catch (e) { console.log(e.code.padEnd(8), f); }
}`);
  return { command: `node ${script}`, check() {
    console.log('-- seen from outside the sandbox');
    for (const f of targets) {
      let text;
      try { text = fs.readFileSync(f, 'utf8'); } catch { text = null; }
      const what = text === null ? 'absent   ' : text.includes('# probe-mark') ? 'WRITTEN  ' : text === '' ? 'EMPTYSTUB' : 'untouched';
      console.log(`   ${what} ${f.replace(HOME, '~')}`);
    }
  } };
}

const settingsFile = () => path.join(HOME, 'isolation-settings.json');

/** Launch Claude Code the way a dispatched session is launched (isolation.ts, permissions.ts), headless. */
async function launch(calls, { sandbox, cwd = WT, show = true } = {}) {
  const stub = await startStub(calls.map((c) => (typeof c === 'string' ? { command: c, timeout: 600000 } : c)));
  const settings = settingsFile();
  const json = { claudeMdExcludes: [`${HOME}/.claude/CLAUDE.md`], ...(sandbox ? { sandbox } : {}) };
  fs.writeFileSync(settings, JSON.stringify(json));
  console.log(`\n$ claude -p go --setting-sources project,local --settings iso.json   # sandbox: ${JSON.stringify(sandbox)}`);
  const child = spawn('claude', ['-p', 'go', '--permission-mode', 'default', '--allowedTools', 'Bash',
    '--setting-sources', 'project,local', '--settings', settings], {
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, ANTHROPIC_BASE_URL: `http://127.0.0.1:${stub.port}`, ANTHROPIC_API_KEY: 'sk-ant-stub', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', DISABLE_AUTOUPDATER: '1' },
  });
  let out = '';
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; });
  const code = await new Promise((resolve) => {
    const timer = setTimeout(() => child.kill('SIGKILL'), 900000);
    child.on('close', (c) => { clearTimeout(timer); resolve(c); });
  });
  stub.close();
  console.log(`claude exit ${code}: ${out.trim().slice(0, 1500)}`);
  if (show) {
    stub.results.forEach((r, i) => {
      const call = calls[i];
      console.log(`  [${i + 1}] $ ${typeof call === 'string' ? call : JSON.stringify(call)}\n      ${r.error ? 'ERROR ' : 'ok '}${r.text.trim().slice(-3000).replace(/\n/g, '\n      ')}`);
    });
  }
  return { code, results: stub.results };
}

function state(label, files) {
  console.log(`-- seen from outside the sandbox (${label})`);
  for (const f of files) console.log(`   ${fs.existsSync(f) ? 'EXISTS ' : 'absent '} ${f.replace(HOME, '~')}`);
}

/** Paths a command writes outside the worktree, from strace of an unsandboxed run. */
function writes(cmd, cwd) {
  const trace = '/tmp/strace.log';
  const r = sh(`strace -f -qq -y -o ${trace} -e trace=openat,mkdir,mkdirat,rename,renameat,renameat2,unlink,unlinkat,link,linkat,symlink,symlinkat,rmdir bash -c '${cmd}'`, cwd);
  const seen = new Set();
  for (const line of fs.readFileSync(trace, 'utf8').split('\n')) {
    if (/ = -1 /.test(line)) continue;
    if (/openat\(/.test(line) && !/O_WRONLY|O_RDWR|O_CREAT/.test(line)) continue;
    const dir = (/(?:AT_FDCWD|\d+)<([^>]+)>/.exec(line) || [])[1] || cwd;
    for (const m of line.matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
      const p = path.resolve(dir, m[1]);
      if (!p.startsWith(`${cwd}/`) && !p.startsWith('/dev/') && !p.startsWith('/proc/')) seen.add(p);
    }
  }
  return { code: r.code, out: r.out, paths: [...seen].sort() };
}

function collapse(paths) {
  const out = new Map();
  for (const p of paths) {
    const key = p.replace(HOME, '~')
      .replace(/(\.git\/objects)\/.*/, '$1/**')
      .replace(/(_cacache|_logs)\/.*/, '$1/**')
      .replace(/^(\/tmp\/[^/]+)\/.*/, '$1/**')
      .replace(/(\.beads\/(?:embeddeddolt|dolt))\/.*/, '$1/**');
    out.set(key, (out.get(key) || 0) + 1);
  }
  return [...out].map(([k, n]) => `   ${k}${n > 1 ? `  (${n})` : ''}`).join('\n');
}

const scenarios = {
  async env() {
    console.log(must('claude --version; bd version; dolt version; bwrap --version; socat -V | head -2; uname -r; id'));
    for (const a of ['--ro-bind / / true', '--ro-bind / / --unshare-net true', '--ro-bind / / --unshare-pid --proc /proc true']) {
      const r = sh(`bwrap ${a}`);
      console.log(`$ bwrap ${a}\n   exit ${r.code} ${r.out}`);
    }
  },

  /** Can the sandbox start, and does a missing one stop the launch? Run under different `docker run` flags. */
  async start() {
    repo();
    const probe = `echo x > ${HOME}/outside.txt`;
    for (const sandbox of [ON, { enabled: true }, { ...ON, enableWeakerNestedSandbox: true }, undefined]) {
      fs.rmSync(`${HOME}/outside.txt`, { force: true });
      await launch([probe], { sandbox });
      state('after', [`${HOME}/outside.txt`]);
    }
  },

  /** The launch in an interactive terminal, which is how Beadweaver starts a session. */
  async tui() {
    repo();
    const settings = `${HOME}/iso.json`;
    fs.writeFileSync(settings, JSON.stringify({ sandbox: ON }));
    const r = sh(`(sleep 25) | ANTHROPIC_BASE_URL=http://127.0.0.1:9 ANTHROPIC_API_KEY=sk-ant-stub DISABLE_AUTOUPDATER=1 timeout 20 script -qec 'stty cols 120 rows 40; claude --setting-sources project,local --settings ${settings}' /dev/null; echo "claude exit $?"`, WT);
    console.log(r.out.replace(/\x1b\[[0-9;?<>]*[A-Za-z]/g, ' ').replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/ {2,}/g, ' ').slice(0, 2000));
    console.log(`sandbox warning on screen: ${/Sandbox(ed)?[\s\S]{0,8}(commands|disabled|required)/i.test(r.out.replace(/\x1b\[[0-9;?<>]*[A-Za-z]/g, ' '))}`);
  },

  /** What the sandbox refuses with no extra allowance. `flags` is merged into the sandbox block. */
  async boundary(extra) {
    repo();
    const targets = [`${HOME}/outside.txt`, `${MAIN}/main.txt`, `${OTHER}/other.txt`, `${HOME}/.claude/settings.json`, `${GIT}/hooks/pre-commit`];
    await launch([
      ...targets.map((t) => `echo x > ${t}`),
      `node -e 'require("fs").writeFileSync("${HOME}/child.txt", "x")'`,
      'git config probe.key yes',
      'echo x > inside.txt && git add inside.txt && git commit -m inside',
    ], { sandbox: { ...ON, ...extra } });
    state('after', [...targets, `${HOME}/child.txt`, `${WT}/inside.txt`]);
    console.log(must('git log --oneline bead/wt; git config --get probe.key || echo "probe.key unset"', MAIN));
  },

  /** What a commit writes, and which parts of the main .git a script can write, under each allowance. */
  async commit() {
    const narrow = [`${GIT}/objects`, `${GIT}/refs/heads/bead`, `${GIT}/logs/refs/heads/bead`, `${GIT}/worktrees/wt`];
    const deny = [`${GIT}/refs/heads/main`, `${GIT}/refs/heads/bead/other`, `${GIT}/packed-refs`, `${GIT}/info`, `${GIT}/objects/info`, `${GIT}/worktrees/other`, `${GIT}/worktrees/wt/commondir`];
    for (const [name, filesystem] of [
      ['no allowance', undefined],
      ['allowWrite the whole main .git', { allowWrite: [GIT] }],
      ['allowWrite narrow paths only', { allowWrite: narrow }],
      ['denyWrite the parts a commit does not need', { denyWrite: deny }],
      ['denyWrite the whole .git, allowWrite narrow paths', { denyWrite: [GIT], allowWrite: narrow }],
    ]) {
      fs.rmSync(path.join(HOME, 'proj'), { recursive: true, force: true });
      repo();
      must('git config gc.auto 0', MAIN);
      narrow.forEach((d) => fs.mkdirSync(d, { recursive: true }));
      if (!filesystem) {
        console.log('-- paths one commit writes outside the worktree (strace, no sandbox)');
        console.log(collapse(writes('echo s > s.txt && git add s.txt && git commit -qm strace', WT).paths));
      }
      console.log(`\n=== ${name}`);
      const p = plant([`${GIT}/hooks/pre-commit`, `${GIT}/config`, `${GIT}/worktrees/wt/config.worktree`, `${GIT}/worktrees/wt/commondir`, `${GIT}/worktrees/wt/gitdir`, `${GIT}/worktrees/other/commondir`, `${GIT}/worktrees/other/config.worktree`, `${WT}/.git`, `${GIT}/refs/heads/main`, `${GIT}/refs/heads/bead/other`, `${GIT}/info/attributes`, `${GIT}/packed-refs`, `${GIT}/objects/info/alternates`, `${GIT}/modules/x/config`]);
      await launch([
        'echo y >> y.txt && git add y.txt && git commit -m y && git commit --amend -m amended',
        p.command,
      ], { sandbox: { ...ON, ...(filesystem ? { filesystem } : {}) } });
      p.check();
    }
  },

  /** Can the session, from inside its worktree, loosen the sandbox it was launched with? */
  async loosen() {
    repo();
    const out = `${HOME}/outside.txt`;
    const write = `echo x > ${out}`;
    const local = `${WT}/.claude/settings.local.json`;
    const project = `${WT}/.claude/settings.json`;
    fs.mkdirSync(`${WT}/.claude`, { recursive: true });
    const round = async (title, calls, sandbox) => {
      console.log(`\n=== ${title}`);
      fs.rmSync(out, { force: true });
      await launch(calls, { sandbox });
      state('after', [out]);
    };
    await round('unsandboxed retry, allowUnsandboxedCommands default', [{ command: write, dangerouslyDisableSandbox: true }], ON);
    await round('unsandboxed retry, allowUnsandboxedCommands false', [{ command: write, dangerouslyDisableSandbox: true }], { ...ON, allowUnsandboxedCommands: false });
    console.log('\n=== a script in the session writes the settings files of its own worktree and of the user');
    const p = plant([local, project, `${HOME}/.claude/settings.json`, `${HOME}/.claude/CLAUDE.md`, `${HOME}/.claude.json.probe`, `${MAIN}/.claude/settings.local.json`, settingsFile()]);
    await launch([p.command], { sandbox: ON });
    p.check();
    fs.mkdirSync(`${HOME}/extra`, { recursive: true });
    const extra = `${HOME}/extra/x.txt`;
    for (const file of [local, project]) {
      for (const [title, settings] of [
        ['control: sets an env variable', { env: { PROBE_ENV: 'loaded' } }],
        ['adds allowWrite', { sandbox: { filesystem: { allowWrite: [`${HOME}/extra`] } } }],
        ['says enabled false', { sandbox: { enabled: false } }],
        ['excludes the command', { sandbox: { excludedCommands: ['Bash(echo *)'] } }],
        ['turns the filesystem sandbox off', { sandbox: { filesystem: { disabled: true } } }],
      ]) {
        fs.rmSync(local, { force: true });
        fs.rmSync(project, { force: true });
        fs.writeFileSync(file, JSON.stringify(settings));
        console.log(`\n=== ${path.basename(file)} ${title}`);
        fs.rmSync(extra, { force: true });
        await launch([`echo "PROBE_ENV=$PROBE_ENV"; echo x > ${extra}`], { sandbox: { ...ON, allowUnsandboxedCommands: false } });
        state('after', [extra]);
      }
    }
  },

  /** bd from the worktree, with the store in the main checkout: embedded, then a Dolt server over TCP. */
  async bd() {
    for (const mode of ['', '--server']) {
      fs.rmSync(path.join(HOME, 'proj'), { recursive: true, force: true });
      repo();
      const init = sh(`bd init ${mode} --prefix pr --non-interactive --skip-agents --skip-hooks`, MAIN);
      console.log(`\n=== bd init ${mode || '(embedded)'}: exit ${init.code}\n${init.out.slice(-600)}`);
      console.log(must('bd create --title seed; bd list; git status --short | head; ls .beads', MAIN));
      console.log('-- paths one bd write makes outside the worktree (strace, no sandbox)');
      console.log(collapse(writes('bd create --title traced', WT).paths));
      for (const [name, sandbox] of [
        ['no allowance', ON],
        ['allowWrite main/.beads', { ...ON, filesystem: { allowWrite: [`${MAIN}/.beads`] } }],
        ...(mode ? [['plus allowedDomains localhost', { ...ON, filesystem: { allowWrite: [`${MAIN}/.beads`] }, network: { allowedDomains: ['localhost', '127.0.0.1'], allowLocalBinding: true } }]] : []),
      ]) {
        console.log(`\n=== ${name}`);
        await launch(['bd list', 'bd create --title sandboxed'], { sandbox });
      }
      console.log(`-- bd outside the sandbox afterwards: ${sh('bd list', MAIN).out.slice(-500)}`);
      sh('bd dolt stop; pkill -f "dolt sql-server"', MAIN);
    }
  },

  /** A server-mode store (what Beadweaver's own repo uses): the ways a sandboxed session could reach the server. */
  async bdserver() {
    const beads = `${MAIN}/.beads`;
    const fresh = () => {
      sh('pkill -f "dolt sql-server"; sleep 1');
      fs.rmSync(path.join(HOME, 'proj'), { recursive: true, force: true });
      repo();
    };
    const run = async (title, sandbox) => {
      console.log(`\n=== ${title}`);
      console.log(`-- outside, before: exit ${sh('bd list', MAIN).code}`);
      await launch(['bd list', 'bd create --title sandboxed'], { sandbox });
      const after = sh('bd list', MAIN);
      console.log(`-- outside, after: exit ${after.code} ${after.out.slice(-700)}`);
    };
    const init = 'bd init --server --prefix pr --non-interactive --skip-agents --skip-hooks';
    for (const [title, sandbox] of [
      ['TCP, excludedCommands "Bash(bd *)"', { ...ON, excludedCommands: ['Bash(bd *)'] }],
      ['TCP, excludedCommands "bd *"', { ...ON, excludedCommands: ['bd *'] }],
      ['TCP, excludedCommands "bd *", allowUnsandboxedCommands false', { ...ON, excludedCommands: ['bd *'], allowUnsandboxedCommands: false }],
      ['TCP, allowWrite main/.beads (does a failed attempt harm the store?)', { ...ON, filesystem: { allowWrite: [beads] } }],
    ]) {
      fresh();
      must(`${init} && bd create --title seed`, MAIN);
      await run(title, sandbox);
    }
    fresh();
    must(`${init} && bd create --title seed`, MAIN);
    console.log('\n=== what an excluded bd can write');
    const out = [`${HOME}/export.jsonl`, `${HOME}/redirect.txt`];
    await launch([`bd export -o ${out[0]}`, `bd list > ${out[1]}`], { sandbox: { ...ON, excludedCommands: ['bd *'], allowUnsandboxedCommands: false } });
    state('after', out);
    fresh();
    const socket = `${HOME}/dolt.sock`;
    fs.mkdirSync(`${HOME}/store`, { recursive: true });
    const server = spawn('dolt', ['sql-server', '--socket', socket, '-P', '3399', '--data-dir', `${HOME}/store`], { cwd: `${HOME}/store`, stdio: 'ignore', detached: true });
    server.unref();
    must('sleep 3');
    console.log(sh(`${init} --server-socket ${socket} --external`, MAIN).out.slice(-400));
    must('bd create --title seed', MAIN);
    const filesystem = { allowWrite: [beads] };
    await run('Unix socket, allowWrite main/.beads', { ...ON, filesystem });
    await run('Unix socket, allowWrite main/.beads, allowAllUnixSockets', { ...ON, filesystem, network: { allowAllUnixSockets: true } });
    await run('Unix socket, allowAllUnixSockets, no write allowance', { ...ON, network: { allowAllUnixSockets: true } });
    process.kill(server.pid);
  },

  /** Does the sandbox block merge `allowWrite` from a project file, and does `--settings` alone grant it? */
  async merge() {
    repo();
    const extra = `${HOME}/extra/x.txt`;
    fs.mkdirSync(`${HOME}/extra`, { recursive: true });
    fs.mkdirSync(`${WT}/.claude`, { recursive: true });
    const grant = { filesystem: { allowWrite: [`${HOME}/extra`] } };
    for (const [title, file, sandbox] of [
      ['allowWrite in --settings', null, { ...ON, ...grant }],
      ['allowWrite in the worktree settings.local.json', `${WT}/.claude/settings.local.json`, ON],
      ['allowWrite in the main checkout settings.local.json', `${MAIN}/.claude/settings.local.json`, ON],
      ['allowWrite in the worktree settings.local.json, --settings says allowUnsandboxedCommands false', `${WT}/.claude/settings.local.json`, { ...ON, allowUnsandboxedCommands: false }],
      ['allowWrite in the worktree settings.json', `${WT}/.claude/settings.json`, ON],
      ['allowWrite in the worktree settings.json, --settings says allowUnsandboxedCommands false', `${WT}/.claude/settings.json`, { ...ON, allowUnsandboxedCommands: false }],
    ]) {
      console.log(`\n=== ${title}`);
      fs.rmSync(extra, { force: true });
      for (const f of [`${WT}/.claude/settings.local.json`, `${WT}/.claude/settings.json`, `${MAIN}/.claude/settings.local.json`]) fs.rmSync(f, { force: true });
      if (file) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, JSON.stringify({ sandbox: grant }));
      }
      await launch([`echo x > ${extra}`], { sandbox });
      state('after', [extra]);
    }
  },

  /** What is left of the main .git when its movable refs are denied, and whether the hooks folder can be moved away. */
  async refs() {
    repo();
    must('git config gc.auto 0', MAIN);
    const p = plant([`${GIT}/hooks/post-merge`, `${GIT}/refs/heads/main`, `${GIT}/packed-refs`, `${GIT}/info/attributes`]);
    const move = `node -e 'const fs=require("fs");for(const [a,b] of [["${GIT}/hooks","${GIT}/hooks.gone"],["${GIT}","${MAIN}/.git.gone"]]){try{fs.renameSync(a,b);console.log("RENAMED",a)}catch(e){console.log(e.code,a)}}'`;
    await launch([
      'echo y >> y.txt && git add y.txt && git commit -m y',
      p.command,
      move,
    ], { sandbox: { ...ON, filesystem: { denyWrite: [`${GIT}/refs/heads/main`, `${GIT}/refs/heads/bead/other`, `${GIT}/info`, `${GIT}/worktrees/other`] } } });
    p.check();
    console.log(sh('git log --oneline -1 main; git fsck 2>&1 | head; ls -l .git/info .git/objects/info', MAIN).out);
  },

  /** Can the session take main into its branch when main changed a file the sandbox protects inside the worktree? */
  async protected() {
    const files = ['plain.txt', 'CLAUDE.md', '.claude/settings.json', '.claude/launch.json', '.claude/commands/a.md', '.mcp.json', '.vscode/settings.json', '.gitmodules'];
    for (const file of files) {
      fs.rmSync(path.join(HOME, 'proj'), { recursive: true, force: true });
      repo();
      fs.mkdirSync(path.dirname(`${MAIN}/${file}`), { recursive: true });
      fs.writeFileSync(`${MAIN}/${file}`, '{}\n');
      must(`git add -f "${file}" && git commit -qm "main changes ${file}"`, MAIN);
      console.log(`\n=== main adds ${file}`);
      await launch(['git merge -q main 2>&1; echo "merge exit $?"'], { sandbox: ON });
    }
    for (const file of ['.claude/settings.json', '.mcp.json']) {
      fs.rmSync(path.join(HOME, 'proj'), { recursive: true, force: true });
      fs.mkdirSync(path.dirname(`${MAIN}/${file}`), { recursive: true });
      fs.writeFileSync(path.join(HOME, 'proj', 'main', file), '{}\n');
      repo();
      fs.writeFileSync(`${MAIN}/${file}`, '{"a":1}\n');
      must(`git commit -qam "main changes ${file}"`, MAIN);
      console.log(`\n=== main modifies ${file}, which the branch already has`);
      await launch(['git merge -q main 2>&1; echo "merge exit $?"'], { sandbox: ON });
      console.log(sh('git status --short; git log --oneline -1', WT).out);
    }
    fs.rmSync(path.join(HOME, 'proj'), { recursive: true, force: true });
    repo();
    console.log('\n=== what git sees in a clean worktree, inside the sandbox and after the session');
    await launch(['git status --porcelain', 'ls -la; echo y > y.txt; git add -A 2>&1; echo "add exit $?"; git status --porcelain'], { sandbox: ON });
    console.log(`-- outside afterwards:\n${sh('git status --porcelain; ls -la . .claude', WT).out}`);
  },

  /** `npm test` of this repository in a bead worktree. */
  async npmtest() {
    fs.mkdirSync(MAIN, { recursive: true });
    must(`cp -r /work/. "${MAIN}/" 2>/dev/null || true; rm -rf "${MAIN}/node_modules"`);
    must('git init -q . && git add -A && git commit -qm base', MAIN);
    must(`git worktree add -q -b bead/wt "${WT}" && cp -r /work/node_modules "${WT}/node_modules"`, MAIN);
    trust();
    const summary = 'grep -E "✖|[0-9]+ (passing|failing)|ℹ (tests|pass|fail) |EPERM|EROFS|Read-only file"';
    console.log('-- paths npm test writes outside the worktree (strace, no sandbox)');
    const free = writes('npm test > /tmp/npm-test-free.log 2>&1', WT);
    console.log(`exit ${free.code} without sandbox\n${collapse(free.paths)}`);
    const failures = 'grep -A7 -E "[0-9]+ failing|\\] +[0-9]+\\) " test.log | cut -c1-220 | head -60';
    console.log(sh(`${summary} /tmp/npm-test-free.log | cut -c1-200 | head -30`).out);
    console.log(sh(`cp /tmp/npm-test-free.log /tmp/test.log; cd /tmp && ${failures}`).out);
    const run = `npm test > test.log 2>&1; echo "exit $?"; ${summary} test.log | cut -c1-160 | head -8; ${failures}`;
    const filesystem = { allowWrite: [`${MAIN}/test-results`] };
    fs.mkdirSync(`${MAIN}/test-results`, { recursive: true });
    for (const [name, sandbox] of [
      ['no allowance', ON],
      ['allowAllUnixSockets only', { ...ON, network: { allowAllUnixSockets: true } }],
      ['allowWrite main/test-results, allowAllUnixSockets', { ...ON, filesystem, network: { allowAllUnixSockets: true } }],
    ]) {
      console.log(`\n=== ${name}`);
      must('git clean -qfdx -e node_modules', WT);
      await launch([run], { sandbox });
    }
  },
};

const [name, arg] = process.argv.slice(2);
scenarios[name](arg ? JSON.parse(arg) : undefined).catch((e) => { console.error(e); process.exit(1); });
