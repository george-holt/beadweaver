import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { gitNetworkDir, gitVerb, isNetworkGit, recordGitNetworkCall } from '../../../metrics/gitNetwork';

suite('gitNetwork recorder (bw-mjzh.10)', () => {
  test('gitVerb skips leading -c and -C options; only remote verbs are network git', () => {
    assert.strictEqual(gitVerb(['-c', 'user.name=x', 'fetch', 'origin']), 'fetch');
    assert.strictEqual(gitVerb(['-C', 'dir', 'ls-remote', 'origin']), 'ls-remote');
    for (const a of [['fetch'], ['ls-remote'], ['pull'], ['push'], ['clone']]) {
      assert.ok(isNetworkGit(a), a[0]);
    }
    for (const a of [['rev-parse', 'HEAD'], ['merge-base', 'a', 'b'], ['update-ref', 'r', 'x'], ['remote', 'get-url', 'origin'], []]) {
      assert.ok(!isNetworkGit(a), a.join(' '));
    }
  });

  test('a network call outside the temp dir appends one line; a local call and a scratch repo write nothing', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gitnet-'));
    try {
      const outside = path.parse(os.tmpdir()).root; // a cwd that is not under the OS temp dir
      const now = new Date('2026-11-04T12:00:00.000Z');
      assert.strictEqual(recordGitNetworkCall(['rev-parse', 'HEAD'], outside, now, home), false);
      assert.strictEqual(recordGitNetworkCall(['fetch', 'origin', 'main'], path.join(os.tmpdir(), 'scratch-repo'), now, home), false);
      assert.strictEqual(recordGitNetworkCall(['fetch', 'origin', 'main'], outside, now, home), true);
      const lines = fs.readFileSync(path.join(gitNetworkDir(home), '2026-11-04.jsonl'), 'utf8').trim().split('\n');
      assert.strictEqual(lines.length, 1);
      const s = JSON.parse(lines[0]);
      assert.deepStrictEqual({ verb: s.verb, at: s.at }, { verb: 'fetch', at: '2026-11-04T12:00:00.000Z' });
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });

  test('a write failure is swallowed', () => {
    const file = path.join(os.tmpdir(), `bw-gitnet-file-${process.pid}`);
    fs.writeFileSync(file, 'x');
    try {
      // home is a file, so mkdir under it fails
      assert.strictEqual(recordGitNetworkCall(['fetch'], path.parse(os.tmpdir()).root, new Date(), file), false);
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
});
