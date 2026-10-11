import * as assert from 'assert';
import { AskDecision, PendingAsk } from '../../../dispatch/permissionBroker';
import { AskPrompter, AskQuestion, AskUi, PermissionAnswer, PermissionOffer, answersFrom, askSubject, defaultPrefix, parseQuestions, prefixError, sessionAllow, sessionPrefixes, splitSegments } from '../../../views/askPrompt';

// bw-qjxw.2: what a pending ask offers the human and what the session receives back. No VS Code host: the UI is a fake.

const bash = (command: string, id = 'toolu_1'): PendingAsk => ({ beadId: 'bw-a', sessionId: 's', toolUseId: id, toolName: 'Bash', input: { command } });
const QUESTION_INPUT = {
  questions: [
    { question: 'Which database?', header: 'DB', multiSelect: false, options: [{ label: 'sqlite', description: 'file' }, { label: 'postgres', description: 'server' }] },
    { question: 'Which checks?', header: 'Checks', multiSelect: true, options: [{ label: 'lint', description: '' }, { label: 'unit', description: '' }, { label: 'e2e', description: '' }] },
  ],
};
const question = (): PendingAsk => ({ beadId: 'bw-q', sessionId: 's', toolUseId: 'toolu_q', toolName: 'AskUserQuestion', input: QUESTION_INPUT });

class FakeBroker {
  sent: Array<{ beadId: string; toolUseId: string; decision: AskDecision }> = [];
  stale = false;
  answer(beadId: string, toolUseId: string, decision: AskDecision): boolean {
    if (this.stale) {
      return false;
    }
    this.sent.push({ beadId, toolUseId, decision });
    return true;
  }
}

/** Scripted answers, consumed in order per kind of prompt; records what was shown. */
class FakeUi implements AskUi {
  shown: string[] = [];
  infos: string[] = [];
  warnPicks: Array<string | undefined> = [];
  forms: Array<Record<string, string> | undefined> = [];
  perms: Array<PermissionAnswer | undefined> = [];
  async warn(message: string, ...buttons: string[]): Promise<string | undefined> {
    this.shown.push(`warn:${message}|${buttons.join(',')}`);
    return this.warnPicks.shift();
  }
  info(message: string): void {
    this.infos.push(message);
  }
  async questionForm(ask: PendingAsk, questions: AskQuestion[]): Promise<Record<string, string> | undefined> {
    this.shown.push(`form:${ask.toolUseId}|${questions.map((q) => q.question).join(',')}`);
    return this.forms.shift();
  }
  async permissionForm(ask: PendingAsk, offer: PermissionOffer): Promise<PermissionAnswer | undefined> {
    this.shown.push(`perm:${String(ask.input.command ?? ask.input.file_path)}|${offer.choices.join(',')}|${offer.prefixes.join(';')}|${offer.preselect ?? ''}`);
    return this.perms.shift();
  }
}

const setup = () => {
  const broker = new FakeBroker();
  const ui = new FakeUi();
  return { broker, ui, prompter: new AskPrompter(broker, ui) };
};

suite('sessionAllow (bw-qjxw.2)', () => {
  test('the JSON shape Claude Code holds for the session: addRules, allow, destination session, a prefix rule naming the same tool', () => {
    assert.deepStrictEqual(sessionAllow(bash('node --test t.js'), 'node --test'), {
      behavior: 'allow',
      updatedInput: { command: 'node --test t.js' },
      updatedPermissions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'node --test:*' }], behavior: 'allow', destination: 'session' }],
    });
  });

  test('a PowerShell ask names PowerShell', () => {
    const ps: PendingAsk = { ...bash('Get-ChildItem x'), toolName: 'PowerShell' };
    const d = sessionAllow(ps, 'Get-ChildItem') as { updatedPermissions: Array<{ rules: Array<{ toolName: string }> }> };
    assert.strictEqual(d.updatedPermissions[0].rules[0].toolName, 'PowerShell');
  });
});

suite('defaultPrefix', () => {
  test('keeps leading words up to the first path, quote or extension, at most three', () => {
    assert.strictEqual(defaultPrefix('node --test src/a.test.js'), 'node --test');
    assert.strictEqual(defaultPrefix('npm run test'), 'npm run test');
    assert.strictEqual(defaultPrefix('npm run test:unit -- --grep x'), 'npm run test:unit');
    assert.strictEqual(defaultPrefix('git commit -m "x"'), 'git commit -m');
    assert.strictEqual(defaultPrefix('./run.sh now'), './run.sh now');
  });
});

