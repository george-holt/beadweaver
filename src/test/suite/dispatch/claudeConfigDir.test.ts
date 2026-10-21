import * as assert from 'assert';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { claudeConfigDir, claudeSessionsDir } from '../../../dispatch/claudeConfigDir';
import { nodeSessionFiles } from '../../../dispatch/claudeSessionFiles';
import { ClaudeSessionReader } from '../../../dispatch/claudeSessions';
import { findCommandProblems, nodeCommandFs } from '../../../dispatch/commandShadow';

const HOME = path.join('/home', 'u');

suite('claudeConfigDir (docs/design/clean-install.md, bw-ddda)', () => {
  test('CLAUDE_CONFIG_DIR unset (or empty) is ~/.claude', () => {
    assert.strictEqual(claudeConfigDir({}, HOME), path.join(HOME, '.claude'));
    assert.strictEqual(claudeConfigDir({ CLAUDE_CONFIG_DIR: '' }, HOME), path.join(HOME, '.claude'));
  });

  test('CLAUDE_CONFIG_DIR set is used as is', () => {
    const elsewhere = path.join('/cfg', 'claude');
    assert.strictEqual(claudeConfigDir({ CLAUDE_CONFIG_DIR: elsewhere }, HOME), elsewhere);
  });

  test('defaults to process.env and the real home directory', () => {
    const saved = process.env.CLAUDE_CONFIG_DIR;
    try {
      delete process.env.CLAUDE_CONFIG_DIR;
      assert.strictEqual(claudeConfigDir(), path.join(os.homedir(), '.claude'));
      process.env.CLAUDE_CONFIG_DIR = path.join('/cfg', 'x');
      assert.strictEqual(claudeConfigDir(), path.join('/cfg', 'x'));
    } finally {
      if (saved === undefined) {
        delete process.env.CLAUDE_CONFIG_DIR;
      } else {
        process.env.CLAUDE_CONFIG_DIR = saved;
      }
    }
  });

  suite('with CLAUDE_CONFIG_DIR pointing elsewhere', () => {
    let cfg: string;
    let saved: string | undefined;
    setup(() => {
      cfg = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-claude-cfg-'));
      saved = process.env.CLAUDE_CONFIG_DIR;
      process.env.CLAUDE_CONFIG_DIR = cfg;
    });
    teardown(() => {
      if (saved === undefined) {
        delete process.env.CLAUDE_CONFIG_DIR;
      } else {
        process.env.CLAUDE_CONFIG_DIR = saved;
      }
      fs.rmSync(cfg, { recursive: true, force: true });
    });

    test('session liveness reads <config dir>/sessions', () => {
      assert.strictEqual(claudeSessionsDir(), path.join(cfg, 'sessions'));
      fs.mkdirSync(path.join(cfg, 'sessions'));
      const session = { pid: process.pid, sessionId: 's-elsewhere', cwd: cfg, status: 'busy' };
      fs.writeFileSync(path.join(cfg, 'sessions', `${process.pid}.json`), JSON.stringify(session));
      const reader = new ClaudeSessionReader(nodeSessionFiles(claudeSessionsDir()));
      reader.refresh();
      assert.deepStrictEqual(
        reader.sessions().map((s) => [s.sessionId, s.status]),
        [['s-elsewhere', 'busy']],
      );
    });

    test('the command-shadow check looks in the same config dir', () => {
      const ws = fs.mkdtempSync(path.join(os.tmpdir(), 'bw-ws-'));
      try {
        fs.mkdirSync(path.join(ws, '.claude', 'commands'), { recursive: true });
        fs.writeFileSync(path.join(ws, '.claude', 'commands', 'bw-dispatch.md'), '');
        const user = path.join(cfg, 'commands', 'bw-dispatch.md');
        fs.mkdirSync(path.dirname(user), { recursive: true });
        fs.writeFileSync(user, '');
        const p = findCommandProblems('bw-dispatch', { configDir: claudeConfigDir(), workspace: ws }, nodeCommandFs());
        assert.strictEqual(p.length, 1);
        assert.ok(p[0].includes(user), p[0]);
      } finally {
        fs.rmSync(ws, { recursive: true, force: true });
      }
    });
  });
});
