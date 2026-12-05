import * as assert from 'assert';
import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BdBackend, execBd } from '../../backend/bdBackend';
import { TextField } from '../../backend/types';
import { initPreparedStore } from '../preparedStore';

/**
 * `updateText`'s contract against a REAL bd (bw-yzwf.1): every byte of a free-text field survives
 * `bd edit`'s temp-file round trip, for all five fields. `*.real.test.ts`: integration tier only
 * (see src/test/suite/index.ts), skipped only when bd is absent.
 */
const ENV = { BEADS_DOLT_SHARED_SERVER: 'false', BD_DOLT_SHARED_SERVER: 'false' };

function bdInstalled(): boolean {
  try {
    execFileSync('bd', ['--version'], { shell: process.platform === 'win32', stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

const FIELDS: TextField[] = ['title', 'description', 'acceptanceCriteria', 'design', 'notes'];

const TRICKY_VALUES: [string, string][] = [
  ['shell metacharacters and backticks', '" & | ^ % ! < > ; $() `'],
  ['a leading --flag', '--not-a-flag, just text'],
  ['CRLF multi-line text', 'line1\r\nline2\r\nline3'],
  ['LF multi-line text', 'line1\nline2\nline3'],
  ['unicode and emoji', 'café 日本語 🎉'],
  ['10 kB text', 'A'.repeat(10 * 1024)],
];

suite('text-write contract (real bd, bw-yzwf.1)', function () {
  this.timeout(120000);
  let dir = '';
  let backend: BdBackend;
  let id = '';

  suiteSetup(async function () {
    if (!bdInstalled()) {
      console.log('SKIPPED: bd is not installed, so the text-write contract cannot run');
      this.skip();
    }
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-textwrite-'));
    const opts = { cwd: dir, shell: process.platform === 'win32', stdio: 'ignore' as const, env: { ...process.env, ...ENV } };
    execFileSync('git', ['init', '-q', '.'], opts);
    initPreparedStore(['--prefix', 'zz', '--non-interactive'], opts);
    backend = new BdBackend(dir, execBd, async () => ENV);
    id = (await backend.create({ title: 'text-write probe', priority: 2, issueType: 'task' })).id;
  });

  suiteTeardown(() => {
    if (dir) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      } catch {
        // Windows can keep the embedded store's files locked a moment; a leftover temp directory is not a failure.
      }
    }
  });

  for (const field of FIELDS) {
    for (const [label, value] of TRICKY_VALUES) {
      // bd's own schema caps the `title` column well under 10 kB ("string ... is too large for column
      // 'title'", confirmed against real bd); every other field accepted it.
      if (field === 'title' && label === '10 kB text') {
        continue;
      }
      test(`${field}: round-trips ${label} byte-identical via show`, async () => {
        await backend.updateText(id, field, value);
        const issue = await backend.show(id);
        assert.strictEqual(issue[field], value);
      });
    }
  }

  test('an empty value round-trips for every field but title', async () => {
    for (const field of FIELDS.filter((f): f is Exclude<TextField, 'title'> => f !== 'title')) {
      await backend.updateText(id, field, 'placeholder, so emptying it is a real change');
      await backend.updateText(id, field, '');
      const issue = await backend.show(id);
      assert.strictEqual(issue[field] ?? '', '');
    }
  });
});
