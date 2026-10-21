import * as assert from 'assert';
import { askConfigJson, askPipe, conflictResolutionPermissionFlags, dispatchPermissionFlags, parseFlags, policyDisclosure } from '../../../dispatch/permissions';

/** The rule lists the flags carry, for asserting on rules rather than on string layout. */
function rules(flags: string) {
  return parseFlags(flags);
}

const CONFIG = 'C:/Users/u/AppData/Roaming/Code/User/globalStorage/beadweaver/ask/0f8fad5b-d9cb-469f-a165-70867728950e.json';

suite('dispatchPermissionFlags (bw-napf)', () => {
  test('AC1: git push, git merge and bd close are denied outright', () => {
    const r = rules(dispatchPermissionFlags([]));
    for (const rule of ['Bash(git push:*)', 'Bash(git merge:*)', 'Bash(bd close:*)']) {
      assert.ok(r.disallowed.includes(rule), `${rule} missing from disallowed: ${r.disallowed.join(' | ')}`);
    }
  });

  test('bw-tcpd: an interactive terminal session asks for auto mode and keeps the deny list and isolation', () => {
    const flags = dispatchPermissionFlags([], undefined, undefined, [], 'C:/store/isolation.json', 'auto');
    const r = rules(flags);
    assert.strictEqual(r.mode, 'auto');
    assert.ok(r.disallowed.includes('Bash(git push:*)') && r.disallowed.includes('PowerShell(git push:*)'));
    assert.match(flags, /--setting-sources "project,local" --settings "C:\/store\/isolation\.json"/);
    assert.strictEqual(rules(dispatchPermissionFlags([])).mode, 'manual');
  });

  test('bw-qjxw.1 AC1: manual mode, never dontAsk (under dontAsk the prompt tool is never called)', () => {
    assert.strictEqual(rules(dispatchPermissionFlags([])).mode, 'manual');
    assert.strictEqual(rules(dispatchPermissionFlags([], undefined, CONFIG)).mode, 'manual');
    assert.ok(!dispatchPermissionFlags([], undefined, CONFIG).includes('dontAsk'));
  });

  test('bw-qjxw.1 AC1: with an ask config, unlisted actions go to the bw MCP server through its approve tool', () => {
    const flags = dispatchPermissionFlags([], undefined, CONFIG);
    assert.ok(flags.includes(`--mcp-config "${CONFIG}"`), flags);
    assert.ok(/(^| )--strict-mcp-config( |$)/.test(flags), flags);
    assert.ok(flags.includes('--permission-prompt-tool mcp__bw__approve'), flags);
  });

  test('bw-qjxw.1: without an ask config there is no prompt tool (an interactive relaunch asks in its terminal)', () => {
    const flags = dispatchPermissionFlags([]);
    assert.ok(!flags.includes('--mcp-config') && !flags.includes('--permission-prompt-tool'), flags);
  });

  test('bw-qjxw.1: an ask config path that is not shell-inert is refused rather than quoted into the command line', () => {
    assert.throws(() => dispatchPermissionFlags([], undefined, 'C:/x/"; rm -rf ~/a.json'), /not usable/);
  });

  test('bw-qjxw.1: every allowed Bash rule has a PowerShell twin (a session that picked PowerShell for bd show was asked)', () => {
    const r = rules(dispatchPermissionFlags(['npm test'], 'C:/ext/scripts/dispatch/handoff.js', CONFIG));
    const bash = r.allowed.filter((a) => a.startsWith('Bash('));
    assert.ok(bash.length > 0);
    for (const rule of bash) {
      const twin = rule.replace(/^Bash\(/, 'PowerShell(');
      assert.ok(r.allowed.includes(twin), `${twin} missing`);
    }
    for (const rule of ['PowerShell(bd show:*)', 'PowerShell(git commit:*)', 'PowerShell(npm test *)', 'PowerShell(node C:/ext/scripts/dispatch/handoff.js:*)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing`);
    }
    assert.ok(!r.allowed.some((a) => /^PowerShell\((Read|Edit|Write)/.test(a)), 'only shell rules are twinned');
  });

  test('bw-qjxw.1: the rule lists hold rules only, not the flags that follow them', () => {
    const r = rules(dispatchPermissionFlags([], undefined, CONFIG));
    assert.ok(r.disallowed.every((d) => /^(Bash|PowerShell)\(/.test(d)), r.disallowed.join(' | '));
    assert.ok(r.allowed.every((a) => !a.startsWith('--')), r.allowed.join(' | '));
  });

  test('bw-qjxw.1 AC1: every deny rule has a PowerShell twin (a Bash deny alone let a PowerShell git push through to an ask)', () => {
    const r = rules(dispatchPermissionFlags([], undefined, CONFIG));
    for (const cmd of ['git push:*', 'git merge:*', 'bd close:*']) {
      assert.ok(r.disallowed.includes(`Bash(${cmd})`), `Bash(${cmd}) missing`);
      assert.ok(r.disallowed.includes(`PowerShell(${cmd})`), `PowerShell(${cmd}) missing: ${r.disallowed.join(' | ')}`);
    }
  });

  test('edits are allowed only inside the launch directory (the bead worktree)', () => {
    const r = rules(dispatchPermissionFlags([]));
    assert.ok(r.allowed.includes('Edit(./**)'));
    assert.ok(!r.allowed.some((a) => a.startsWith('Write(')), 'claude ignores Write(...) allow rules and warns at startup; Edit(./**) covers writes (bw-dbvk)');
    assert.ok(!r.allowed.some((a) => /^(Edit|Write)\((?!\.\/)/.test(a)), 'no edit rule may name a path outside ./');
  });

  test('read-only git and the bead handoff are allowed; no git write besides add and commit', () => {
    const r = rules(dispatchPermissionFlags([]));
    for (const rule of ['Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git add:*)', 'Bash(git commit:*)', 'Bash(bd show:*)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing from allowed`);
    }
    assert.ok(!r.allowed.some((a) => /git (push|merge|reset|checkout|rebase)/.test(a)));
    assert.ok(!r.allowed.some((a) => /bd (close|create|update)/.test(a)), 'no blanket bd write');
  });

  test('the configured build/test commands are allowed, exact and with arguments', () => {
    const r = rules(dispatchPermissionFlags(['npm run compile', 'npm test']));
    for (const rule of ['Bash(npm run compile)', 'Bash(npm run compile *)', 'Bash(npm test)', 'Bash(npm test *)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing`);
    }
  });

  test('a build command that is not shell-inert is left out rather than quoted into the command line', () => {
    const flags = dispatchPermissionFlags(['npm test', 'echo "hi" && rm -rf $HOME']);
    assert.ok(!flags.includes('rm -rf'));
    assert.ok(rules(flags).allowed.includes('Bash(npm test)'));
  });

  test('a configured command cannot widen past the denies (it is only an allow; deny wins)', () => {
    const r = rules(dispatchPermissionFlags(['git push']));
    assert.ok(r.disallowed.includes('Bash(git push:*)'));
  });

  test('bw-urfw AC1: node --test is allowed by default, exact and with arguments, so a session can show red then green', () => {
    const r = rules(dispatchPermissionFlags([]));
    for (const rule of ['Bash(node --test)', 'Bash(node --test *)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing from allowed: ${r.allowed.join(' | ')}`);
    }
  });

  test('bw-urfw (human answer): npm is allowed by default, so a fresh worktree can npm install and npm test', () => {
    const r = rules(dispatchPermissionFlags([]));
    for (const rule of ['Bash(npm)', 'Bash(npm *)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing from allowed: ${r.allowed.join(' | ')}`);
    }
  });

  test('bw-urfw AC1: beadweaver.lite.allowedCommands entries are allowed when shell-inert and omitted otherwise', () => {
    const flags = dispatchPermissionFlags([], undefined, undefined, ['node scripts/survival/snapshot.js', 'python -m pytest', 'node x.js; git push']);
    const r = rules(flags);
    for (const rule of ['Bash(node scripts/survival/snapshot.js)', 'Bash(node scripts/survival/snapshot.js *)', 'Bash(python -m pytest)', 'Bash(python -m pytest *)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing from allowed: ${r.allowed.join(' | ')}`);
    }
    assert.ok(!flags.includes('node x.js'), 'a non-inert allowed command must be left out');
  });

  test('bw-urfw AC3: the deny list is exactly git push, git merge and bd close (each with its PowerShell twin), whatever is allowed', () => {
    for (const flags of [dispatchPermissionFlags([]), dispatchPermissionFlags(['npm test'], undefined, undefined, ['git push', 'git merge', 'bd close'])]) {
      assert.deepStrictEqual(rules(flags).disallowed, ['git push', 'git merge', 'bd close'].flatMap((c) => [`Bash(${c}:*)`, `PowerShell(${c}:*)`]));
    }
  });

  test('bw-jhhv.1: a pluginDir names the extension-shipped plugin-dir, quoted', () => {
    const flags = dispatchPermissionFlags([], undefined, undefined, [], undefined, 'manual', 'C:/ext/plugin');
    assert.ok(flags.includes('--plugin-dir "C:/ext/plugin"'), flags);
  });

  test('bw-jhhv.1: no --plugin-dir when none is given (a dev checkout that has not built one)', () => {
    assert.ok(!dispatchPermissionFlags([]).includes('--plugin-dir'));
  });

  test('bw-jhhv.1: an unusable plugin-dir path (spaces) is left out rather than quoted into the command line', () => {
    const flags = dispatchPermissionFlags([], undefined, undefined, [], undefined, 'manual', 'C:/Program Files/ext/plugin');
    assert.ok(!flags.includes('--plugin-dir'));
  });

  test('bw-jhhv.1: --plugin-dir sits with isolation, after --disallowedTools and before the prompt (the launcher gotcha)', () => {
    const flags = dispatchPermissionFlags([], undefined, undefined, [], 'C:/s/iso.json', 'manual', 'C:/ext/plugin');
    assert.ok(flags.indexOf('--disallowedTools') < flags.indexOf('--setting-sources'));
    assert.ok(flags.indexOf('--setting-sources') < flags.indexOf('--plugin-dir'));
    assert.ok(flags.trimEnd().endsWith('--plugin-dir "C:/ext/plugin"'), 'plugin-dir is the non-variadic tail');
  });
});

suite('ask config (bw-qjxw.1)', () => {
  const SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e';

  test(String.raw`the pipe is per dispatch session: \\.\pipe\beadweaver-<session> on Windows`, () => {
    assert.strictEqual(askPipe(SESSION, 'win32', 'C:/tmp'), String.raw`\\.\pipe\beadweaver-` + SESSION);
  });

  test('elsewhere the pipe is a socket file in the temp directory', () => {
    assert.strictEqual(askPipe(SESSION, 'linux', '/tmp'), `/tmp/beadweaver-${SESSION}.sock`);
  });

  test('a session id that is not a UUID gets no pipe (it would name a path)', () => {
    assert.throws(() => askPipe('../x', 'win32', 'C:/tmp'), /session/);
  });

  test('the MCP config runs the shipped server under the name bw, with the pipe and deadline in its environment', () => {
    const PIPE = String.raw`\\.\pipe\beadweaver-x`;
    const config = JSON.parse(askConfigJson('C:/ext/scripts/dispatch/permission-server.js', PIPE, 120000));
    assert.deepStrictEqual(config, {
      mcpServers: {
        bw: {
          type: 'stdio',
          command: 'node',
          args: ['C:/ext/scripts/dispatch/permission-server.js'],
          env: { BW_ASK_PIPE: PIPE, BW_ASK_DEADLINE_MS: '120000' },
        },
      },
    });
  });
});

suite('policyDisclosure (bw-cgns)', () => {
  test('names every always-denied command, so the disclosure can\'t drift from the actual deny list', () => {
    const text = policyDisclosure();
    for (const denied of ['git push', 'git merge', 'bd close']) {
      assert.ok(text.includes(denied), `${denied} missing from the disclosure`);
    }
  });

  test('says everything else asks, so a declined disclosure is not mistaken for "nothing is restricted"', () => {
    assert.match(policyDisclosure(), /asks you/);
  });
});

suite('conflictResolutionPermissionFlags (bw-hvjk)', () => {
  test('manual mode, no mcp-config: unlisted actions are refused outright, never asked', () => {
    const flags = conflictResolutionPermissionFlags();
    const r = rules(flags);
    assert.strictEqual(r.mode, 'manual');
    assert.ok(!flags.includes('--mcp-config') && !flags.includes('--permission-prompt-tool'), flags);
  });

  test('git push, git merge, git commit, git rebase --abort and bd close are denied, with PowerShell twins', () => {
    const r = rules(conflictResolutionPermissionFlags());
    for (const rule of ['Bash(git push:*)', 'Bash(git merge:*)', 'Bash(git commit:*)', 'Bash(git rebase --abort:*)', 'Bash(bd close:*)']) {
      assert.ok(r.disallowed.includes(rule), `${rule} missing from disallowed: ${r.disallowed.join(' | ')}`);
      assert.ok(r.disallowed.includes(rule.replace(/^Bash\(/, 'PowerShell(')), `${rule} missing its PowerShell twin`);
    }
  });

  test('git add and git rebase --continue are allowed (what resolving a conflict and finishing the rebase need)', () => {
    const r = rules(conflictResolutionPermissionFlags());
    for (const rule of ['Read', 'Glob', 'Grep', 'Edit', 'Bash(git add:*)', 'Bash(git rebase --continue)', 'Bash(git status:*)', 'Bash(git diff:*)', 'Bash(git log:*)', 'Bash(git show:*)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing from allowed: ${r.allowed.join(' | ')}`);
    }
  });

  test('bw-jbnb.5 resolver root cause: Write is allowed as well as Edit (the session rewrote the conflicted file with Write and was refused)', () => {
    assert.ok(rules(conflictResolutionPermissionFlags()).allowed.includes('Write'));
  });
});
