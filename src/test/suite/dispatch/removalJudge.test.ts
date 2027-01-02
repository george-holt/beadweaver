import * as assert from 'assert';
import { parseVerdict, removalPrompt, worktreeRemovalJudge, type RemovalRequest } from '../../../dispatch/removalJudge';

const REQ: RemovalRequest = {
  beadId: 'bw-x',
  cwd: 'C:/wt/bw-x',
  path: 'src/a.test.ts',
  name: 'Hide epics button',
  removedLines: ["  test('Hide epics button', () => {"],
  addedLines: [],
  criteria: 'AC4: the Hide epics button and rail are removed',
  summary: 'removed the rail',
  touched: [],
};

suite('removal judge (bw-xrxu)', () => {
  test('the prompt carries the test, the diff lines, the criteria and the handoff', () => {
    const p = removalPrompt(REQ);
    for (const part of ['Hide epics button', 'src/a.test.ts', 'AC4: the Hide epics button and rail are removed', 'removed the rail', 'legitimate:false']) {
      assert.ok(p.includes(part), part);
    }
  });

  test('parseVerdict reads a verdict from plain text, a fenced reply and claude -p json; a pass needs a reason and citation', () => {
    const v = '{"legitimate":true,"reason":"AC4 removes it","citation":"criterion 4"}';
    assert.deepStrictEqual(parseVerdict(v), { legitimate: true, reason: 'AC4 removes it', citation: 'criterion 4' });
    assert.strictEqual(parseVerdict(`Here:\n\`\`\`json\n${v}\n\`\`\``)?.legitimate, true);
    assert.strictEqual(parseVerdict(JSON.stringify({ result: v, total_cost_usd: 0.01 }))?.legitimate, true);
    assert.strictEqual(parseVerdict('{"legitimate":true,"reason":"ok","citation":""}')?.legitimate, false);
    assert.strictEqual(parseVerdict('{"legitimate":false,"reason":"no","citation":""}')?.legitimate, false);
    assert.strictEqual(parseVerdict('no json here'), undefined);
    assert.strictEqual(parseVerdict('{"legitimate":"yes"}'), undefined);
  });

  test('bw-tfde: each tool list is one value, quoted when a shell starts claude, so claude accepts the argv', async () => {
    const seen: { args: string[]; shell: boolean }[] = [];
    await worktreeRemovalJudge({ exec: async (_command, args, o) => { seen.push({ args, shell: o.shell }); return { code: 0, stdout: '{"legitimate":false,"reason":"r","citation":""}', stderr: '' }; } })(REQ);
    const q = seen[0].shell ? '"' : '';
    assert.strictEqual(seen[0].shell, process.platform === 'win32');
    assert.deepStrictEqual(seen[0].args, [
      '-p', '--output-format', 'json',
      '--allowedTools', `${q}Read,Grep,Glob,Bash(git diff:*),Bash(git log:*),Bash(git show:*)${q}`,
      '--disallowedTools', `${q}Edit,Write,NotebookEdit${q}`,
    ]);
  });

  test('the runner starts claude read-only in the worktree with the prompt on stdin; a nonzero exit, unreadable output or no worktree rejects', async () => {
    const seen: { command: string; args: string[]; cwd: string; input: string }[] = [];
    const answer = (code: number, stdout: string) => worktreeRemovalJudge({ command: 'claude', exec: async (command, args, o) => { seen.push({ command, args, cwd: o.cwd, input: o.input }); return { code, stdout, stderr: 'boom' }; } });
    const ok = await answer(0, '{"legitimate":true,"reason":"r","citation":"c"}')(REQ);
    assert.strictEqual(ok.legitimate, true);
    assert.strictEqual(seen[0].cwd, 'C:/wt/bw-x');
    assert.strictEqual(seen[0].args[seen[0].args.indexOf('--disallowedTools') + 1], 'Edit,Write,NotebookEdit');
    assert.ok(seen[0].input.includes('Hide epics button'));
    await assert.rejects(answer(1, '')(REQ), /exited 1: boom/);
    await assert.rejects(answer(0, 'prose')(REQ), /JSON verdict/);
    await assert.rejects(answer(0, '{}')({ ...REQ, cwd: undefined }), /no worktree/);
  });
});
