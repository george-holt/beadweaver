import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as ts from 'typescript';
import { runBuffer, runText } from '../../../backend/gitAsync';
import { resolveClaudeExecutableAsync } from '../../../dispatch/claudeExecutable';
import { gitMainFiles } from '../../../dispatch/mainFiles';
import { readToolVersionGap } from '../../../dispatch/toolVersion';

const ROOT = path.resolve(__dirname, '..', '..', '..', '..');

/**
 * The cockpit never waits on a child process (bw-qmry, docs/design/architecture.md "The cockpit never waits on a process"):
 * the extension host is one thread shared by every extension, so a `spawnSync` / `execFileSync` stops the whole window
 * until its child exits. A new synchronous call fails here unless it is on this list with its reason.
 */
const ALLOWED: Record<string, { calls: number; reason: string }> = {
  'src/backend/bdProcess.ts': { calls: 1, reason: 'taskkill of a bd process tree on shutdown, where no event loop is left to await an async one (the async variant runs everywhere else)' },
  'src/backend/bdServe.ts': { calls: 1, reason: 'taskkill of the bd serve tree on shutdown, same reason as bdProcess.ts' },
  'src/backend/stealth.ts': {
    calls: 2,
    reason:
      'gitSync: the cold first read of origin when nothing primed it, and the exclude path of Stealth init and the setup Save path\'s read of it; ' +
      'the bd init call: Stealth setup, run once by the user, which must finish before the repo is used',
  },
  'src/settings/settingsLayers.ts': { calls: 1, reason: 'the synchronous read of the repo settings layer: the first read of a repo (makeRepoLayerCache, bw-btnm) and the gate readers that are synchronous by signature' },
};

const CALL = /\b(spawnSync|execFileSync|execSync)\s*\(/g;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      return e.name === 'test' ? [] : sourceFiles(full);
    }
    return e.name.endsWith('.ts') ? [full] : [];
  });
}

/** The code of `text` with comments blanked, so prose naming `spawnSync` is not a call. */
function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/(^|[^:])\/\/.*$/gm, '$1');
}

suite('no synchronous process call in the cockpit (bw-qmry)', () => {
  test('AC2/AC3: every synchronous process call under src is on the allow-list, with its reason', () => {
    const found = new Map<string, number>();
    for (const file of sourceFiles(path.join(ROOT, 'src'))) {
      const n = [...withoutComments(fs.readFileSync(file, 'utf8')).matchAll(CALL)].length;
      if (n > 0) {
        found.set(path.relative(ROOT, file).replace(/\\/g, '/'), n);
      }
    }
    for (const [file, n] of found) {
      const allowed = ALLOWED[file];
      assert.ok(allowed, `${file} makes ${n} synchronous process call(s): run it async (src/backend/gitAsync.ts), or list it in ALLOWED with the reason`);
      assert.strictEqual(n, allowed.calls, `${file} has ${n} synchronous call(s), the list says ${allowed.calls}: a new one needs its own reason`);
    }
    for (const file of Object.keys(ALLOWED)) {
      assert.ok(found.has(file), `${file} is on the allow-list but makes no synchronous call: remove its entry`);
      assert.ok(ALLOWED[file].reason.length > 20, `${file} needs a written reason`);
    }
  });
});

/**
 * The `kit/` and `scripts/` modules the extension loads carry their own list (bw-ntkg): they also run as hooks and command
 * line tools, where a synchronous call is right, so each entry says what keeps it off the host, or that it still runs there.
 */
