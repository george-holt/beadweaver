import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CloseoutReport, META_CLOSEOUT_REPORT, readReport, ReportMeta, reportStamp, saveReport } from '../../../closeout/reportStore';

/** An in-memory epic metadata store: the seam `saveReport` writes the pointer through. */
function memoryMeta(): ReportMeta & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return {
    values,
    get: async (id, key) => values.get(`${id}/${key}`),
    set: async (id, key, value) => void values.set(`${id}/${key}`, value),
  };
}

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]);

function report(markdown = '# Close-out: fx-epic\n\n![shot](shot.png)\n'): CloseoutReport {
  return { epicId: 'fx-epic', markdown, images: [{ name: 'shot.png', bytes: PNG }] };
}

suite('closeout report store (bw-msxj.4)', () => {
  let root: string;
  setup(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-closeout-store-'));
  });
  teardown(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  test('save writes the markdown and images, sets closeout_report, and read-back returns the same report', async () => {
    const meta = memoryMeta();
    const saved = await saveReport(root, meta, report(), () => new Date('2026-10-31T06:16:48Z'));

    assert.strictEqual(saved.path, 'docs/closeouts/fx-epic/2026-10-31T061648Z.md');
    assert.ok(fs.existsSync(path.join(root, saved.path)), 'the markdown file is on disk');
    assert.ok(fs.existsSync(path.join(root, 'docs/closeouts/fx-epic/2026-10-31T061648Z/shot.png')), 'the image is on disk');
    assert.strictEqual(meta.values.get(`fx-epic/${META_CLOSEOUT_REPORT}`), saved.path);

    // A fresh session has only the metadata and the repo.
    const back = await readReport(root, meta, 'fx-epic');
    assert.ok(back);
    assert.strictEqual(back.path, saved.path);
    assert.deepStrictEqual(back.report, report());
  });

  test('a second save creates a new dated file, moves the pointer, and leaves the first', async () => {
    const meta = memoryMeta();
    const first = await saveReport(root, meta, report('first\n'), () => new Date('2026-10-31T06:16:48Z'));
    const second = await saveReport(root, meta, report('second\n'), () => new Date('2026-11-02T09:00:00Z'));

    assert.notStrictEqual(first.path, second.path);
    assert.strictEqual(meta.values.get(`fx-epic/${META_CLOSEOUT_REPORT}`), second.path);
    assert.strictEqual(fs.readFileSync(path.join(root, first.path), 'utf8'), 'first\n', 'the first report is untouched');
    assert.strictEqual((await readReport(root, meta, 'fx-epic'))?.report.markdown, 'second\n');
  });

  test('two saves in the same second never overwrite each other', async () => {
    const meta = memoryMeta();
    const now = () => new Date('2026-10-31T06:16:48Z');
    const a = await saveReport(root, meta, report('a\n'), now);
    const b = await saveReport(root, meta, report('b\n'), now);
    assert.notStrictEqual(a.path, b.path);
    assert.strictEqual(fs.readFileSync(path.join(root, a.path), 'utf8'), 'a\n');
    assert.strictEqual(fs.readFileSync(path.join(root, b.path), 'utf8'), 'b\n');
  });

  test('read returns undefined for an epic with no report, and refuses a pointer outside docs/closeouts/<epic>/', async () => {
    const meta = memoryMeta();
    assert.strictEqual(await readReport(root, meta, 'fx-epic'), undefined);
    meta.values.set(`fx-epic/${META_CLOSEOUT_REPORT}`, '../../secret.md');
    await assert.rejects(readReport(root, meta, 'fx-epic'), /closeout_report/);
  });

  test('save refuses an unsafe epic id or image name before writing anything', async () => {
    const meta = memoryMeta();
    await assert.rejects(saveReport(root, meta, { ...report(), epicId: '../x' }), /epic id/);
    await assert.rejects(saveReport(root, meta, { ...report(), images: [{ name: '../evil.png', bytes: PNG }] }), /image name/);
    assert.ok(!fs.existsSync(path.join(root, 'docs')), 'nothing was written');
    assert.strictEqual(meta.values.size, 0);
  });

  test('reportStamp is a file-name-safe UTC timestamp', () => {
    assert.strictEqual(reportStamp(new Date('2026-10-31T06:16:48.912Z')), '2026-10-31T061648Z');
  });
});
