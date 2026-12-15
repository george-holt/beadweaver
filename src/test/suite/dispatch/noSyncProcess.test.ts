import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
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
      'gitSync: the cold first read of origin when nothing primed it, Stealth init\'s exclude path, and the setup page\'s Save path (beadsTracked in setupSave.ts, to be converted by bw-ntkg); opening the setup page no longer uses it (bw-whwv); ' +
      'the bd init call: Stealth setup, run once by the user, which must finish before the repo is used',
  },
  'src/dispatch/targetBranch.ts': { calls: 1, reason: 'Set Target Branch and the setup page\'s Save path: a user action that validates a branch name and records it, once (setTargetBranch, to be converted by bw-ntkg); opening the setup page no longer uses it (bw-whwv)' },
  'src/settings/settingsLayers.ts': { calls: 1, reason: 'the first read of a repo\'s settings layer, once per repo (makeRepoLayerCache, bw-btnm), then refreshed asynchronously' },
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
