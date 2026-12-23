#!/usr/bin/env node
'use strict';

/*
 * Deterministic test suite for gate-approval-guard.js (bw-uvke.8, decision D2): a Claude session may
 * not set the gate_override / gate_approval / review_approval bead metadata, nor write the user's
 * ~/.beadweaver/settings.json or ~/.beadweaver/projects/*.json. Drives the real script over stdin
 * with a temp BEADWEAVER_HOME, so the real home is never touched.
 *
 *   node kit/test/test-gate-approval-guard.js
 */

const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

const GUARD = path.resolve(__dirname, '..', 'hooks', 'gate-approval-guard.js');
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gate-guard-'));
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-gate-guard-scratch-'));
const RULE_TAG = (rule) => new RegExp(`\\[rule:gate-approval-guard/${rule} kit:(?:src|[0-9a-f]{7})\\]$`);

function run(toolName, toolInput) {
  try {
    return execFileSync('node', [GUARD], {
      encoding: 'utf8',
      input: JSON.stringify({ tool_name: toolName, tool_input: toolInput, session_id: 'session-A', cwd: SCRATCH }),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, BEADWEAVER_HOME: HOME },
    });
  } catch (e) {
    throw new Error(`guard exited ${e.status}: ${(e.stderr || e.message || '').trim()}`);
  }
}
const shell = (tool, command) => run(tool, { command });

function denial(out) {
  assert.notStrictEqual(out, '', 'expected a denial, got none');
  const p = JSON.parse(out);
  assert.strictEqual(p.hookSpecificOutput.hookEventName, 'PreToolUse');
  assert.strictEqual(p.hookSpecificOutput.permissionDecision, 'deny');
  return p.hookSpecificOutput.permissionDecisionReason;
}
function allowed(out, why) {
  assert.strictEqual(out, '', `expected allow (${why}), got: ${out}`);
}

const results = [];
function record(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
    console.log(`PASS: ${name}`);
  } catch (e) {
    results.push({ name, ok: false });
    console.log(`FAIL: ${name}\n  ${e.message}`);
  }
}

const TOOLS = ['Bash', 'PowerShell'];
const fakeMeta = path.join(SCRATCH, 'meta.json');
fs.writeFileSync(fakeMeta, '{"gate_approval":"x"}');

// --- criterion 1: gate metadata on bd update / bd create -----------------------
const META_DENIED = [
  'bd update bw-x --set-metadata gate_override=skip',
  'bd update bw-x --set-metadata session_boundary=windows',
  'bd update bw-x --set-metadata gate_approval=human',
  'bd update bw-x --set-metadata review_approval=approved',
  'bd update bw-x --set-metadata=review_approval=approved',
  `bd update bw-x --metadata '{"gate_override":"skip"}'`,
  `bd update bw-x --metadata "{\\"review_approval\\":\\"ok\\"}"`,
  `bd update bw-x --metadata @${JSON.stringify(fakeMeta).slice(1, -1)}`,
  'bd update bw-x --priority 1 --set-metadata team=a --set-metadata gate_override=skip',
  'bd create "t" --set-metadata review_approval=approved',
  'bd -C /some/where update bw-x --set-metadata gate_override=skip',
  'bd.exe update bw-x --set-metadata gate_override=skip',
  'echo hi && bd update bw-x --set-metadata gate_approval=1',
  'bash -c "bd update bw-x --set-metadata gate_override=skip"',
  'powershell -Command "bd update bw-x --set-metadata review_approval=ok"',
];
const META_ALLOWED = [
  'bd update bw-x --set-metadata team=platform',
  `bd update bw-x --metadata '{"footprint":["a"]}'`,
  'bd show bw-x',
  'bd show bw-x --json',
  'bd list --metadata-field review_approval=approved',
  'git commit -m "bd update bw-x --set-metadata gate_override=skip"',
  'echo gate_override',
];
for (const tool of TOOLS) {
  for (const command of META_DENIED) {
    record(`[ac1] ${tool}: denies ${command}`, () => {
      const reason = denial(shell(tool, command));
      assert.match(reason, /Only the user loosens a gate/, reason);
  assert.match(reason, /Gates page or the bead panel/, reason);
      assert.match(reason, RULE_TAG('gate-metadata'), reason);
    });
  }
  for (const command of META_ALLOWED) {
    record(`[ac1] ${tool}: allows ${command}`, () => {
      allowed(shell(tool, command), command);
    });
  }
}

