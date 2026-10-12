import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/** The repo root, from `out/test/suite/backend/`. */
const ROOT = path.resolve(__dirname, '..', '..', '..', '..');
const SRC = path.join(ROOT, 'src');

/** Every .ts file under `src/`, except src/backend/** (bdBackend.ts's own module graph), src/test/**
 * (fixtures legitimately construct a BdBackend for setup) and src/extension.ts (the single
 * instantiation point, src/dispatch/snapshot.ts:28's SnapshotSource is built there). */
function candidateFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    const rel = path.relative(SRC, p);
    if (e.isDirectory()) {
      if (rel === 'backend' || rel === 'test') {
        continue;
      }
      out.push(...candidateFiles(p));
    } else if (e.isFile() && e.name.endsWith('.ts') && rel !== 'extension.ts') {
      out.push(p);
    }
  }
  return out;
}

suite('src/backend/bdBackend.ts is read only through SnapshotSource/IssueBackend (bw-bhmc.1, bw-c5g)', () => {
  test('nothing outside src/backend/**, src/test/** and extension.ts imports bdBackend.ts', () => {
    for (const file of candidateFiles(SRC)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
        if (!m[1].startsWith('.')) {
          continue;
        }
        const resolved = path.resolve(path.dirname(file), m[1]);
        assert.ok(!/[\\/]backend[\\/]bdBackend$/.test(resolved), `${path.relative(ROOT, file)} imports bdBackend.ts directly: ${m[1]}`);
      }
    }
  });
});