const ALLOWED_LOADED: Record<string, { calls: number; reason: string }> = {
  'kit/hooks/lib/main-branch.js': { calls: 1, reason: 'the synchronous lookup the hooks and command line tools use; the extension calls the Async variants, except findMainRef (AC1 above)' },
  'kit/hooks/lib/outside-changes.js': { calls: 1, reason: 'not run in the host: stateNow asks git only when a checkout is named, which only `npm run promote` does' },
  'kit/scripts/run-measure.js': { calls: 3, reason: 'not run in the host: it measures real runs for the test runners; the host logs through appendUnmeasuredRun' },
  'scripts/kit/install.js': { calls: 2, reason: 'not run in the host: reached only through seed-bw-demo.js; the merge queue runs the installer as a child process' },
  'scripts/metrics/host-sample.js': { calls: 1, reason: 'not run in the host: the one-off `node host-sample.js` command line; the collector the host runs spawns its PowerShell asynchronously' },
  'scripts/launcher/build.js': { calls: 1, reason: 'not run in the host: buildLauncher is the command line\'s and the tests\'; prepareWindows uses buildLauncherAsync' },
  'scripts/quarantine.js': { calls: 1, reason: 'not run in the host: beadStatuses serves the test runners\' closed-bead check; appendRun only reads the list' },
  'scripts/seed-bw-demo.js': { calls: 1, reason: 'not run in the host: a demo seeder, reached only through quarantine.js\'s closed-bead check' },
  'scripts/select-tests.js': { calls: 1, reason: 'not run in the host: changedFromGit runs only when no changed files are passed, and the host always passes them' },
  'scripts/test-log.js': { calls: 1, reason: 'not run in the host: git for the test runners\' appendRun; the host reads the log\'s place from files and writes with appendUnmeasuredRun' },
  'scripts/test-slot.js': { calls: 1, reason: 'not run in the host: the command line runner, which holds a slot while the command it was given runs' },
};

/** Every `kit/` and `scripts/` file reachable by `require()` from src, lazy requires included. */
function loadedOutsideSrc(): string[] {
  const seen = new Set<string>();
  const queue: string[] = [];
  const add = (file: string): void => {
    const found = [file, `${file}.js`, path.join(file, 'index.js')].find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
    if (found !== undefined && !seen.has(found)) {
      seen.add(found);
      queue.push(found);
    }
  };
  const follow = (file: string): void => {
    for (const { name, args } of calls(file)) {
      if (name !== 'require' || args.length !== 1) {
        continue;
      }
      const [arg] = args;
      if (ts.isStringLiteralLike(arg) && arg.text.startsWith('.')) {
        add(path.resolve(path.dirname(file), arg.text));
      } else if (ts.isCallExpression(arg)) {
        // A path built at run time: `require(path.join(extensionDir, 'scripts', 'launcher', 'build.js'))`.
        const parts = arg.arguments.filter(ts.isStringLiteralLike).map((a) => a.text);
        if (parts[0] === 'kit' || parts[0] === 'scripts') {
          add(path.join(ROOT, ...parts));
        }
      }
    }
  };
  sourceFiles(path.join(ROOT, 'src')).forEach(follow);
  for (let i = 0; i < queue.length; i++) {
    follow(queue[i]);
  }
  return [...seen].map((f) => path.relative(ROOT, f).replace(/\\/g, '/')).filter((f) => /^(kit|scripts)\//.test(f));
}

/** Every call in `file` by the name it is called under. Parsed, not matched: a `/*` inside a string hides no code. */
function calls(file: string): { name: string; args: readonly ts.Expression[] }[] {
  const out: { name: string; args: readonly ts.Expression[] }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee) ? callee.text : ts.isPropertyAccessExpression(callee) ? callee.name.text : undefined;
      if (name !== undefined) {
        out.push({ name, args: node.arguments });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true));
  return out;
}

const SYNC_CALLS = new Set(['spawnSync', 'execFileSync', 'execSync']);

