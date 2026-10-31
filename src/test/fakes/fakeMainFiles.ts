import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MainFiles, safeRel } from '../../dispatch/mainFiles';

/** An in-memory `MainFiles` (what `gitMainFiles` reads from the main ref): `files` maps repo-relative paths to contents. */
export function fakeMainFiles(files: Record<string, string>): MainFiles & { materialized: string[] } {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fakemain-'));
  const materialized: string[] = [];
  const kind: MainFiles['kind'] = (rel) => {
    const p = safeRel(rel);
    return p === undefined ? undefined : p in files ? 'file' : Object.keys(files).some((f) => f.startsWith(`${p}/`)) ? 'folder' : undefined;
  };
  const list = (rel: string): string[] => {
    const p = safeRel(rel);
    return p === undefined ? [] : Object.keys(files).filter((f) => f.startsWith(`${p}/`)).map((f) => f.slice(p.length + 1)).sort();
  };
  const copy = (rel: string, dest: string): void => {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, files[rel]);
  };
  return {
    tempRoot,
    materialized,
    kind,
    read: (rel) => (kind(rel) === 'file' ? files[safeRel(rel) as string] : undefined),
    files: list,
    materialize: (rel) => {
      const p = safeRel(rel);
      const k = kind(rel);
      if (!p || !k) {
        return undefined;
      }
      const dest = path.join(tempRoot, ...p.split('/'));
      materialized.push(p);
      if (k === 'file') {
        copy(p, dest);
      } else {
        list(p).forEach((f) => copy(`${p}/${f}`, path.join(dest, ...f.split('/'))));
      }
      return dest;
    },
    dispose: () => fs.rmSync(tempRoot, { recursive: true, force: true }),
  };
}
