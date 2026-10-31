/**
 * Close-out report persistence (bw-msxj.4): a report is committed to the repo, not held in the panel, so a fresh
 * session can resume it. Layout, per epic `<id>`, under `docs/closeouts/`:
 *
 *   docs/closeouts/<id>/<stamp>.md          the report (markdown)
 *   docs/closeouts/<id>/<stamp>/<image>     its images, which the markdown references as `<stamp>/<image>`
 *
 * `<stamp>` is the UTC save time, `YYYY-MM-DDTHHMMSSZ` (no colons: a valid Windows file name). A re-run writes a new
 * stamp and never touches an earlier report. The epic's metadata `closeout_report` holds the repo-relative path of the
 * newest `.md`; it is set only after the files are on disk, so it never points at nothing. Path and key format:
 * docs/design/closeout.md "Report store". No `vscode` import, no process spawning: the metadata store is a seam
 * (`ReportMeta`), the repo root is a parameter.
 */

import * as fs from 'fs';
import * as path from 'path';

/** Epic metadata key holding the repo-relative path of the newest close-out report. */
export const META_CLOSEOUT_REPORT = 'closeout_report';

/** Repo-relative folder every close-out report lives under. */
export const CLOSEOUT_DIR = 'docs/closeouts';

export interface ReportImage {
  /** File name only, e.g. `ac1.png`. */
  name: string;
  bytes: Uint8Array;
}

export interface CloseoutReport {
  epicId: string;
  markdown: string;
  images: ReportImage[];
}

/** Where the epic's pointer lives (the backend's `setMetadata`, plus a read of the epic's metadata). */
export interface ReportMeta {
  get(id: string, key: string): Promise<string | undefined>;
  set(id: string, key: string, value: string): Promise<void>;
}

const EPIC_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const IMAGE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*\.(?:png|gif|jpe?g|svg|webp)$/i;
const STAMP = '\\d{4}-\\d{2}-\\d{2}T\\d{6}Z';

/** `2026-10-31T061648Z`: the UTC time to the second, safe in a file name on every platform. */
export function reportStamp(at: Date): string {
  return at.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '');
}

function checkEpicId(epicId: string): void {
  if (!EPIC_ID.test(epicId)) {
    throw new Error(`close-out report: unsafe epic id ${JSON.stringify(epicId)}`);
  }
}

function checkPointer(epicId: string, pointer: string): void {
  if (!new RegExp(`^${CLOSEOUT_DIR}/${epicId.replace(/\./g, '\\.')}/${STAMP}\\.md$`).test(pointer)) {
    throw new Error(`${META_CLOSEOUT_REPORT} on ${epicId} is not ${CLOSEOUT_DIR}/${epicId}/<stamp>.md: ${JSON.stringify(pointer)}`);
  }
}

/** The path of a stamp that is not taken yet: a save in the same second as another moves to the next second. */
function freeStamp(root: string, epicId: string, at: Date): string {
  for (let t = at.getTime(); ; t += 1000) {
    const stamp = reportStamp(new Date(t));
    if (!fs.existsSync(path.join(root, CLOSEOUT_DIR, epicId, `${stamp}.md`))) {
      return stamp;
    }
  }
}

/**
 * Writes `report` as a new dated version, then moves the epic's `closeout_report` to it, then reads it back and
 * throws if what a fresh session would read differs. Earlier versions stay.
 */
export async function saveReport(
  repoRoot: string,
  meta: ReportMeta,
  report: CloseoutReport,
  now: () => Date = () => new Date(),
): Promise<{ path: string; stamp: string }> {
  checkEpicId(report.epicId);
  for (const image of report.images) {
    if (!IMAGE_NAME.test(image.name)) {
      throw new Error(`close-out report: unsafe image name ${JSON.stringify(image.name)}`);
    }
  }
  const stamp = freeStamp(repoRoot, report.epicId, now());
  const dir = path.join(repoRoot, CLOSEOUT_DIR, report.epicId);
  const relative = `${CLOSEOUT_DIR}/${report.epicId}/${stamp}.md`;

  fs.mkdirSync(dir, { recursive: true });
  if (report.images.length > 0) {
    fs.mkdirSync(path.join(dir, stamp), { recursive: true });
  }
  for (const image of report.images) {
    fs.writeFileSync(path.join(dir, stamp, image.name), image.bytes);
  }
  fs.writeFileSync(path.join(dir, `${stamp}.md`), report.markdown, 'utf8');
  await meta.set(report.epicId, META_CLOSEOUT_REPORT, relative);

  const back = await readReport(repoRoot, meta, report.epicId);
  if (!back || back.path !== relative || back.report.markdown !== report.markdown || back.report.images.length !== report.images.length) {
    throw new Error(`close-out report for ${report.epicId} did not read back from ${relative}`);
  }
  return { path: relative, stamp };
}

/** The epic's newest report, found through its `closeout_report` metadata; undefined when it has none. */
export async function readReport(
  repoRoot: string,
  meta: ReportMeta,
  epicId: string,
): Promise<{ path: string; report: CloseoutReport } | undefined> {
  checkEpicId(epicId);
  const pointer = await meta.get(epicId, META_CLOSEOUT_REPORT);
  if (!pointer) {
    return undefined;
  }
  checkPointer(epicId, pointer);
  const file = path.join(repoRoot, pointer);
  const markdown = fs.readFileSync(file, 'utf8');
  const imageDir = file.replace(/\.md$/, '');
  const images: ReportImage[] = fs.existsSync(imageDir)
    ? fs
        .readdirSync(imageDir)
        .filter((name) => IMAGE_NAME.test(name))
        .sort()
        .map((name) => ({ name, bytes: new Uint8Array(fs.readFileSync(path.join(imageDir, name))) }))
    : [];
  return { path: pointer, report: { epicId, markdown, images } };
}