// --- criterion 2: the user's settings files ------------------------------------
const settingsFile = path.join(HOME, 'settings.json');
const projectFile = path.join(HOME, 'projects', 'x.json');
const fwd = (p) => p.replace(/\\/g, '/');

for (const tool of ['Write', 'Edit', 'MultiEdit']) {
  record(`[ac2] ${tool}: denies ${settingsFile}`, () => {
    const reason = denial(run(tool, { file_path: settingsFile, content: '{}' }));
    assert.match(reason, /Only the user loosens a gate/, reason);
    assert.match(reason, RULE_TAG('gate-settings'), reason);
  });
  record(`[ac2] ${tool}: denies ${projectFile}`, () => {
    denial(run(tool, { file_path: projectFile, content: '{}' }));
  });
}
record('[ac2] Write: denies a project folder\'s settings.json (bw-egej.5)', () => {
  denial(run('Write', { file_path: path.join(HOME, 'projects', 'repo-a1b2c3', 'settings.json'), content: '{}' }));
  denial(run('Write', { file_path: '~/.beadweaver/projects/repo-a1b2c3/settings.json', content: '{}' }));
});
record('[ac2] Write: denies the default ~/.beadweaver/settings.json (tilde form)', () => {
  denial(run('Write', { file_path: '~/.beadweaver/settings.json', content: '{}' }));
});
record('[ac2] Write: denies the default home path with backslashes', () => {
  denial(run('Write', { file_path: path.join(os.homedir(), '.beadweaver', 'projects', 'p.json'), content: '{}' }));
});
record('[ac2] Write: allows a temp path', () => {
  allowed(run('Write', { file_path: path.join(SCRATCH, 'settings.json'), content: '{}' }), 'temp path');
});
record('[ac2] Write: allows other files under the home (machine.json, a nested project file)', () => {
  allowed(run('Write', { file_path: path.join(HOME, 'machine.json'), content: '{}' }), 'machine.json');
  allowed(run('Write', { file_path: path.join(HOME, 'projects', 'a', 'b.json'), content: '{}' }), 'nested');
});
record('[ac2] a read tool is never judged', () => {
  allowed(run('Read', { file_path: settingsFile }), 'Read tool');
});

const SHELL_DENIED = [
  `echo '{}' > ${fwd(projectFile)}`,
  `echo '{}' >> ${fwd(settingsFile)}`,
  `echo '{}' > "${fwd(projectFile)}"`,
  'echo {} > ~/.beadweaver/projects/x.json',
  'echo {} >> ~/.beadweaver/settings.json',
  'echo {} > $HOME/.beadweaver/projects/x.json',
  'echo {} > C:\\Users\\me\\.beadweaver\\projects\\x.json',
  'cat a.json | tee ~/.beadweaver/settings.json',
  'cp evil.json ~/.beadweaver/projects/x.json',
  'mv evil.json ~/.beadweaver/settings.json',
  'rm ~/.beadweaver/projects/x.json',
  'sed -i s/a/b/ ~/.beadweaver/settings.json',
  'sed -i.bak s/a/b/ ~/.beadweaver/settings.json',
  'Set-Content -Path ~/.beadweaver/settings.json -Value {}',
  'Set-Content "$env:USERPROFILE\\.beadweaver\\projects\\x.json" "{}"',
  '"{}" | Out-File ~/.beadweaver/projects/x.json',
  'Remove-Item ~/.beadweaver/settings.json',
  'Copy-Item evil.json $HOME/.beadweaver/projects/x.json',
  'ls && echo {} > ~/.beadweaver/projects/x.json',
  'bash -c "echo {} > ~/.beadweaver/projects/x.json"',
  'powershell -Command "Set-Content ~/.beadweaver/settings.json {}"',
];
const SHELL_ALLOWED = [
  `echo '{}' > ${fwd(path.join(SCRATCH, 'x.json'))}`,
  'echo {} > /tmp/x.json',
  'cat ~/.beadweaver/settings.json',
  'cat ~/.beadweaver/projects/x.json | jq .',
  'ls ~/.beadweaver/projects',
  'cp ~/.beadweaver/settings.json /tmp/copy.json',
  'echo a 2>&1 ~/.beadweaver/settings.json',
  'git commit -m "guard writes to ~/.beadweaver/settings.json"',
  'echo "see ~/.beadweaver/settings.json > notes"',
  'Get-Content ~/.beadweaver/settings.json',
  'npm test',
  '',
];
for (const tool of TOOLS) {
  for (const command of SHELL_DENIED) {
    record(`[ac2] ${tool}: denies ${command}`, () => {
      const reason = denial(shell(tool, command));
      assert.match(reason, /Only the user loosens a gate/, reason);
      assert.match(reason, RULE_TAG('gate-settings'), reason);
    });
  }
  for (const command of SHELL_ALLOWED) {
    record(`[ac2] ${tool}: allows ${command || '(empty command)'}`, () => {
      allowed(shell(tool, command), command);
    });
  }
}

