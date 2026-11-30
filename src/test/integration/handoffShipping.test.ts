import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawnSync } from 'child_process';
import { Issue } from '../../backend/types';
import { dispatchPermissionFlags } from '../../dispatch/permissions';
import { Launcher, LauncherBackend, SessionTerminals } from '../../dispatch/launcher';
import { dispatchCommandName } from '../../dispatch/stealthCommands';
import { findPluginCommandProblems, nodeCommandFs } from '../../dispatch/commandShadow';

// bw-rdcs.16: a dispatched session in a repo that is not Beadweaver has no scripts/dispatch/handoff.js in its
// worktree, so the extension ships the script and the launch hands the session its absolute path.

const repo = path.resolve(__dirname, '../../../');
const SCRIPT = 'C:/ext/scripts/dispatch/handoff.js';

const issue: Issue = { id: 'bw-a', title: 'a', status: 'open', priority: 1, issueType: 'task', acceptanceCriteria: 'It works.', labels: [], dependencies: [] };

function launcherWith(handoff: (() => string | undefined) | undefined, override?: string) {
  const started: string[] = [];
  // Typed, not cast: a method LauncherBackend gains (as `update` did, bw-vzhd.14) fails the compile here instead of
  // throwing "this.backend.update is not a function" at run time.
  const backend: LauncherBackend = {
    ready: async () => [issue],
    list: async () => [issue],
    show: async () => ({ ...issue, metadata: { dispatch_sling: 'x' } }),
    addLabel: async () => undefined,
    removeLabel: async () => undefined,
    relabel: async () => undefined,
    setMetadata: async () => undefined,
    update: async () => undefined,
    unsetMetadata: async () => undefined,
    setStatus: async () => undefined,
  };
  const terminals = { open: (_i: string, c: string) => started.push(c) } as unknown as SessionTerminals;
  const workspaces = { ensure: async () => ({ branch: 'bead/bw-a', path: 'C:/wt/bw-a' }), discard: async () => undefined, push: async () => undefined };
  const launcher = new Launcher(backend, terminals, () => 2, () => [], () => override, workspaces, () => 'sid', () => 'PERMS', handoff);
  return { launcher, started };
}

