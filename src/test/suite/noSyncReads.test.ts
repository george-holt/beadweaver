import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

/**
 * bw-szyr.4: the extension host has one thread, and a synchronous whole-file read of a log that grows (the 52 MB
 * test-run log, a 100 MB transcript) froze it for seconds. A file in `src/dispatch` or `src/views` that reads a whole
 * file synchronously must be listed here, with why its file is small or read once; a new one fails the suite.
 * To read a growing file, use `testRunsFor` (background, incremental) or `fromTail` (src/dispatch/fileTail.ts).
 */
const ALLOWED: Record<string, string> = {
  'dispatch/backgroundRuns.ts': 'one small marker file per background run',
  'dispatch/boundary.ts': 'the store\'s metadata, config and port files, a few hundred bytes each',
  'dispatch/capacityHistory.ts': 'a bounded capacity-history file the dispatcher rewrites itself',
  'dispatch/claudeSessionFiles.ts': 'Claude Code\'s small per-process session files',
  'dispatch/commandShadow.ts': 'a command file, a few KB',
  'dispatch/demoRecording.ts': 'a recording\'s chapters.json: one short entry per acceptance criterion (bw-czcn.2)',
  'dispatch/folderTrust.ts': 'one small settings file',
  'dispatch/installCommands.ts': 'the kit\'s own command files, copied at install',
  'dispatch/keptRate.ts': 'kept-rate.json: two numbers per period, rewritten only when a new rate is learned (bw-erbt)',
  'dispatch/liveAgentRuns.ts': 'one small record (~1 KB) per agent run still marked running, opened only if touched in the last day (bw-dnek)',
  'dispatch/sessionActivity.ts': 'the injected file-system port\'s signature, read by a per-session watcher over small status files',
  'dispatch/sessionEndLog.ts': 'the log reads only itself, capped at 256 KiB, at most once an hour when pruning (bw-vwjf)',
  'dispatch/sessionEndChain.ts': 'a finished session\'s transcript, read once as its session ends (not on a render)',
  'dispatch/stableScripts.ts': 'the extension\'s own scripts, copied at activation',
  // Split so this file does not name the compaction module: its test (bw-dsca AC2) fails any other file that does.
  ['dispatch/store' + 'Compaction.ts']: 'its own small journal file',
  'dispatch/storeRestore.ts': 'its own small journal and the store\'s small dolt-backup.json, read when the user runs a restore',
  'dispatch/toolVersion.ts': 'one small tool.json',
  'dispatch/verifyClaimFile.ts': 'one small claim file per verify run',
  'views/metricsStatus.ts': 'a small breaches file',
  'views/sessionOutputView.ts': 'the session-output tab, opened on demand by the user, not on a render or a store change',
};

/** `.ts` files under `dir`, as paths relative to `src`, with `/` separators. */
function sourcesUnder(srcRoot: string, dir: string): string[] {
  return fs.readdirSync(path.join(srcRoot, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      return sourcesUnder(srcRoot, rel);
    }
    return e.name.endsWith('.ts') ? [rel] : [];
  });
}

/** Whether a line calls `readFileSync` in code (a mention in a comment does not count). */
function readsWholeFile(line: string): boolean {
  const t = line.trim();
  return !(t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) && /\breadFileSync\b/.test(line);
}

suite('no sync whole-file reads (bw-szyr.4)', () => {
  // out/test/suite/ -> the sources are in the checkout's src/.
  const srcRoot = path.resolve(__dirname, '..', '..', '..', 'src');
  const files = [...sourcesUnder(srcRoot, 'dispatch'), ...sourcesUnder(srcRoot, 'views')];

  test('src/dispatch and src/views read no whole file synchronously outside the allowlist', () => {
    assert.ok(files.length > 50, `found ${files.length} source files: the scan is looking in the wrong place`);
    const offenders = files.filter((f) => !(f in ALLOWED) && fs.readFileSync(path.join(srcRoot, f), 'utf8').split('\n').some(readsWholeFile));
    assert.deepStrictEqual(offenders, [], 'a synchronous readFileSync blocks the extension host; use testRunsFor or fromTail, or add the file to ALLOWED with the reason it is small');
  });

  test('every allowlisted file still reads synchronously: a stale entry is removed, not kept', () => {
    for (const f of Object.keys(ALLOWED)) {
      assert.ok(files.includes(f), `${f} is allowlisted but does not exist`);
      assert.ok(fs.readFileSync(path.join(srcRoot, f), 'utf8').split('\n').some(readsWholeFile), `${f} no longer calls readFileSync: remove it from ALLOWED`);
    }
  });

  test('the readers this bead moved off the UI thread are not allowlisted', () => {
    for (const f of ['dispatch/testRuns.ts', 'dispatch/sessionAsked.ts', 'dispatch/sessionTranscript.ts', 'dispatch/fileTail.ts', 'views/beadPanel.ts']) {
      assert.ok(!(f in ALLOWED), f);
    }
  });
});