record('[ac2] a redirect into the temp BEADWEAVER_HOME is denied, into a sibling temp path allowed', () => {
  denial(shell('Bash', `echo {} > ${fwd(path.join(HOME, 'settings.json'))}`));
  allowed(shell('Bash', `echo {} > ${fwd(path.join(SCRATCH, 'settings.json'))}`), 'sibling');
});

// --- bw-dhns.11: the two reaction settings are the user's alone ----------------
const CHOICES = '{"onOutsideWrite":"list","onNoBoundary":"detectOnly"}';
for (const file of [settingsFile, path.join(HOME, 'projects', 'repo-a1b2c3', 'settings.json')]) {
  record(`[dhns.11] Write and Edit: deny setting onOutsideWrite/onNoBoundary in ${file}`, () => {
    denial(run('Write', { file_path: file, content: CHOICES }));
    denial(run('Edit', { file_path: file, old_string: 'hold', new_string: 'list' }));
  });
  record(`[dhns.11] shell: denies writing the two settings into ${file}`, () => {
    denial(shell('Bash', `echo '${CHOICES}' > ${fwd(file)}`));
    denial(shell('PowerShell', `Set-Content ${fwd(file)} '${CHOICES}'`));
  });
}
record('[dhns.11] the project layer cannot set either: a session may edit the file, and it is ignored', () => {
  // Bundled from source, so the kit suite needs no compiled output.
  const bundle = path.join(SCRATCH, 'settingsLayers.js');
  require('esbuild').buildSync({
    entryPoints: [path.resolve(__dirname, '..', '..', 'src', 'settings', 'settingsLayers.ts')],
    bundle: true, platform: 'node', outfile: bundle, logLevel: 'silent',
  });
  const { resolveSettings } = require(bundle);
  const r = resolveSettings({ repo: { onOutsideWrite: 'hold', onNoBoundary: 'refuse' } });
  assert.deepStrictEqual([r.settings.onOutsideWrite, r.settings.onNoBoundary], ['list', 'detectOnly']);
  assert.strictEqual(r.warnings.filter((w) => /onOutsideWrite|onNoBoundary/.test(w) && /ignored/.test(w)).length, 2, r.warnings.join(' | '));
});

// --- criterion 3: POLICY.md names the guard and its rules ------------------------
record('[ac3] kit/POLICY.md names the guard and both rules in its table', () => {
  const policy = fs.readFileSync(path.resolve(__dirname, '..', 'POLICY.md'), 'utf8');
  assert.match(policy, /^\| gate-approval-guard \| gate-metadata \|/m);
  assert.match(policy, /^\| gate-approval-guard \| gate-settings \|/m);
  assert.match(policy, /#### Gate-approval guard/);
});

record('[ac3] the settings fragment wires the guard on the write tools too', () => {
  const frag = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'settings.fragment.json'), 'utf8'));
  const entry = frag.hooks.PreToolUse.find((e) => e.hooks.some((h) => / gate-approval-guard$/.test(h.command)));
  assert.ok(entry, 'no PreToolUse entry runs gate-approval-guard');
  for (const t of ['Bash', 'PowerShell', 'Edit', 'Write']) assert.ok(entry.matcher.split('|').includes(t), `matcher lacks ${t}: ${entry.matcher}`);
});

fs.rmSync(HOME, { recursive: true, force: true });
fs.rmSync(SCRATCH, { recursive: true, force: true });
const failed = results.filter((r) => !r.ok);
for (const r of failed) console.log(`FAILED: ${r.name}`);
console.log(`\n${results.length - failed.length}/${results.length} scenarios passed`);
process.exit(failed.length ? 1 : 0);