suite('shipping the handoff script (bw-rdcs.16)', () => {
  test('the launch prompt carries the absolute path of the extension-shipped handoff script', async () => {
    const { launcher, started } = launcherWith(() => SCRIPT);
    await launcher.launch('bw-a');
    assert.strictEqual(started[0], `claude PERMS --name "bead bw-a" --session-id sid "/beadweaver-kit:bw-dispatch bw-a ${SCRIPT}"`);
  });

  test('no shipped script known: the prompt is unchanged', async () => {
    const { launcher, started } = launcherWith(undefined);
    await launcher.launch('bw-a');
    assert.strictEqual(started[0], 'claude PERMS --name "bead bw-a" --session-id sid "/beadweaver-kit:bw-dispatch bw-a"');
  });

  test('a sessionCommand override can use {handoff}', async () => {
    const { launcher, started } = launcherWith(() => SCRIPT, 'node fake.js {id} {handoff}');
    await launcher.launch('bw-a');
    assert.strictEqual(started[0], `node fake.js bw-a ${SCRIPT}`);
  });

  test('the permission flags allow running exactly that script, and only when the path is shell-inert', () => {
    assert.ok(dispatchPermissionFlags([], SCRIPT).includes(`"Bash(node ${SCRIPT}:*)"`));
    assert.ok(!dispatchPermissionFlags([]).includes(SCRIPT));
    assert.ok(!dispatchPermissionFlags([], 'C:/a b/h"x.js').includes('a b'));
  });

  test('the command file takes the script path from its second argument, not from the repo, and falls back to the repo copy', () => {
    const text = fs.readFileSync(path.join(repo, '.claude', 'commands', 'bw-dispatch.md'), 'utf8');
    // Claude Code 2.1.293 numbers positional arguments from $0 (probe, bw-awzr): `/cmd a b` gives $0=a, $1=b, $2 empty.
    assert.match(text, /node \$1 \$0 /);
    assert.match(text, /work bead \*\*\$0\*\*/);
    assert.doesNotMatch(text, /\$2/, 'there are only two arguments, so $2 is never set');
    assert.doesNotMatch(text, /\$ARGUMENTS/);
    assert.match(text, /scripts\/dispatch\/handoff\.js/, 'the fallback for a launch that passed no path (a custom sessionCommand)');
  });

  test('bw-jksn: the installed command names no kit path, and the phase script it points at ships beside the handoff script', () => {
    const text = fs.readFileSync(path.join(repo, '.claude', 'commands', 'bw-dispatch.md'), 'utf8');
    // Install Commands copies only this file, so a Shared-setup repo has no .claude/kit and no kit/.
    assert.doesNotMatch(text, /\.claude\/kit|kit\//);
    assert.match(text, /node <phase-script> \$0 scope/);
    assert.match(text, /`handoff\.js` replaced by `phase\.js`/);
    assert.ok(fs.existsSync(path.join(repo, 'scripts', 'dispatch', 'phase.js')));
    const lines = fs.readFileSync(path.join(repo, '.vscodeignore'), 'utf8').split(/\r?\n/);
    for (const kept of ['!scripts/dispatch/phase.js', '!kit/scripts/bw-phase.js', '!kit/hooks/lib/bd-common.js']) {
      assert.ok(lines.includes(kept), `${kept} must survive the scripts/** and kit/** ignores`);
    }
    // Every path the command names under .claude/ is the command itself (the only thing Install Commands writes).
    const named = [...text.matchAll(/\.claude\/[\w./-]+/g)].map((m) => m[0]);
    assert.deepStrictEqual(named.filter((p) => !p.startsWith('.claude/commands/bw-dispatch.md')), []);
  });

  test('bw-jksn: the permission flags also allow the sibling phase script, never one for a non-handoff path', () => {
    assert.ok(dispatchPermissionFlags([], SCRIPT).includes('"Bash(node C:/ext/scripts/dispatch/phase.js:*)"'));
    assert.ok(!dispatchPermissionFlags([], 'C:/ext/other.js').includes('phase.js'));
  });

  test('bw-jksn: the shipped phase script reports a phase and rejects a missing id', () => {
    const script = path.join(repo, 'scripts', 'dispatch', 'phase.js');
    const bad = spawnSync(process.execPath, [script], { encoding: 'utf8' });
    assert.strictEqual(bad.status, 1);
    assert.match(bad.stderr, /missing <id>/);
    const unknown = spawnSync(process.execPath, [script, 'bw-x', 'nonsense'], { encoding: 'utf8' });
    assert.strictEqual(unknown.status, 1);
    assert.match(unknown.stderr, /unknown phase/);
  });

  test('the command file and the script name the same contract version, so an installed copy of either cannot drift silently', () => {
    const cmd = fs.readFileSync(path.join(repo, '.claude', 'commands', 'bw-dispatch.md'), 'utf8').match(/bw-handoff-contract: (\d+)/);
    // The script re-exports CONTRACT from kit/hooks/lib/handoff.js rather than assigning it as a
    // literal, so read the value the shipped script actually uses instead of regex-matching its text.
    const { CONTRACT } = require(path.join(repo, 'scripts', 'dispatch', 'handoff.js'));
    assert.ok(cmd, 'the command file carries a contract version');
    assert.strictEqual(cmd[1], String(CONTRACT));
  });

  test('the script is packaged in the vsix: .vscodeignore un-ignores it, and the lib it requires, after ignoring scripts/** and kit/**', () => {
    const lines = fs.readFileSync(path.join(repo, '.vscodeignore'), 'utf8').split(/\r?\n/);
    const ignored = lines.indexOf('scripts/**');
    const kept = lines.indexOf('!scripts/dispatch/handoff.js');
    assert.ok(ignored >= 0 && kept > ignored);
    const kitIgnored = lines.indexOf('kit/**');
    const kitKept = lines.indexOf('!kit/hooks/lib/handoff.js');
    assert.ok(kitIgnored >= 0 && kitKept > kitIgnored, 'the shipped script requires kit/hooks/lib/handoff.js, so it must survive kit/**');
  });

  test('from a scratch workspace with no scripts/, the shipped script writes a handoff and reads it back', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-handoff-'));
    try {
      const fakeBd = path.join(root, 'fake-bd.js');
      const store = path.join(root, 'store.json');
      fs.writeFileSync(store, JSON.stringify({ acceptance_criteria: '1. It works.', metadata: {} }));
      fs.writeFileSync(fakeBd, [
        "const fs=require('fs');const s=JSON.parse(fs.readFileSync(process.argv[3]));",
        "const a=process.argv.slice(2);",
        "if(a[0]==='update'){for(let i=2;i<a.length;i+=2){const kv=a[i+1];const j=kv.indexOf('=');s.metadata[kv.slice(0,j)]=kv.slice(j+1);}fs.writeFileSync(process.argv[3],JSON.stringify(s));}",
        "else{process.stdout.write(JSON.stringify([s]));}",
      ].join('\n'));
      // fake bd is invoked as: node fake-bd.js <bd args...>; the store path rides in BW_FAKE_STORE
      fs.writeFileSync(fakeBd, fs.readFileSync(fakeBd, 'utf8').split('process.argv[3]').join('process.env.BW_FAKE_STORE'));
      const decision = {
        ask: 'It works does not pass; ship anyway, or wait for a fix?',
        options: [
          { label: 'Ship anyway', consequence: 'Unblocks the merge now; the failure ships too.' },
          { label: 'Wait for a fix', consequence: 'Delays the merge until the test passes.' },
        ],
        recommendation: { option: 'Wait for a fix', why: 'A failing acceptance test is not done work.' },
      };
      const json = path.join(root, 'h.json');
      fs.writeFileSync(json, JSON.stringify({ outcome: 'blocked', summary: 's', handoff: 'h', tests_touched: [], decision, ac_evidence: [{ criterion: 1, met: false, evidence: 'e', attempt: { command: 'npm test', exit: 1, output_tail: 'x' } }] }));
      assert.ok(!fs.existsSync(path.join(root, 'scripts')));
      const r = spawnSync(process.execPath, [path.join(repo, 'scripts', 'dispatch', 'handoff.js'), 'bw-x', json], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, BW_HANDOFF_BD: fakeBd, BW_FAKE_STORE: store },
      });
      assert.strictEqual(r.status, 0, r.stderr);
      assert.match(r.stdout, /Handoff written to bw-x and read back/);
      assert.strictEqual(JSON.parse(fs.readFileSync(store, 'utf8')).metadata.outcome, 'blocked');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('bw-rqxu: paragraph breaks in summary and handoff survive the round trip to metadata (the writer does not flatten them to spaces)', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-handoff-nl-'));
    try {
      const fakeBd = path.join(root, 'fake-bd.js');
      const store = path.join(root, 'store.json');
      fs.writeFileSync(store, JSON.stringify({ acceptance_criteria: '1. It works.', metadata: {} }));
      fs.writeFileSync(fakeBd, [
        "const fs=require('fs');const s=JSON.parse(fs.readFileSync(process.env.BW_FAKE_STORE));",
        "const a=process.argv.slice(2);",
        "if(a[0]==='update'){for(let i=2;i<a.length;i+=2){const kv=a[i+1];const j=kv.indexOf('=');s.metadata[kv.slice(0,j)]=kv.slice(j+1);}fs.writeFileSync(process.env.BW_FAKE_STORE,JSON.stringify(s));}",
        "else{process.stdout.write(JSON.stringify([s]));}",
      ].join('\n'));
      const summary = 'First paragraph.\n\nSecond paragraph, on its own line.';
      const handoff = 'Tried A.\nThen tried B.\nStuck on C.';
      const decision = {
        ask: 'It works does not pass; ship anyway, or wait for a fix?',
        options: [
          { label: 'Ship anyway', consequence: 'Unblocks the merge now; the failure ships too.' },
          { label: 'Wait for a fix', consequence: 'Delays the merge until the test passes.' },
        ],
        recommendation: { option: 'Wait for a fix', why: 'A failing acceptance test is not done work.' },
      };
      const json = path.join(root, 'h.json');
      fs.writeFileSync(
        json,
        JSON.stringify({ outcome: 'blocked', summary, handoff, tests_touched: [], decision, ac_evidence: [{ criterion: 1, met: false, evidence: 'e', attempt: { command: 'npm test', exit: 1, output_tail: 'x' } }] }),
      );
      const r = spawnSync(process.execPath, [path.join(repo, 'scripts', 'dispatch', 'handoff.js'), 'bw-x', json], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, BW_HANDOFF_BD: fakeBd, BW_FAKE_STORE: store },
      });
      assert.strictEqual(r.status, 0, r.stderr);
      const written = JSON.parse(fs.readFileSync(store, 'utf8')).metadata;
      assert.strictEqual(written.summary, summary, 'the blank line between paragraphs is not flattened to a space');
      assert.strictEqual(written.handoff, handoff);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

suite('a Shared launch runs the plugin command (bw-aqmr)', () => {
  test('a worktree with no .claude/commands/bw-dispatch.md launches the plugin command, which exists in the built plugin, and is not refused as missing-command', async () => {
    const wt = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-aqmr-wt-'));
    try {
      assert.ok(!fs.existsSync(path.join(wt, '.claude')), 'the bead branch holds no command file');
      const started: string[] = [];
      const backend: LauncherBackend = {
        ready: async () => [issue], list: async () => [issue], show: async () => ({ ...issue, metadata: { dispatch_sling: 'x' } }),
        addLabel: async () => undefined, removeLabel: async () => undefined, relabel: async () => undefined, setMetadata: async () => undefined,
        update: async () => undefined, unsetMetadata: async () => undefined, setStatus: async () => undefined,
      };
      const terminals = { open: (_i: string, c: string) => started.push(c) } as unknown as SessionTerminals;
      const workspaces = { ensure: async () => ({ branch: 'bead/bw-a', path: wt }), discard: async () => undefined, push: async () => undefined };
      const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-aqmr-home-'));
      const name = dispatchCommandName(home, wt);
      const manifest = JSON.parse(fs.readFileSync(path.join(repo, 'plugin', '.claude-plugin', 'plugin.json'), 'utf8')) as { name: string };
      assert.strictEqual(name, `${manifest.name}:bw-dispatch`);
      const problems = () => findPluginCommandProblems(path.join(repo, 'plugin'), 'bw-dispatch', nodeCommandFs());
      const launcher = new Launcher(backend, terminals, () => 2, problems, () => undefined, workspaces, () => 'sid', () => 'PERMS', undefined, undefined, undefined, undefined, undefined, undefined, undefined, () => name);
      const result = await launcher.launch('bw-a');
      assert.notStrictEqual((result as { refused?: string }).refused, 'command-shadowed');
      assert.strictEqual(started[0], `claude PERMS --name "bead bw-a" --session-id sid "/${name} bw-a"`);
      assert.ok(fs.existsSync(path.join(repo, 'plugin', 'commands', `${name.split(':')[1]}.md`)), 'the command exists in the built plugin under that name');
    } finally {
      fs.rmSync(wt, { recursive: true, force: true });
    }
  });
});
