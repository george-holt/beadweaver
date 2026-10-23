'use strict';

// Section 1's staged shot (bw-jfdv): the dry run builds the scratch folders and the six-branch repo, starts the four
// stand-in sessions headless and reports what each was doing when it settled.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const chaos = require('./terminal-chaos');
const session = require('./chaos-session');

const SCRIPT = path.join(__dirname, 'terminal-chaos.js');

test('a dry run creates four terminal sessions, one stopped at a question, and a repo with six bead/... branches', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-terminal-chaos-'));
  try {
    const r = spawnSync(process.execPath, [SCRIPT, '--out', out], { encoding: 'utf8', timeout: 60_000, windowsHide: true });
    assert.strictEqual(r.status, 0, `dry run failed: ${r.stderr}`);
    const report = JSON.parse(fs.readFileSync(path.join(out, 'dry-run.json'), 'utf8'));

    assert.strictEqual(report.sessions.length, 4);
    for (const s of report.sessions) {
      assert.ok(fs.statSync(s.cwd).isDirectory(), `${s.name} runs in its own scratch folder`);
      assert.ok(s.aliveAtEnd, `${s.name} was still running when the dry run settled, as a live claude is`);
    }
    assert.strictEqual(new Set(report.sessions.map((s) => s.cwd)).size, 4, 'four different folders');
    const asking = report.sessions.filter((s) => s.state === 'question');
    assert.strictEqual(asking.length, 1, 'exactly one session is stopped at a question');
    assert.match(asking[0].output, /\?\s*\n[\s\S]*1\. [\s\S]*2\. /, 'the question and its options are on screen');
    assert.ok(asking[0].output.trimEnd().endsWith('>'), 'and it sits at its prompt, waiting for an answer');

    // The repo itself, not only the report: `git branch` there lists six bead/... branches.
    const branches = spawnSync('git', ['branch', '--format=%(refname:short)'], { cwd: report.repo, encoding: 'utf8', windowsHide: true })
      .stdout.split(/\r?\n/)
      .filter(Boolean);
    const beadBranches = branches.filter((b) => b.startsWith('bead/'));
    assert.strictEqual(beadBranches.length, 6, `git branch: ${branches.join(', ')}`);
    assert.deepStrictEqual(report.branches, beadBranches);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('the --record path writes recording.mp4, recording-meta.json and slide.png (outputs it names)', () => {
  assert.deepStrictEqual(chaos.RECORD_OUTPUTS, ['recording.mp4', 'recording-meta.json', 'slide.png']);
});

test("the slide carries the three tools and the script's line, verbatim", () => {
  const text = chaos.SLIDE.items.join(' ') + ' ' + chaos.SLIDE.line;
  for (const word of ['Issue tracker', 'CI', 'Source control']) assert.ok(chaos.SLIDE.items.includes(word), word);
  assert.match(text, /built for a team of humans; best practice priced for a large one/);
});

test('slideArgs draws every slide line from a text file (no filter escaping of the text) at the asked size', () => {
  const args = chaos.slideArgs({ output: 'out/slide.png', textFiles: ['a.txt', 'b.txt', 'c.txt', 'd.txt'], fontFile: 'C:/Windows/Fonts/segoeui.ttf', width: 3840, height: 2160 });
  const filter = args[args.indexOf('-vf') + 1];
  assert.match(args.join(' '), /color=c=0x[0-9a-f]{6}:s=3840x2160/);
  for (const f of ['a.txt', 'b.txt', 'c.txt', 'd.txt']) assert.ok(filter.includes(`textfile='${f}'`), f);
  assert.ok(filter.includes("fontfile='C\\:/Windows/Fonts/segoeui.ttf'"), 'the drive colon is escaped for the filter graph');
  assert.strictEqual(args.at(-1), 'out/slide.png');
});

test('no session transcript names a real person, path or host', () => {
  for (const kind of session.KINDS) {
    const text = session.transcript(kind, { repoName: 'trip-split', branches: [] }).join('\n');
    assert.doesNotMatch(text, /Georg|Users[\\/]|@[a-z]+\.[a-z]/i, kind);
  }
});

test('the branches pane prints git branch for the repo it is given', () => {
  const lines = session.transcript('branches', { repoName: 'trip-split', branches: ['bead/tp-kdnq', 'bead/tp-wxyz'], current: 'main' });
  assert.match(lines[0], /trip-split \$ git branch/);
  assert.ok(lines.includes('  bead/tp-kdnq'));
  assert.ok(lines.includes('* main'));
});
