import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MainFiles, safeRel } from '../../dispatch/mainFiles';

/** An in-memory `MainFiles` (what `gitMainFiles` reads from the main ref): `files` maps repo-relative paths to contents. */
export function fakeMainFiles(files: Record<string, string>): MainFiles & { materializedPaths: string[] } {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-fakemain-'));
  const made: string[] = [];
  const copies = new Map<string, string>();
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
    /** The paths `materialize` copied, in order (a test asserts nothing was copied until it was asked). */
    materializedPaths: made,
    ready: async () => {},
    kind,
    read: async (rel) => (kind(rel) === 'file' ? files[safeRel(rel) as string] : undefined),
    files: list,
    materialize: async (rel) => {
      const p = safeRel(rel);
      const k = kind(rel);
      if (!p || !k) {
        return undefined;
      }
      const dest = path.join(tempRoot, ...p.split('/'));
      made.push(p);
      if (k === 'file') {
        copy(p, dest);
      } else {
        list(p).forEach((f) => copy(`${p}/${f}`, path.join(dest, ...f.split('/'))));
      }
      copies.set(p, dest);
      return dest;
    },
    materialized: (rel) => {
      const p = safeRel(rel);
      return p ? copies.get(p) : undefined;
    },
    dispose: () => fs.rmSync(tempRoot, { recursive: true, force: true }),
  };
}