suite('splitSegments / sessionPrefixes (bw-avqu)', () => {
  test('splits on && || ; | outside quotes, and leaves 2>&1 and quoted operators alone', () => {
    assert.deepStrictEqual(splitSegments('cd x && npx tsc -p . | tail -3; npx mocha a || echo hi'), ['cd x', 'npx tsc -p .', 'tail -3', 'npx mocha a', 'echo hi']);
    assert.deepStrictEqual(splitSegments('node --test x.js 2>&1 | grep -E "a|b;c"'), ['node --test x.js 2>&1', 'grep -E "a|b;c"']);
  });

  test('a chained command yields a prefix for every segment that is not cd and not already covered', () => {
    assert.deepStrictEqual(sessionPrefixes('cd C:/x/wt && npx tsc -p . | tail -3; npx mocha t.js'), ['npx tsc -p', 'tail -3', 'npx mocha']);
  });

  test('a piped test command yields only the pipe target: node --test is already allowed at launch', () => {
    assert.deepStrictEqual(sessionPrefixes('node --test x.js 2>&1 | grep -E "^# (pass|fail)"'), ['grep -E']);
  });

  test('a single-segment command is as before; duplicates collapse; an all-covered command falls back to the whole-command prefix', () => {
    assert.deepStrictEqual(sessionPrefixes('node --test src/a.test.js'), ['node --test']);
    assert.deepStrictEqual(sessionPrefixes('tail -3 | tail -3 x.txt'), ['tail -3']);
    assert.deepStrictEqual(sessionPrefixes('cd x'), ['cd x']);
  });
});

suite('heredoc bodies are not commands (bw-qygp.3)', () => {
  test('a heredoc body yields no segments, for every delimiter form', () => {
    assert.deepStrictEqual(splitSegments('cat <<EOF\nconst a = 1;\nEOF'), ['cat <<EOF']);
    assert.deepStrictEqual(splitSegments("cat <<'EOF'\nconst a = 1; x | y\nEOF"), ["cat <<'EOF'"]);
    assert.deepStrictEqual(splitSegments('cat <<-EOF\n\tconst a = 1;\n\tEOF'), ['cat <<-EOF']);
    assert.deepStrictEqual(splitSegments('python - <<PYEOF\nimport os\nprint(1)\nPYEOF'), ['python - <<PYEOF']);
  });

  test('a command after the terminator is still split normally', () => {
    assert.deepStrictEqual(splitSegments('cat <<EOF\nconst a = 1;\nEOF\nnpx tsc -p . && echo hi'), ['cat <<EOF', 'npx tsc -p .', 'echo hi']);
    assert.deepStrictEqual(sessionPrefixes('python - <<PYEOF\nconst x\nPYEOF\nnode a.js'), ['python -', 'node']);
  });
});

suite('subshells and time (bw-phxb.1)', () => {
  test('a leading time is dropped and ( ... ) is unwrapped, so the real commands are offered', () => {
    assert.deepStrictEqual(sessionPrefixes('cd x && time (npx tsc -p . | tail -3)'), ['npx tsc -p', 'tail -3']);
    assert.deepStrictEqual(splitSegments('time npx mocha a'), ['npx mocha a']);
  });

  test('$( ... ) is not split: it stays inside its segment', () => {
    assert.deepStrictEqual(splitSegments('echo $(git rev-parse HEAD)'), ['echo $(git rev-parse HEAD)']);
  });
});

