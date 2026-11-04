/**
 * Approval (snapshot) tests for every prompt Beadweaver sends to a session (bw-jztx.16). Each prompt is rendered for a
 * few representative inputs and compared, byte for byte, with the approved text in src/test/fixtures/prompts/. A change
 * to a prompt fails here until the approved file changes in the same commit, so it is visible at review.
 * To approve a deliberate change: create an empty file src/test/fixtures/prompts/APPROVE (the sealed test environment
 * drops env vars, so a flag file is the switch), run `npm test` (rewrites the approved files), delete APPROVE, review the diff.
 */
import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { Issue, MessageResult } from '../../../backend/types';
import { META_DISPATCH_SESSION, META_VERIFY } from '../../../dispatch/conventions';
import { explainCostCommand, liveSessionMessage, resumeReminder } from '../../../dispatch/launcher';
import { describeIntegrationFailure, IntegrationFailure, mergeFixPrompt, sendFailedVerifyBack } from '../../../dispatch/retry';

// Compiled to out/test/suite/dispatch/: four levels up is the repo root.
const APPROVED = path.resolve(__dirname, '../../../../src/test/fixtures/prompts');

function approve(name: string, actual: string): void {
  const file = path.join(APPROVED, `${name}.approved.txt`);
  if (fs.existsSync(path.join(APPROVED, 'APPROVE'))) {
    fs.mkdirSync(APPROVED, { recursive: true });
    fs.writeFileSync(file, actual);
    return;
  }
  assert.ok(fs.existsSync(file), `no approved text for ${name}: add src/test/fixtures/prompts/APPROVE, run npm test and review ${file}`);
  assert.strictEqual(actual, fs.readFileSync(file, 'utf8'), `prompt "${name}" changed: update ${file} in the same commit (see the header of promptApproval.test.ts)`);
}

const SESSION = '11111111-2222-4333-8444-555555555555';

/** The command `sendFailedVerifyBack` hands to the hidden terminal: it carries the verify-failure prompt. */
async function verifyBackCommand(meta: Record<string, unknown>): Promise<string> {
  const issue: Issue = {
    id: 'bw-a',
    title: 'a',
    status: 'in_progress',
    priority: 1,
    issueType: 'task',
    labels: ['dispatch-verifying'],
    dependencies: [],
    metadata: { outcome: 'done', [META_DISPATCH_SESSION]: SESSION, git_worktree_path: 'C:/repo/.beads/worktrees/bw-a', ...meta },
  };
  let command = '';
  const r = await sendFailedVerifyBack('bw-a', {
    backend: {
      async show() {
        return issue;
      },
      async relabel() {},
      async setMetadata() {},
      async unsetMetadata() {},
    },
    retries: () => 1,
    permissionFlags: () => '--PERMS',
    async message(): Promise<MessageResult> {
      return { sent: false, reason: 'no-session', message: 'none' };
    },
    openTerminal(_id: string, c: string) {
      command = c;
    },
  });
  assert.strictEqual(r.retried, true);
  return command;
}

const failures: Record<string, IntegrationFailure> = {
  'conflict-merge': { kind: 'conflict', files: ['src/a.ts', 'src/b.ts'] },
  'conflict-verify': { kind: 'conflict', files: ['src/a.ts'], at: 'verify' },
  'tests-named': { kind: 'tests', tests: ['suite one test a', 'suite two test b'], detail: 'npm test exit 1' },
  'tests-unnamed': { kind: 'tests', tests: [], detail: 'npm test exit 1 (3 passing, 2 failing)' },
};

suite('prompt approval: every prompt builder renders the approved text (bw-jztx.16)', () => {
  for (const [name, f] of Object.entries(failures)) {
    test(`mergeFixPrompt ${name}`, () => approve(`mergeFixPrompt-${name}`, mergeFixPrompt(f)));
    test(`describeIntegrationFailure ${name}`, () => approve(`describeIntegrationFailure-${name}`, describeIntegrationFailure(f)));
  }

  test('sendFailedVerifyBack from verify.reason, with a log path', async () => {
    const verify = JSON.stringify({ passed: false, reason: 'rerun: `npm test` exit 1 (3 passing, 2 failing)', logPath: 'C:/repo/.beads/verify/bw-a.log' });
    approve('sendFailedVerifyBack-reason-log', await verifyBackCommand({ [META_VERIFY]: verify }));
  });

  test('sendFailedVerifyBack falling back to failure_reason', async () => {
    approve('sendFailedVerifyBack-failure-reason', await verifyBackCommand({ failure_reason: 'rebase onto main conflicts in: src/a.ts' }));
  });

  test('resumeReminder default and explicit handoff script', () => {
    approve('resumeReminder-default', resumeReminder('bw-a'));
    approve('resumeReminder-explicit', resumeReminder('bw-a', 'c:/ext/scripts/dispatch/handoff.js'));
  });

  test('liveSessionMessage', () => approve('liveSessionMessage', liveSessionMessage('bw-a', 'Show Session')));

  test('explainCostCommand', () => approve('explainCostCommand', explainCostCommand('bw-a')));
});
