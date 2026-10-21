import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BuildIdentity, DeployEntry, recordActivation } from '../../../metrics/deployLog';

// Compiled to out/test/suite/metrics; the repo root is 4 levels up (dependencyLayout.test.ts's ROOT does the same).
const ROOT = path.resolve(__dirname, '../../../..');

function fixtureHome(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bw-deploylog-home-'));
}

function readLines(home: string): DeployEntry[] {
  const file = path.join(home, 'deploys.jsonl');
  if (!fs.existsSync(file)) {
    return [];
  }
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as DeployEntry);
}

const IDENTITY_A: BuildIdentity = { commit: 'a'.repeat(40), dirty: false };
const IDENTITY_B: BuildIdentity = { commit: 'b'.repeat(40), dirty: true };

function noLog(): (line: string) => void {
  return () => {
    throw new Error('log must not be called');
  };
}

suite('AC1: the compiled bundle exposes the commit hash and dirty flag it was built from', () => {
  test('dist/extension.js contains the {commit, dirty} esbuild.js stamped it with', () => {
    // The unit tier may not start processes (bw-qhru.4), so this cross-checks the bundle against
    // dist/build-identity.json -- the same `identity` esbuild.js computed from real `git` calls
    // and fed into both the bundle's `define` and this sidecar file -- rather than re-running git here.
    const identity = JSON.parse(fs.readFileSync(path.join(ROOT, 'dist', 'build-identity.json'), 'utf8')) as BuildIdentity;
    assert.match(identity.commit, /^[0-9a-f]{40}$/, 'dist/build-identity.json has no real commit hash; run npm run compile from a git checkout');
    const bundle = fs.readFileSync(path.join(ROOT, 'dist', 'extension.js'), 'utf8');
    // esbuild's `define` re-prints the object literal in its own style (unquoted keys, its own
    // spacing) rather than passing the JSON text through verbatim, so this matches loosely on the
    // two values rather than on one exact JSON string. The minified build (bw-aabv) prints the
    // boolean as `!0`/`!1`, so either spelling counts.
    const dirty = identity.dirty ? '(?:true|!0)' : '(?:false|!1)';
    const stamp = new RegExp(`commit:\\s*"${identity.commit}"[\\s\\S]{0,20}dirty:\\s*${dirty}`);
    assert.ok(stamp.test(bundle), `dist/extension.js does not contain a {commit: "${identity.commit}", dirty: ${identity.dirty}} build stamp`);
  });
});

suite('AC2: recordActivation', () => {
  test('a commit different from the log\'s last line appends exactly one {at, commit, dirty, source: "activation"} line', () => {
    const home = fixtureHome();
    recordActivation(home, true, IDENTITY_A, () => '2026-10-18T00:00:00.000Z', noLog());
    assert.deepStrictEqual(readLines(home), [{ at: '2026-10-18T00:00:00.000Z', commit: IDENTITY_A.commit, dirty: IDENTITY_A.dirty, source: 'activation' }]);

    recordActivation(home, true, IDENTITY_B, () => '2026-10-18T01:00:00.000Z', noLog());
    assert.deepStrictEqual(readLines(home), [
      { at: '2026-10-18T00:00:00.000Z', commit: IDENTITY_A.commit, dirty: IDENTITY_A.dirty, source: 'activation' },
      { at: '2026-10-18T01:00:00.000Z', commit: IDENTITY_B.commit, dirty: IDENTITY_B.dirty, source: 'activation' },
    ]);
  });

  test('the same commit as the log\'s last line appends nothing', () => {
    const home = fixtureHome();
    recordActivation(home, true, IDENTITY_A, () => '2026-10-18T00:00:00.000Z', noLog());
    recordActivation(home, true, IDENTITY_A, () => '2026-10-18T00:05:00.000Z', noLog());
    assert.strictEqual(readLines(home).length, 1, 'a repeat activation on the same commit must not append');
  });

  test('development mode (F5) appends nothing', () => {
    const home = fixtureHome();
    recordActivation(home, false, IDENTITY_A, () => '2026-10-18T00:00:00.000Z', noLog());
    assert.strictEqual(fs.existsSync(path.join(home, 'deploys.jsonl')), false, 'a development-mode activation must not create the deploy log');
  });

  test('an unwritable home is logged and never fails activation', () => {
    // A regular file where the home directory should be: fs.mkdirSync(home, {recursive: true}) throws.
    const parent = fixtureHome();
    const home = path.join(parent, 'not-a-directory');
    fs.writeFileSync(home, 'x');

    const messages: string[] = [];
    assert.doesNotThrow(() => recordActivation(home, true, IDENTITY_A, () => '2026-10-18T00:00:00.000Z', (line) => messages.push(line)));
    assert.strictEqual(messages.length, 1);
    assert.match(messages[0], /deploy log/);
  });
});