suite('no blocking process call behind the cockpit (bw-ntkg)', () => {
  test('AC1: no file under src looks up the main or target branch synchronously', () => {
    const callers = (name: RegExp): string[] =>
      sourceFiles(path.join(ROOT, 'src'))
        .filter((f) => name.test(withoutComments(fs.readFileSync(f, 'utf8'))))
        .map((f) => path.relative(ROOT, f).replace(/\\/g, '/'));
    assert.deepStrictEqual(callers(/\b(resolveMainRef|defaultBranchOf|targetProblem)\s*\(/), []);
    // The one synchronous lookup left serves the synchronous settings read, itself a listed exception.
    assert.deepStrictEqual(callers(/\bfindMainRef\s*\(/), ['src/backend/mainBranch.ts', 'src/settings/settingsLayers.ts']);
    assert.deepStrictEqual(callers(/\bkit\.(resolveMainBranch|defaultBranch|targetBranchProblem)\s*\(/), ['src/backend/mainBranch.ts']);
  });

  test('AC2: every synchronous process call in a kit or scripts module the extension loads is listed, with its reason', () => {
    const files = loadedOutsideSrc();
    for (const expected of ['kit/hooks/lib/main-branch.js', 'scripts/test-slot.js', 'scripts/os-lock.js', 'scripts/launcher/build.js']) {
      assert.ok(files.includes(expected), `${expected} is reached from src`);
    }
    const found = new Map<string, number>();
    for (const file of files) {
      const n = calls(path.join(ROOT, file)).filter((c) => SYNC_CALLS.has(c.name)).length;
      if (n > 0) {
        found.set(file, n);
      }
    }
    const listed = Object.fromEntries(Object.entries(ALLOWED_LOADED).map(([file, a]) => [file, a.calls]));
    assert.deepStrictEqual(Object.fromEntries(found), listed, 'synchronous process calls in modules the extension loads differ from ALLOWED_LOADED: run a new one async, or list it with its reason');
    for (const [file, allowed] of Object.entries(ALLOWED_LOADED)) {
      assert.ok(allowed.reason.length > 20, `${file} needs a written reason`);
    }
  });
});

/** Counts how often the event loop got a turn while `work` ran: a blocked thread gets none. */
async function turnsWhile<T>(work: Promise<T>): Promise<{ result: T; turns: number }> {
  let turns = 0;
  const timer = setInterval(() => turns++, 5);
  try {
    return { result: await work, turns };
  } finally {
    clearInterval(timer);
  }
}

const SLOW_MS = 300;
const slow = <T>(value: T): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(value), SLOW_MS));

suite('the host keeps answering while a slow git runs (bw-qmry AC1)', () => {
  test('the tool-version gap: five slow git calls run side by side and the loop keeps turning', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-qmry-home-'));
    try {
      fs.writeFileSync(path.join(home, 'tool.json'), JSON.stringify({ commit: 'a'.repeat(40), version: '0.1.3', sourceRepo: ROOT }));
      const calls: string[][] = [];
      const run = async (_repo: string, args: string[]): Promise<string> => {
        calls.push(args);
        return slow(args[0] === 'log' ? 'a fix (bw-abcd)\nanother' : args[0] === 'rev-parse' ? 'b'.repeat(40) : '2');
      };
      const started = Date.now();
      const { result, turns } = await turnsWhile(readToolVersionGap(home, run, async () => 'main'));
      assert.deepStrictEqual({ ahead: result?.aheadCount, guardrail: result?.guardrailCount, dispatch: result?.dispatchCount }, { ahead: 2, guardrail: 2, dispatch: 2 });
      assert.deepStrictEqual(result?.subjects, ['a fix (bw-abcd)', 'another']);
      assert.strictEqual(calls.length, 5);
      assert.ok(turns >= 10, `the loop turned ${turns} times`);
      assert.ok(Date.now() - started < SLOW_MS * 3, 'the five calls overlap rather than queue');
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test('main files: the listing and a read run through the async git and the loop keeps turning', async () => {
    const main = gitMainFiles(ROOT, {
      ref: 'main',
      git: (args) =>
        slow(
          args[0] === 'ls-tree'
            ? Buffer.from('100644 blob aaaa\tdocs/a.md\x00040000 tree bbbb\tdocs\x00')
            : Buffer.from('# a\n'),
        ),
    });
    const listed = await turnsWhile(main.ready());
    assert.ok(listed.turns >= 10, `ready: the loop turned ${listed.turns} times`);
    assert.strictEqual(main.kind('docs/a.md'), 'file');
    assert.strictEqual(main.kind('docs'), 'folder');
    assert.deepStrictEqual(main.files('docs'), ['a.md']);
    const read = await turnsWhile(main.read('docs/a.md'));
    assert.strictEqual(read.result, '# a\n');
    assert.ok(read.turns >= 10, `read: the loop turned ${read.turns} times`);
  });

  test('claude on the PATH: the lookup is awaited, not blocked on', async () => {
    const { result, turns } = await turnsWhile(resolveClaudeExecutableAsync({ platform: 'win32', lookupOnPathAsync: () => slow(['C:\\tools\\claude.exe']) }));
    assert.strictEqual(result, 'C:\\tools\\claude.exe');
    assert.ok(turns >= 10, `the loop turned ${turns} times`);
  });
});
