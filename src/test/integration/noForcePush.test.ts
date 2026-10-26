import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/**
 * bw-rkyk AC2: the extension host force-pushes nothing but a bead branch, and only with a lease pinned to an explicit
 * sha (branchPush.ts's handoff push, mergeGit.ts's cleanup delete). A plain --force, -f, an unpinned
 * --force-with-lease, --mirror or a +refspec is never pushed (docs/decisions.md "Git profile"). A source scan, because
 * a forced push that should not happen succeeds silently.
 */
const SRC = path.resolve(__dirname, '..', '..', '..', 'src');
const LEASE_ALLOWED = new Set(['dispatch/branchPush.ts', 'dispatch/mergeGit.ts']);

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      return e.name === 'test' ? [] : sourceFiles(p);
    }
    return e.name.endsWith('.ts') ? [p] : [];
  });
}

/** Every line of `text` that pushes with a force the rule above does not allow, as `<file>:<line> <why>`. */
export function forcedPushes(file: string, text: string): string[] {
  const found: string[] = [];
  text.split('\n').forEach((line, i) => {
    if (!/['"`]push['"`]|git push/.test(line)) {
      return;
    }
    const at = `${file}:${i + 1}`;
    if (/['"`\s]--force['"`\s]/.test(line) || /['"`\s]-f['"`\s]/.test(line) || /--mirror/.test(line)) {
      found.push(`${at} forced push`);
    }
    if (/['"`\s]\+(refs\/|\$\{|[\w./-]+:)/.test(line)) {
      found.push(`${at} +refspec`);
    }
    for (const lease of line.matchAll(/--force-with-lease(=[^'"`\s]*)?/g)) {
      if (!/^=[^:]+:\$\{[^}]+\}$/.test(lease[1] ?? '')) {
        found.push(`${at} lease not pinned to an explicit sha: ${lease[0]}`);
      } else if (!LEASE_ALLOWED.has(file)) {
        found.push(`${at} leased push outside ${[...LEASE_ALLOWED].join(' / ')}`);
      }
    }
  });
  return found;
}

suite('the extension host force-pushes only a pinned lease (bw-rkyk AC2)', () => {
  test('no non-test src/ push uses --force, -f, --mirror, a +refspec or an unpinned lease; pinned leases only in branchPush.ts and mergeGit.ts', () => {
    const found = sourceFiles(SRC).flatMap((f) => forcedPushes(path.relative(SRC, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8')));
    assert.deepStrictEqual(found, []);
  });

  test('the scan flags each forbidden shape and accepts the pinned lease', () => {
    const flagged = (line: string, file = 'dispatch/branchPush.ts') => forcedPushes(file, line).length;
    assert.strictEqual(flagged("run(cwd, ['push', '--force', 'origin', branch]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', '-f', 'origin', branch]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', '--mirror', 'origin']);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', 'origin', `+${branch}`]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', '--force-with-lease', 'origin', branch]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', `--force-with-lease=${ref}`, 'origin', branch]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', `--force-with-lease=${ref}:${sha}`, 'origin', branch]);", 'dispatch/other.ts'), 1);
    assert.strictEqual(flagged("run(cwd, ['push', `--force-with-lease=${ref}:${sha}`, 'origin', `${ref}:${ref}`]);"), 0);
    assert.strictEqual(flagged("run(cwd, ['push', 'origin', `${tip}:refs/heads/${mainRef}`]);"), 0);
  });
});