suite('AskPrompter: pending sibling asks (bw-phxb.1)', () => {
  test('after Allow for this session, a pending ask of the same session whose segments are all covered is answered allow; an uncovered one is left', async () => {
    const { broker, ui, prompter } = setup();
    const first = bash('cd /w && time (npx tsc -p . | tail -3)', 't1');
    const covered = bash('cd /w && time (npx tsc -p . | tail -3)', 't2');
    const uncovered = bash('npx tsc -p . | rm x', 't3');
    const other: PendingAsk = { ...bash('npx tsc -p .', 't4'), sessionId: 'other' };
    ui.warnPicks = ['Allow for this session'];
    ui.perms = [{ choice: 'Allow for this session', prefixes: ['npx tsc -p', 'tail -3'] }];
    prompter.sync([first, covered, uncovered, other]);
    await new Promise((r) => setTimeout(r, 20));
    assert.deepStrictEqual(
      broker.sent.map((s) => s.toolUseId),
      ['t1', 't2'],
    );
    assert.deepStrictEqual(broker.sent[1].decision, { behavior: 'allow', updatedInput: covered.input });
  });

  test('an ask arriving after the grant and covered by it raises no toast', async () => {
    const { broker, ui, prompter } = setup();
    ui.warnPicks = ['Allow for this session'];
    ui.perms = [{ choice: 'Allow for this session', prefixes: ['npx tsc -p'] }];
    await prompter.raise(bash('npx tsc -p .', 't1'));
    const shown = ui.shown.length;
    prompter.sync([bash('npx tsc -p . | tail', 't9'), bash('npx tsc -p x', 't8')]);
    assert.strictEqual(ui.shown.length, shown + 1);
    assert.deepStrictEqual(broker.sent.map((s) => s.toolUseId), ['t1', 't8']);
  });
});

suite('prefixError (bw-wubr)', () => {
  test('each prefix must start a segment of the command, or the command itself; at least one', () => {
    assert.strictEqual(prefixError('cd /w && npx tsc -p . | tail -3', ['npx tsc -p', 'tail -3']), undefined);
    assert.strictEqual(prefixError('node t.js', ['node t.js']), undefined);
    assert.strictEqual(prefixError('node t.js', []), 'The prefix cannot be empty.');
    assert.strictEqual(prefixError('npx tsc | tail -3', ['npx tsc', 'rm']), 'Each prefix must be the start of a command in the line.');
  });
});

suite('sessionAllow with several prefixes (bw-avqu)', () => {
  test('one rule per prefix, in one addRules entry', () => {
    const d = sessionAllow(bash('npx tsc | tail -3'), ['npx tsc', 'tail -3']) as { updatedPermissions: Array<{ rules: unknown[] }> };
    assert.deepStrictEqual(d.updatedPermissions[0].rules, [
      { toolName: 'Bash', ruleContent: 'npx tsc:*' },
      { toolName: 'Bash', ruleContent: 'tail -3:*' },
    ]);
  });
});

suite('askSubject / parseQuestions', () => {
  test('a command, else a file, else the first question, else the input', () => {
    assert.strictEqual(askSubject(bash('ls')), 'ls');
    assert.strictEqual(askSubject({ ...bash('x'), toolName: 'Edit', input: { file_path: 'a/b.ts' } }), 'a/b.ts');
    assert.strictEqual(askSubject(question()), 'Which database?');
  });

  test('parseQuestions reads the AskUserQuestion input and rejects other shapes', () => {
    assert.deepStrictEqual(parseQuestions(QUESTION_INPUT)?.map((q) => [q.question, q.multiSelect, q.options.map((o) => o.label)]), [
      ['Which database?', false, ['sqlite', 'postgres']],
      ['Which checks?', true, ['lint', 'unit', 'e2e']],
    ]);
    assert.strictEqual(parseQuestions({ questions: [] }), undefined);
    assert.strictEqual(parseQuestions({}), undefined);
  });

  test('parseQuestions keeps each question header and each option description and preview (bw-kahf)', () => {
    const input = {
      questions: [{ question: 'Layout?', header: 'Layout', multiSelect: false, options: [{ label: 'A', description: 'left', preview: '+--+\n|A |' }, { label: 'B' }] }],
    };
    assert.deepStrictEqual(parseQuestions(input), [
      { question: 'Layout?', header: 'Layout', multiSelect: false, options: [{ label: 'A', description: 'left', preview: '+--+\n|A |' }, { label: 'B' }] },
    ]);
  });
});

