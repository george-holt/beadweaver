import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';

const file = path.resolve(__dirname, '../../../../.claude/commands/bw-dispatch.md');

suite('.claude/commands/bw-dispatch.md (bw-rdcs.2 AC2)', () => {
  test('the session never claims or releases the bead: the dispatcher owns it', () => {
    const text = fs.readFileSync(file, 'utf8');
    // Instruction lines only: the prose may name the scripts to forbid them.
    const runs = text.split('\n').filter((l) => /^\s*(node|bd)\s/.test(l) || /`node [^`]*bd-(claim|session-release)\.js/.test(l));
    assert.deepStrictEqual(runs.filter((l) => /bd-claim\.js|bd-session-release\.js/.test(l) && !/never/i.test(l)), []);
    assert.match(text, /Never run `bd-claim\.js` or `bd-session-release\.js`/);
  });

  test('questions and options name the parties the user, agent and Beadweaver, never I/you/human (bw-eaey AC6, bw-bztz)', () => {
    for (const f of [file, path.resolve(__dirname, '../../../../kit/commands/bead.md')]) {
      const text = fs.readFileSync(f, 'utf8');
      assert.match(text, /Name the parties "the user", "agent" and "Beadweaver"/);
      assert.match(text, /User edits bw-bmfa/);
    }
  });

  test('a permission refusal is asked about at the prompt, naming the refused action (bw-napf AC5, bw-eptd.3)', () => {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /refused by the permission layer/i);
    assert.match(text, /refused by the permission layer[\s\S]{0,200}ask the user at your prompt/i);
    assert.match(text, /name(s|d)? the (refused )?(action|command)/i);
    // The prompt rule is now backed by launch flags: it must say so, not claim to be the only enforcement.
    assert.match(text, /permissions.ts|launch-scoped/i);
  });

  test('a refused command is asked about together with the setting that would allow it (bw-urfw item d)', () => {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /beadweaver\.lite\.allowedCommands/);
  });

  test('the session is told it runs in a terminal the user brings forward with Show Session, never that it is headless or in the background (bw-favj, bw-eptd.7)', () => {
    const text = fs.readFileSync(file, 'utf8');
    // A session told it was headless told the user no terminal existed (bw-rcxh.5); since bw-eptd.7 there is no background mode at all.
    assert.doesNotMatch(text, /headless/i);
    assert.doesNotMatch(text, /started you[^.]*claude -p/i);
    assert.doesNotMatch(text, /in the background \(`beadweaver\.lite\.sessionMode`\)|sessionMode/);
    assert.match(text, /in a terminal the user brings forward with Show Session/);
    assert.match(text, /question\s+for the user is asked at your prompt/i);
  });

  test('a session asks the user at its prompt and waits; it never ends with a needs-input or blocked handoff (bw-eptd.3 AC5)', () => {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /\*\*Ask at your prompt, then wait \(bw-eptd\.3\)\.\*\*/);
    assert.match(text, /AskUserQuestion[^.]*plain question[^.]*\*\*wait\s+for the answer\*\*/);
    assert.match(text, /Never end the session with a `needs-input`\s+or `blocked` handoff/);
    // No instruction left that sends a question to a handoff instead.
    assert.doesNotMatch(text, /hand off `(needs-input|blocked)`/);
    assert.match(text, /Fields: `outcome` \(`done`\)/);
  });

  test('an untagged manual criterion is automated first, else handed off needs-input, never blocked (bw-uvke.21 AC1)', () => {
    const text = fs.readFileSync(file, 'utf8');
    // Automate-first rule.
    assert.match(text, /untagged manual criterion: automate first/i);
    assert.match(text, /try to automate it\*\* as a UI or\s+integration test/);
    // Needs-input-not-blocked rule, asking to retag or approve a rewrite.
    assert.match(text, /outcome\s+`needs-input` \(never `blocked`\)/);
    assert.match(text, /\*\*retag\*\*[\s\S]{0,200}\*\*approve a rewrite\*\*/);
    // The new exception must not reintroduce "hand off `needs-input`" as a way to ask.
    assert.doesNotMatch(text, /hand off `(needs-input|blocked)`/);
    // The contract marker still equals the handoff script's CONTRACT.
    assert.match(text, /<!-- bw-handoff-contract: 7 -->/);
  });

  test('a bead that needs no change is closed by its session with the finding as the reason, through the Close gate (bw-mnwm)', () => {
    const text = fs.readFileSync(file, 'utf8');
    // The hermetic run's session (bw-xyye criterion 5) found nothing to commit, asked how to finish and ended with no handoff.
    const rule = /\*\*A bead that needs no change \(bw-mnwm\)\.\*\*[\s\S]*?(?=\n- \*\*)/.exec(text)?.[0] ?? '';
    assert.match(rule, /Already fixed on main, a duplicate, a deliberate no-op, or a premise/);
    assert.match(rule, /Do not ask how to finish and do not make an empty commit/);
    assert.match(rule, /`bd close \$0 --reason "No change needed: /);
    assert.match(rule, /clean worktree and no commits\s+beyond `main`/);
    assert.match(rule, /Close gate/);
    assert.match(rule, /Declined, the bead stays open/);
    assert.match(rule, /committed anything[^.]*hand off `done`/);
    // The blanket rules no longer contradict it: the close ban names the exception, and `bd close` is not listed as denied.
    assert.match(text, /The one exception is your own bead when it needs no change/);
    assert.doesNotMatch(text, /`git push`, `git merge`, `bd close` denied/);
  });

  test('file edits go through Edit/Write only, overriding auto mode; the claim guard refuses shell edits (bw-dfys.3 AC1)', () => {
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /\*\*File edits go through Edit\/Write only\.\*\*/);
    assert.match(text, /overrides[^.]*auto-mode[^.]*editing files\s+through Bash/i);
    assert.match(text, /claim-guard\/shell-edit/);
    assert.match(text, /claim-guard\/shell-write-outside/);
    // The old permission-fact line is gone: heredocs and redirects are refused, not merely asked about.
    assert.doesNotMatch(text, /\*\*Asks:\*\*[^]*?heredocs/);
    assert.doesNotMatch(text, /sed -i`, `python`,\s+heredocs/);
  });

  test('a reply that asks something or does not choose is not a go-ahead (bw-gevr, bw-utte AC2)', () => {
    const text = fs.readFileSync(file, 'utf8');
    // bw-gevr: the user answered "what are our options?", and the session picked an option itself and kept working.
    assert.match(text, /\*\*A question back is not a go-ahead \(bw-gevr\)\.\*\*/);
    assert.match(text, /asks something, or does not choose[^.]*is not a go-ahead/);
    assert.match(text, /never\s+pick\s+an\s+option\s+yourself/i);
  });

  test('asked how to merge, the session names the cockpit\'s Merge verb and gives no git command (bw-emug)', () => {
    const text = fs.readFileSync(file, 'utf8');
    // jastudy session ad0bf628: "merging is yours", then the repo's own hand procedure, whose push the queue's lands had already made non-fast-forward.
    assert.match(text, /\*\*How the bead gets merged \(bw-emug\)\.\*\*/);
    const rule = /\*\*How the bead gets merged \(bw-emug\)\.\*\*[\s\S]*?(?=\n- \*\*)/.exec(text)?.[0] ?? '';
    // AC1: the verb, where it is, when it appears, and that the closing report says so.
    assert.match(rule, /pressing\s+\*\*Merge\*\*\s+\(or\s+\*\*Merge…\*\*\)\s+on\s+the\s+bead\s+in\s+the\s+Beadweaver\s+cockpit/);
    assert.match(rule, /Ready\s+to\s+merge/);
    assert.match(rule, /closing\s+report\s+says\s+so/);
    // AC2: the answer to "how do I merge" is that verb, never a git command, whatever the repo's CLAUDE.md documents.
    assert.match(rule, /asks\s+how\s+to\s+merge,\s+or\s+for\s+a\s+merge\s+command/);
    assert.match(rule, /Never\s+give\s+a\s+`git merge`,\s+`git rebase`\s+or\s+`git push`\s+command/);
    assert.match(rule, /even\s+if\s+the\s+repo's\s+own\s+`CLAUDE\.md`\s+documents\s+one/);
    // AC3: the user's main comes up by Update main or a pull, not by merging the bead branch.
    assert.match(rule, /`Beadweaver: Update main`/);
    assert.match(rule, /`git pull`/);
    assert.match(rule, /not\s+by\s+merging\s+the\s+bead\s+branch/);
  });
});
