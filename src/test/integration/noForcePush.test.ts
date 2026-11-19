import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/**
 * bw-mjzh.6 AC3 (amends bw-rkyk AC2): the extension host force-pushes nothing. A bead branch is append-only, so the handoff
 * push, the land and the pull-request push are all plain fast-forwards; no `--force`, `-f`, `--force-with-lease`,
 * `--mirror` or `+refspec` appears in any push of the queue, verify or branch-push paths. The one leased line left is
 * mergeGit.ts's cleanup *delete* of origin's `bead/<id>`, pinned to the tip just judged contained (it removes a branch,
 * it overwrites nothing). A source scan, because a forced push that should not happen succeeds silently.
 */
const SRC = path.resolve(__dirname, '..', '..', '..', 'src');
/** The one place a pinned lease may remain: a `--delete` of origin's bead branch. */
const LEASED_DELETE_ALLOWED = new Set(['dispatch/mergeGit.ts']);
/** The paths AC3 names; each must exist and hold no force flag at all (the scan above already forbids it everywhere). */
const NO_FORCE_PATHS = ['dispatch/branchPush.ts', 'dispatch/verifyWorkspace.ts', 'dispatch/mergeQueue.ts', 'dispatch/mergeBatch.ts', 'dispatch/beadWorkspaces.ts'];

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
    // `bd dolt push` updates the bead store's Dolt backup, not a git branch. The rule guards git refs; storeCompaction.ts's
    // user-confirmed `bd dolt push --force` after a compaction (docs/design/store-compaction.md) is the one such push, so
    // any other file's dolt push stays scanned.
    if (/['"`]dolt['"`]\s*,\s*['"`]push['"`]/.test(line) && file === 'dispatch/storeCompaction.ts') {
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
      } else if (!LEASED_DELETE_ALLOWED.has(file) || !/['"`]--delete['"`]/.test(line)) {
        found.push(`${at} leased push outside a ${[...LEASED_DELETE_ALLOWED].join(' / ')} --delete`);
      }
    }
  });
  return found;
}

suite('the extension host force-pushes nothing (bw-mjzh.6 AC3)', () => {
  test('no non-test src/ push uses --force, -f, --mirror, a +refspec or an unpinned lease; the only lease is the cleanup delete in mergeGit.ts', () => {
    const found = sourceFiles(SRC).flatMap((f) => forcedPushes(path.relative(SRC, f).split(path.sep).join('/'), fs.readFileSync(f, 'utf8')));
    assert.deepStrictEqual(found, []);
  });

  test('no push force flag anywhere in the queue, verify or branch-push paths (bw-mjzh.6 AC3)', () => {
    for (const rel of NO_FORCE_PATHS) {
      const text = fs.readFileSync(path.join(SRC, rel), 'utf8');
      assert.deepStrictEqual(forcedPushes(rel, text), [], rel);
      // code only: a doc comment may say "no --force-with-lease"; a string naming a lease or a mirror push may not
      // (`git worktree remove --force` and `fs.rm({ force })` are not pushes and are not this rule's)
      const code = text.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
      assert.doesNotMatch(code, /force-with-lease|force-if-includes|['"`]--mirror['"`]/, `${rel} names a push force flag`);
    }
  });

  test('the handoff push is exactly `push -u origin <ref>:<ref>`', () => {
    const text = fs.readFileSync(path.join(SRC, 'dispatch/branchPush.ts'), 'utf8');
    assert.match(text, /const args = \['push', '-u', 'origin', `\$\{ref\}:\$\{ref\}`\];/);
    assert.doesNotMatch(text, /--force|META_PUSHED_COMMIT/);
  });

  test('the scan flags each forbidden shape and accepts only the pinned cleanup delete', () => {
    const flagged = (line: string, file = 'dispatch/mergeGit.ts') => forcedPushes(file, line).length;
    assert.strictEqual(flagged("run(cwd, ['push', '--force', 'origin', branch]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', '-f', 'origin', branch]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', '--mirror', 'origin']);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', 'origin', `+${branch}`]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', '--force-with-lease', 'origin', branch]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', `--force-with-lease=${ref}`, 'origin', branch]);"), 1);
    // a pinned lease on anything but the cleanup delete, or in any other file, is no longer allowed (it was the handoff push's)
    assert.strictEqual(flagged("run(cwd, ['push', `--force-with-lease=${ref}:${sha}`, 'origin', `${ref}:${ref}`]);"), 1);
    assert.strictEqual(flagged("run(cwd, ['push', `--force-with-lease=${ref}:${sha}`, 'origin', '--delete', branch]);", 'dispatch/branchPush.ts'), 1);
    assert.strictEqual(flagged("run(cwd, ['push', `--force-with-lease=${ref}:${sha}`, 'origin', '--delete', branch]);"), 0);
    assert.strictEqual(flagged("run(cwd, ['push', '-u', 'origin', `${ref}:${ref}`]);", 'dispatch/branchPush.ts'), 0);
    assert.strictEqual(flagged("run(cwd, ['push', 'origin', `${tip}:refs/heads/${mainRef}`]);"), 0);
    // the Dolt store backup push is exempt in storeCompaction.ts only; a git force push there or a dolt force push elsewhere is not
    assert.strictEqual(flagged("await bd(['dolt', 'push', '--force']);", 'dispatch/storeCompaction.ts'), 0);
    assert.strictEqual(flagged("await bd(['dolt', 'push', '--force']);", 'dispatch/other.ts'), 1);
    assert.strictEqual(flagged("run(cwd, ['push', '--force', 'origin', branch]);", 'dispatch/storeCompaction.ts'), 1);
  });
});