suite('answersFrom (bw-kahf)', () => {
  const qs = (): AskQuestion[] => parseQuestions(QUESTION_INPUT)!;

  test('the answers keyed by question text; several labels joined with ", " in option order', () => {
    assert.deepStrictEqual(answersFrom(qs(), [{ picked: ['postgres'] }, { picked: ['e2e', 'lint'] }]), {
      answers: { 'Which database?': 'postgres', 'Which checks?': 'lint, e2e' },
    });
  });

  test('Other is replaced by its trimmed text, after the labels', () => {
    assert.deepStrictEqual(answersFrom(qs(), [{ picked: [], other: ' mysql ' }, { picked: ['unit'], other: 'smoke' }]), {
      answers: { 'Which database?': 'mysql', 'Which checks?': 'unit, smoke' },
    });
  });

  test('refused, naming the question: nothing picked, two picks on a single-select, a label that is not an option, a missing question', () => {
    assert.deepStrictEqual(answersFrom(qs(), [{ picked: [] }, { picked: ['unit'] }]), { error: 'Answer "Which database?".' });
    assert.deepStrictEqual(answersFrom(qs(), [{ picked: [], other: '   ' }, { picked: ['unit'] }]), { error: 'Answer "Which database?".' });
    assert.deepStrictEqual(answersFrom(qs(), [{ picked: ['sqlite'], other: 'x' }, { picked: ['unit'] }]), { error: '"Which database?" takes one answer.' });
    assert.deepStrictEqual(answersFrom(qs(), [{ picked: ['oracle'] }, { picked: ['unit'] }]), { error: '"oracle" is not an option of "Which database?".' });
    assert.deepStrictEqual(answersFrom(qs(), [{ picked: ['sqlite'] }]), { error: 'Answer "Which checks?".' });
  });
});

suite('AskPrompter: permission asks', () => {
  test('Allow once answers allow with the original input', async () => {
    const { broker, ui, prompter } = setup();
    ui.warnPicks = ['Allow once'];
    await prompter.raise(bash('node t.js'));
    assert.deepStrictEqual(broker.sent, [{ beadId: 'bw-a', toolUseId: 'toolu_1', decision: { behavior: 'allow', updatedInput: { command: 'node t.js' } } }]);
  });

  test('the toast offers the three buttons and names the command', async () => {
    const { ui, prompter } = setup();
    await prompter.raise(bash('node t.js'));
    assert.match(ui.shown[0], /^warn:.*bw-a.*node t\.js.*\|Allow once,Allow for this session,Deny$/);
  });

  test('Allow for this session opens the form (bw-wubr), session preselected and the prefix prefilled, before granting it', async () => {
    const { broker, ui, prompter } = setup();
    ui.warnPicks = ['Allow for this session'];
    ui.perms = [{ choice: 'Allow for this session', prefixes: ['node --test'] }];
    await prompter.raise(bash('node --test t.js'));
    assert.strictEqual(ui.shown[1], 'perm:node --test t.js|Allow once,Allow for this session,Deny|node --test|Allow for this session');
    assert.deepStrictEqual(broker.sent[0].decision, sessionAllow(bash('node --test t.js'), 'node --test'));
  });

  test('a chained command prefills every uncovered prefix, one field each, and grants one rule each', async () => {
    const { broker, ui, prompter } = setup();
    ui.warnPicks = ['Allow for this session'];
    ui.perms = [{ choice: 'Allow for this session', prefixes: ['npx tsc -p', ' tail -3 ', ''] }];
    await prompter.raise(bash('cd /w && npx tsc -p . | tail -3'));
    assert.match(ui.shown[1], /\|npx tsc -p;tail -3\|/);
    assert.deepStrictEqual(broker.sent[0].decision, sessionAllow(bash('cd /w && npx tsc -p . | tail -3'), ['npx tsc -p', 'tail -3']));
  });

  test('prefixes the form returns are re-checked: one that starts no segment, or none at all, sends nothing', async () => {
    const { broker, ui, prompter } = setup();
    for (const prefixes of [['npx tsc', 'rm'], ['rm'], [' '], []]) {
      ui.perms = [{ choice: 'Allow for this session', prefixes }];
      await prompter.respond(bash('npx tsc | tail -3'));
    }
    assert.deepStrictEqual(broker.sent, []);
  });

  test('a tool that is not a shell offers no session rule', async () => {
    const { ui, prompter } = setup();
    await prompter.raise({ ...bash('x'), toolName: 'Edit', input: { file_path: 'a.ts' } });
    assert.match(ui.shown[0], /\|Allow once,Deny$/);
  });

  test('Deny sends a denial the model can quote', async () => {
    const { broker, ui, prompter } = setup();
    ui.warnPicks = ['Deny'];
    await prompter.raise(bash('rm -rf x'));
    const d = broker.sent[0].decision;
    assert.strictEqual(d.behavior, 'deny');
    assert.match((d as { message: string }).message, /denied Bash: rm -rf x/);
  });

  test('closing the toast answers nothing: the ask stays pending', async () => {
    const { broker, ui, prompter } = setup();
    ui.warnPicks = [undefined];
    await prompter.raise(bash('node t.js'));
    assert.deepStrictEqual(broker.sent, []);
    assert.deepStrictEqual(ui.infos, []);
  });

  test('an answer to a stale toast (the session is gone) sends nothing and says so', async () => {
    const { broker, ui, prompter } = setup();
    broker.stale = true;
    ui.warnPicks = ['Allow once'];
    await prompter.raise(bash('node t.js'));
    assert.deepStrictEqual(broker.sent, []);
    assert.strictEqual(ui.infos.length, 1);
    assert.match(ui.infos[0], /bw-a.*no longer waiting.*nothing was sent/);
  });

  test('respond (from the Needs You entry) opens the form with the same choices, nothing preselected', async () => {
    const { broker, ui, prompter } = setup();
    ui.perms = [{ choice: 'Allow once' }];
    await prompter.respond(bash('node t.js'));
    assert.strictEqual(ui.shown[0], 'perm:node t.js|Allow once,Allow for this session,Deny|node|');
    assert.deepStrictEqual(broker.sent[0].decision, { behavior: 'allow', updatedInput: { command: 'node t.js' } });
  });

  test('Deny in the form denies; closing the form sends nothing', async () => {
    const { broker, ui, prompter } = setup();
    ui.perms = [undefined, { choice: 'Deny' }];
    await prompter.respond(bash('node t.js'));
    assert.strictEqual(broker.sent.length, 0);
    await prompter.respond(bash('node t.js'));
    assert.strictEqual(broker.sent[0].decision.behavior, 'deny');
  });

  test('a tool that is not a shell gets no session choice and no prefixes in the form', async () => {
    const { ui, prompter } = setup();
    await prompter.respond({ ...bash('x'), toolName: 'Edit', input: { file_path: 'a.ts' } });
    assert.strictEqual(ui.shown[0], 'perm:a.ts|Allow once,Deny||');
  });

  test('deny (from the entry menu) refuses without a prompt', async () => {
    const { broker, ui, prompter } = setup();
    await prompter.deny(bash('node t.js'));
    assert.deepStrictEqual(ui.shown, []);
    assert.strictEqual(broker.sent[0].decision.behavior, 'deny');
  });
});

