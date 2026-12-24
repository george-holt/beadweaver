import * as assert from 'assert';
import { askConfigJson, askPipe, DISPATCH_MODEL, dispatchPermissionFlags, liteSessionFlags, parseFlags, policyDisclosure, MERGE_CONTINUE, verificationSetupFlags } from '../../../dispatch/permissions';
import { inert, mergeFixPrompt } from '../../../dispatch/retry';
import { offersVerificationSetup, verificationMissing, verificationSetupCommand } from '../../../dispatch/verificationSetup';

/** The rule lists the flags carry, for asserting on rules rather than on string layout. */
function rules(flags: string) {
  return parseFlags(flags);
}

suite('verificationSetupFlags (bw-thax.3)', () => {
  const SCRIPT = 'C:/ext/scripts/set-gate-commands.js';
  const r = rules(verificationSetupFlags(SCRIPT));

  test('AC3: the script and read-only commands run unasked, each with a PowerShell twin', () => {
    for (const rule of [`Bash(node ${SCRIPT}:*)`, `PowerShell(node ${SCRIPT}:*)`, 'Read', 'Glob', 'Grep', 'Bash(git status:*)', 'Bash(git log:*)', 'Bash(git ls-files:*)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing from allowed: ${r.allowed.join(' | ')}`);
    }
  });

  test('AC3: git push, git merge and bd close are denied outright (twins too), and nothing writes but the script', () => {
    for (const rule of ['Bash(git push:*)', 'PowerShell(git push:*)', 'Bash(git merge:*)', 'Bash(bd close:*)', 'PowerShell(bd close:*)', 'Edit', 'Write']) {
      assert.ok(r.disallowed.includes(rule), `${rule} missing from disallowed: ${r.disallowed.join(' | ')}`);
    }
    assert.ok(!r.allowed.some((a) => /^(Edit|Write)/.test(a) || a.includes('git push') || a.includes('bd close')), r.allowed.join(' | '));
  });

  test('AC3: a candidate command is not listed, so the session asks the user for it (mode default); a script path with a space is left out', () => {
    assert.strictEqual(r.mode, 'default');
    assert.ok(!r.allowed.some((a) => a.includes('npm') || a.includes('just')));
    assert.ok(!rules(verificationSetupFlags('C:/my ext/set-gate-commands.js')).allowed.some((a) => a.includes('set-gate-commands')));
  });
});

suite('the Set up verification session (bw-thax.3)', () => {
  test('AC1/AC3: the refusal offers the action by name; an empty or blank list is missing, any command clears it', () => {
    assert.ok(offersVerificationSetup(verificationMissing([]) ?? ''));
    assert.ok(offersVerificationSetup(verificationMissing(['', '  ']) ?? ''));
    assert.strictEqual(verificationMissing(['just test']), undefined);
    assert.ok(!offersVerificationSetup('the handoff script could not be found'));
  });

  test('AC3: the session is claude with the setup flags, the extension plugin and the setup command carrying the script; unsafe paths build nothing', () => {
    const cmd = verificationSetupCommand('C:/ext/scripts/set-gate-commands.js', 'C:/ext/plugin');
    assert.strictEqual(cmd, `claude ${verificationSetupFlags('C:/ext/scripts/set-gate-commands.js')} --plugin-dir "C:/ext/plugin" "/beadweaver-kit:setup-verification C:/ext/scripts/set-gate-commands.js"`);
    assert.strictEqual(verificationSetupCommand('C:/my ext/set-gate-commands.js', 'C:/ext/plugin'), undefined);
    assert.strictEqual(verificationSetupCommand('C:/ext/set-gate-commands.js', 'C:/my ext/plugin'), undefined);
  });
});

suite('dispatchPermissionFlags (bw-napf)', () => {
  test('AC1: git push is denied outright', () => {
    const r = rules(dispatchPermissionFlags([]));
    assert.ok(r.disallowed.includes('Bash(git push:*)'), r.disallowed.join(' | '));
  });

  test('bw-cjbv AC1: git merge is allowed without an ask, with its PowerShell twin, and is not in the launch deny list; merge-gate.js refuses the one that moves the target branch', () => {
    for (const flags of [dispatchPermissionFlags([]), liteSessionFlags({ verifyCommands: [], allowedCommands: [] })]) {
      const r = rules(flags);
      for (const rule of ['Bash(git merge:*)', 'PowerShell(git merge:*)']) {
        assert.ok(r.allowed.includes(rule), `${rule} missing from allowed: ${r.allowed.join(' | ')}`);
        assert.ok(!r.disallowed.includes(rule), `${rule} must not be denied`);
      }
    }
  });

  test('bw-kcwr AC1: bd close is never denied outright; the Close gate asks (default) or allows it, each with a PowerShell twin', () => {
    for (const flags of [dispatchPermissionFlags([]), dispatchPermissionFlags([], undefined, [], undefined, 'manual', undefined, undefined, 'ask'), dispatchPermissionFlags([], undefined, [], undefined, 'manual', undefined, undefined, 'allow')]) {
      assert.ok(!rules(flags).disallowed.some((d) => d.includes('bd close')), 'bd close must not be in the deny list');
    }
    const asked = rules(dispatchPermissionFlags([]));
    assert.ok(!asked.allowed.some((a) => a.includes('bd close')), 'ask: bd close is unlisted, so the user answers it');
    const allowed = rules(dispatchPermissionFlags([], undefined, [], undefined, 'manual', undefined, undefined, 'allow'));
    assert.ok(allowed.allowed.includes('Bash(bd close:*)') && allowed.allowed.includes('PowerShell(bd close:*)'), allowed.allowed.join(' | '));
  });

  test('bw-kcwr AC1: liteSessionFlags passes the Close gate answer through, and asks without one', () => {
    const base = { verifyCommands: [], allowedCommands: [] };
    assert.ok(rules(liteSessionFlags({ ...base, agentClose: 'allow' })).allowed.includes('Bash(bd close:*)'));
    assert.ok(!rules(liteSessionFlags(base)).allowed.includes('Bash(bd close:*)'));
  });

  test('bw-tcpd: an interactive terminal session asks for auto mode and keeps the deny list and isolation', () => {
    const flags = dispatchPermissionFlags([], undefined, [], 'C:/store/isolation.json', 'auto');
    const r = rules(flags);
    assert.strictEqual(r.mode, 'auto');
    assert.ok(r.disallowed.includes('Bash(git push:*)') && r.disallowed.includes('PowerShell(git push:*)'));
    assert.match(flags, /--setting-sources "project,local" --settings "C:\/store\/isolation\.json"/);
    assert.strictEqual(rules(dispatchPermissionFlags([])).mode, 'manual');
  });

  test('bw-eptd.7: liteSessionFlags, the one composition of a Lite session\'s flags (the extension and the clean-install probe both call it), is auto mode with isolation, plugin and handoff, and no ask config', () => {
    const flags = liteSessionFlags({ verifyCommands: ['npm test'], handoffScript: 'C:/ext/handoff.js', allowedCommands: ['make'], isolationSettings: 'C:/s/iso.json', pluginDir: 'C:/ext/plugin' });
    assert.strictEqual(flags, dispatchPermissionFlags(['npm test'], 'C:/ext/handoff.js', ['make'], 'C:/s/iso.json', 'auto', 'C:/ext/plugin', DISPATCH_MODEL));
    assert.strictEqual(rules(flags).mode, 'auto');
    assert.ok(flags.includes('--plugin-dir "C:/ext/plugin"') && flags.includes('--settings "C:/s/iso.json"'), flags);
    assert.ok(!/--mcp-config|--permission-prompt-tool/.test(flags), flags);
  });

  test('bw-avma AC1: a Lite session is launched with --model sonnet, not the user\'s default; a bare call passes no model', () => {
    assert.strictEqual(DISPATCH_MODEL, 'sonnet');
    const flags = liteSessionFlags({ verifyCommands: [], allowedCommands: [], isolationSettings: 'C:/s/iso.json' });
    assert.match(flags, /(^| )--model sonnet( |$)/, flags);
    assert.ok(!dispatchPermissionFlags([]).includes('--model'));
  });

  test('bw-qjxw.1 AC1: manual mode by default, never dontAsk', () => {
    assert.strictEqual(rules(dispatchPermissionFlags([])).mode, 'manual');
    assert.ok(!dispatchPermissionFlags([]).includes('dontAsk'));
  });

  test('bw-eptd.7: there is no prompt tool or MCP ask config in any mode: every session asks in its own terminal', () => {
    for (const flags of [dispatchPermissionFlags([]), dispatchPermissionFlags(['npm test'], 'C:/ext/handoff.js', ['make'], 'C:/s/iso.json', 'auto', 'C:/ext/plugin')]) {
      assert.ok(!flags.includes('--mcp-config') && !flags.includes('--strict-mcp-config') && !flags.includes('--permission-prompt-tool'), flags);
    }
  });

  test('bw-qjxw.1: every allowed Bash rule has a PowerShell twin (a session that picked PowerShell for bd show was asked)', () => {
    const r = rules(dispatchPermissionFlags(['npm test'], 'C:/ext/scripts/dispatch/handoff.js'));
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
    const r = rules(dispatchPermissionFlags([]));
    assert.ok(r.disallowed.every((d) => /^(Bash|PowerShell)\(/.test(d)), r.disallowed.join(' | '));
    assert.ok(r.allowed.every((a) => !a.startsWith('--')), r.allowed.join(' | '));
  });

  test('bw-qjxw.1 AC1: every deny rule has a PowerShell twin (a Bash deny alone let a PowerShell git push through to an ask)', () => {
    const r = rules(dispatchPermissionFlags([]));
    for (const cmd of ['git push:*']) {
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
    assert.ok(!r.allowed.some((a) => /git (push|reset|checkout|rebase)/.test(a)));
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
    const flags = dispatchPermissionFlags([], undefined, ['node scripts/survival/snapshot.js', 'python -m pytest', 'node x.js; git push']);
    const r = rules(flags);
    for (const rule of ['Bash(node scripts/survival/snapshot.js)', 'Bash(node scripts/survival/snapshot.js *)', 'Bash(python -m pytest)', 'Bash(python -m pytest *)']) {
      assert.ok(r.allowed.includes(rule), `${rule} missing from allowed: ${r.allowed.join(' | ')}`);
    }
    assert.ok(!flags.includes('node x.js'), 'a non-inert allowed command must be left out');
  });

  test('bw-urfw AC3 (bw-dfys.4, bw-cjbv): the deny list is git push plus the plain shell-edit forms (each with its PowerShell twin), whatever is allowed', () => {
    for (const flags of [dispatchPermissionFlags([]), dispatchPermissionFlags(['npm test'], undefined, ['git push', 'git merge', 'bd close'])]) {
      assert.deepStrictEqual(
        rules(flags).disallowed,
        ['git push', 'sed -i', 'perl -i', 'node -', 'python -'].flatMap((c) => [`Bash(${c}:*)`, `PowerShell(${c}:*)`]),
      );
    }
  });

  test('bw-dhns.8: under an OS boundary the shell-edit forms are not denied, and git push still is', () => {
    const launch = (boundary?: string) => rules(liteSessionFlags({ verifyCommands: [], allowedCommands: [], boundary })).disallowed;
    for (const boundary of ['windows', 'linux']) {
      assert.deepStrictEqual(launch(boundary), ['Bash(git push:*)', 'PowerShell(git push:*)'], boundary);
    }
    for (const boundary of [undefined, 'detection-only', 'linux-unsealed']) {
      assert.ok(launch(boundary).includes('Bash(sed -i:*)'), String(boundary));
    }
  });

  test('bw-dfys.4 AC1: sed -i, perl -i and stdin interpreter scripts are denied; node -e, node -p and python -c are not', () => {
    const r = rules(dispatchPermissionFlags([]));
    for (const rule of ['Bash(sed -i:*)', 'Bash(perl -i:*)', 'Bash(node -:*)', 'Bash(python -:*)']) {
      assert.ok(r.disallowed.includes(rule), `${rule} missing from disallowed: ${r.disallowed.join(' | ')}`);
    }
    for (const rule of r.disallowed) {
      assert.ok(!/^(Bash|PowerShell)\((node -e|node -p|python -c)/.test(rule), `${rule} must not be denied: sessions parse JSON with node -e`);
    }
  });

  test('bw-dfys.4 AC2: node --test stays allowed and no deny entry is a prefix of it (the node - rule matches only "node -" then a space)', () => {
    const r = rules(dispatchPermissionFlags([]));
    assert.ok(r.allowed.includes('Bash(node --test)') && r.allowed.includes('Bash(node --test *)'));
    // `Bash(<p>:*)` matches a command equal to <p> or starting with "<p> " (word boundary), so "node --test" is outside "node -".
    for (const d of r.disallowed) {
      const p = /^Bash\((.+):\*\)$/.exec(d)?.[1];
      if (p === undefined) { continue; }
      for (const cmd of ['node --test', 'node --test x.js']) {
        assert.ok(!(cmd === p || cmd.startsWith(`${p} `)), `${d} would deny ${cmd}`);
      }
    }
  });

  test('bw-jhhv.1: a pluginDir names the extension-shipped plugin-dir, quoted', () => {
    const flags = dispatchPermissionFlags([], undefined, [], undefined, 'manual', 'C:/ext/plugin');
    assert.ok(flags.includes('--plugin-dir "C:/ext/plugin"'), flags);
  });

  test('bw-jhhv.1: no --plugin-dir when none is given (a dev checkout that has not built one)', () => {
    assert.ok(!dispatchPermissionFlags([]).includes('--plugin-dir'));
  });

  test('bw-jhhv.1: an unusable plugin-dir path (spaces) is left out rather than quoted into the command line', () => {
    const flags = dispatchPermissionFlags([], undefined, [], undefined, 'manual', 'C:/Program Files/ext/plugin');
    assert.ok(!flags.includes('--plugin-dir'));
  });

  test('bw-jhhv.1: --plugin-dir sits with isolation, after --disallowedTools and before the prompt (the launcher gotcha)', () => {
    const flags = dispatchPermissionFlags([], undefined, [], 'C:/s/iso.json', 'manual', 'C:/ext/plugin');
    // All three present, in that order (an indexOf comparison passed with a flag missing: -1 < n).
    assert.match(flags, /--disallowedTools [\s\S]* --setting-sources [\s\S]* --plugin-dir /);
    assert.ok(flags.trimEnd().endsWith('--plugin-dir "C:/ext/plugin"'), 'plugin-dir is the non-variadic tail');
  });
});

suite('dispatchPermissionFlags: bw validate (bw-tfwx.14)', () => {
  test('AC2: bw validate (the request and --list), with its PowerShell twin, runs without a permission question in every composition', () => {
    for (const flags of [dispatchPermissionFlags([]), liteSessionFlags({ verifyCommands: [], allowedCommands: [] })]) {
      const r = rules(flags);
      assert.ok(r.allowed.includes('Bash(bw validate:*)'), r.allowed.join(' | '));
      assert.ok(r.allowed.includes('PowerShell(bw validate:*)'), r.allowed.join(' | '));
      assert.ok(!r.disallowed.some((d) => d.includes('bw validate')), 'never denied');
    }
  });

  test('AC2: only the validate verb is allowed, not every bw verb', () => {
    const r = rules(dispatchPermissionFlags([]));
    assert.ok(!r.allowed.some((a) => /\(bw(:|\))/.test(a) || /\(bw \*/.test(a)), r.allowed.join(' | '));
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

  test('a temp directory so deep the socket path would pass the macOS limit falls back to a short path in /tmp (bw-bygh)', () => {
    const deep = '/private/var/folders/zz/abcdefghijklmnopqrstuvwxyz012345/T/sealed-run-folder-with-a-long-name';
    const pipe = askPipe(SESSION, 'darwin', deep);
    assert.ok(pipe.length < 104, `${pipe.length} characters`);
    assert.ok(pipe.startsWith('/tmp/'), pipe);
    assert.strictEqual(askPipe(SESSION, 'darwin', deep), pipe, 'the same session gets the same pipe');
    assert.notStrictEqual(askPipe('1f8fad5b-d9cb-469f-a165-70867728950e', 'darwin', deep), pipe);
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
    for (const denied of ['git push', 'git merge']) {
      assert.ok(text.includes(denied), `${denied} missing from the disclosure`);
    }
  });

  test('bw-kmdx: says closing a bead waits for the user rather than being refused', () => {
    assert.doesNotMatch(policyDisclosure(), /never[^.\n]*bd close/);
    assert.match(policyDisclosure(), /suggest closing a bead at any time/);
    assert.match(policyDisclosure(), /close itself needs the user's approval/);
    assert.match(policyDisclosure(), /closing a bead[^.]*asks the user/i);
  });

  test('says everything else asks, so a declined disclosure is not mistaken for "nothing is restricted"', () => {
    assert.match(policyDisclosure(), /asks the user/);
  });
});

suite('a merge-queue conflict sent back to the session (bw-eptd.8)', () => {
  test('git -c core.editor=true merge --continue is allowed, with its PowerShell twin, and the prompt names that exact command; no rebase form is allowed', () => {
    const r = rules(dispatchPermissionFlags([]));
    assert.ok(r.allowed.includes(`Bash(${MERGE_CONTINUE})`) && r.allowed.includes(`PowerShell(${MERGE_CONTINUE})`));
    assert.deepStrictEqual(r.allowed.filter((a) => a.includes('rebase')), []);
    assert.ok(inert(mergeFixPrompt({ kind: 'conflict', files: ['a.ts'] })).includes(MERGE_CONTINUE), 'the prompt survives inert() with the command intact');
  });
});