suite('AskPrompter: AskUserQuestion', () => {
  test('all questions go to one form (bw-kahf); its answers are sent as updatedInput.answers', async () => {
    const { broker, ui, prompter } = setup();
    ui.forms = [{ 'Which database?': 'postgres', 'Which checks?': 'lint, e2e' }];
    await prompter.respond(question());
    assert.deepStrictEqual(ui.shown, ['form:toolu_q|Which database?,Which checks?']);
    assert.deepStrictEqual(broker.sent[0].decision, {
      behavior: 'allow',
      updatedInput: { ...QUESTION_INPUT, answers: { 'Which database?': 'postgres', 'Which checks?': 'lint, e2e' } },
    });
  });

  test('closing the form sends nothing', async () => {
    const { broker, ui, prompter } = setup();
    ui.forms = [undefined];
    await prompter.respond(question());
    assert.deepStrictEqual(broker.sent, []);
  });

  test('an answer to an ask no longer pending sends nothing and says so', async () => {
    const { broker, ui, prompter } = setup();
    broker.stale = true;
    ui.forms = [{ 'Which database?': 'sqlite', 'Which checks?': 'unit' }];
    await prompter.respond(question());
    assert.deepStrictEqual(broker.sent, []);
    assert.match(ui.infos[0], /no longer waiting/);
  });

  test('the toast for a question offers Answer… and Deny; Answer… opens the form', async () => {
    const { broker, ui, prompter } = setup();
    ui.warnPicks = ['Answer…'];
    ui.forms = [{ 'Which database?': 'sqlite', 'Which checks?': 'unit' }];
    await prompter.raise(question());
    assert.match(ui.shown[0], /^warn:.*Which database\?.*\|Answer…,Deny$/);
    assert.match(ui.shown[1], /^form:/);
    assert.strictEqual(broker.sent.length, 1);
  });
});

suite('AskPrompter.sync', () => {
  test('each pending ask raises once, even after its toast is closed; it can raise again only after it left and came back', async () => {
    const { ui, prompter } = setup();
    const a = bash('a');
    await prompter.sync([a]);
    await prompter.sync([a]);
    assert.strictEqual(ui.shown.length, 1);
    await prompter.sync([]);
    await prompter.sync([a]);
    assert.strictEqual(ui.shown.length, 2);
  });
});
