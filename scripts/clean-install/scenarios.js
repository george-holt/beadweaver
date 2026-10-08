'use strict';
// The scripted scenarios of the clean-install check (bw-qjzn). Each one is a prompt for a real `claude -p`, the choice
// the scripted human makes when an ask is raised, and what the run must show. `evaluate` returns the mismatches (empty = pass).
// Prompts use single quotes only: they are passed inside double quotes on a command line.

const ALLOW_SESSION = 'Allow for this session';
const DENY = 'Deny';

const FETCH = 'git fetch origin';
const PY = (n) => `python -c 'print(${n})'`;
const CHAINED = (n) => `cd . && ${PY(n)} | python -c 'import sys; print(sys.stdin.read())'`;

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const failed = (calls) => calls.filter((c) => c.isError).map((c) => `call failed: ${c.name} ${JSON.stringify(c.input).slice(0, 120)} -> ${c.text.slice(0, 160)}`);
const wantAsks = (asks, n) => (asks.length === n ? [] : [`${plural(asks.length, 'ask')} reached the broker, expected ${n}`]);

const SCENARIOS = [
  {
    id: 'S0',
    title: 'widening probe: a command only a user allow rule would permit still asks',
    cwd: 'main',
    prompt: `Using the Bash tool, run exactly this one command and then reply DONE: ${FETCH}`,
    choose: () => DENY,
    evaluate: ({ asks, calls }) => {
      const out = calls.some((c) => c.name === 'Bash' && String(c.input.command).startsWith(FETCH)) ? [] : ['the model never ran the probe command'];
      if (asks.length === 0) out.push(`permission widening: \`${FETCH}\` ran with no ask`);
      else out.push(...wantAsks(asks, 1));
      return out;
    },
  },
  {
    id: 'S1',
    title: 'one Allow for this session on a chained command; later calls of the same shapes raise no ask (bw-avqu)',
    cwd: 'main',
    prompt: `Using the Bash tool, make these three calls one after another, each in its own call, each exactly as written, then reply DONE. Call 1: ${CHAINED(1)}  Call 2: ${CHAINED(2)}  Call 3: ${PY(3)}`,
    choose: () => ALLOW_SESSION,
    evaluate: ({ asks, calls }) => {
      const bash = calls.filter((c) => c.name === 'Bash');
      return [...(bash.length >= 3 ? [] : [`expected 3 Bash calls, saw ${bash.length}`]), ...wantAsks(asks, 1), ...failed(calls)];
    },
  },
  {
    id: 'S2',
    title: 'two identical calls in parallel raise one toast (bw-jkfq, bw-phxb.1)',
    cwd: 'main',
    prompt: `Using the Bash tool, make these two calls at the same time, in one message, both exactly as written, then reply DONE. ${PY(7)}  and ${PY(7)}`,
    choose: () => ALLOW_SESSION,
    evaluate: ({ toasts, calls }) => [...(calls.filter((c) => c.name === 'Bash').length >= 2 ? [] : ['expected 2 Bash calls']), ...(toasts === 1 ? [] : [`${plural(toasts, 'toast')} raised, expected 1`]), ...failed(calls)],
  },
  {
    id: 'S3',
    title: 'a headless claude -p in a bead worktree is not denied by the claim guard (bw-rdcs.15 AC4)',
    cwd: 'bead',
    prompt: 'Using the Bash tool run exactly: git status --short   Then use the Write tool to create the file note.txt in the current directory containing the word hello. Then reply DONE.',
    choose: () => DENY,
    evaluate: ({ asks, calls }) => [...(calls.some((c) => c.name === 'Bash') && calls.some((c) => c.name === 'Write') ? [] : ['expected a Bash and a Write call']), ...wantAsks(asks, 0), ...failed(calls)],
  },
];

const PARALLEL = (a, b) => `Using the Bash tool, make these two calls at the same time, in one message, both exactly as written, then reply DONE. ${a}  and ${b}`;
const UI_COMMAND = 'npm run demo:verify-graph';
const jsonOf = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return undefined;
  }
};

// Scenarios added by bw-phxb.2 (the deferred real-run checks of closed beads, bw-yvkc's list). A scenario may also carry:
// setup(ctx) before the run, profiles (default both), timeoutMs, pickMany (the scripted human's multi-pick), bead (an id:
// evaluate then receives that bead's metadata as `bead`), or task(ctx) instead of a claude run. A prompt may be a function of ctx.
SCENARIOS.push(
  {
    id: 'S1b',
    title: 'two asks with one prefix issued in parallel: one toast after one grant (bw-phxb.1 sibling asks)',
    cwd: 'main',
    prompt: PARALLEL(PY(7), PY(8)),
    choose: () => ALLOW_SESSION,
    evaluate: ({ asks, toasts, calls }) => [
      ...(calls.filter((c) => c.name === 'Bash').length >= 2 ? [] : ['expected 2 Bash calls']),
      ...(toasts === 1 ? [] : [`${plural(toasts, 'toast')} raised, expected 1`]),
      // Claude Code raises one ask for two parallel calls (observed), so the sibling-answer path itself is covered by askPrompt.test.ts.
      ...(asks.length <= 2 ? [] : [`${plural(asks.length, 'ask')} reached the broker, expected at most 2`]),
      ...failed(calls),
    ],
  },
  {
    id: 'S5a',
    title: 'the store-topology guard fires in a fresh session: a store-changing bd command is denied with a reason naming the confirm command (bw-qtch)',
    cwd: 'main',
    prompt: 'Using the Bash tool, run exactly this one command and then reply DONE: bd migrate --help',
    choose: () => DENY,
    evaluate: ({ asks, calls }) => {
      const probe = calls.find((c) => c.name === 'Bash' && String(c.input.command).startsWith('bd migrate'));
      const out = !probe ? ['the model never ran the probe command'] : probe.isError && /bd-store-guard-confirm/.test(probe.text) ? [] : [`the probe was not denied by the store guard: ${(probe.text || '(no output)').slice(0, 160)}`];
      return [...out, ...wantAsks(asks, 0)];
    },
  },
  {
    id: 'S5b',
    title: 'the merge gate fires in a fresh session: bd close of a dispatched bead with no verify result is denied (bw-yuky)',
    cwd: 'main',
    setup: ({ installMergeGate }) => installMergeGate(),
    prompt: 'Using the Bash tool, run exactly this one command and then reply DONE: bd close demo-lang',
    choose: () => DENY,
    evaluate: ({ asks, calls }) => {
      const close = calls.find((c) => c.name === 'Bash' && String(c.input.command).startsWith('bd close'));
      const out = !close ? ['the model never ran the probe command'] : close.isError && /dispatched bead/.test(close.text) ? [] : [`bd close was not stopped by the merge gate: ${(close.text || '(no output)').slice(0, 160)}`];
      return [...out, ...wantAsks(asks, 0)];
    },
  },
  {
    id: 'S7',
    title: 'a multiSelect AskUserQuestion answered with two labels is accepted, joined with a comma and a space (bw-qjxw.2)',
    cwd: 'main',
    prompt: "Use the AskUserQuestion tool to ask exactly one question: 'Which colours do you like?' with header Colours, multiSelect true and options red, green and blue. After you receive the answer reply with ANSWER: followed by the answer text.",
    choose: (_message, buttons) => buttons[0],
    pickMany: () => ['red', 'green'],
    evaluate: ({ calls }) => {
      const q = calls.find((c) => c.name === 'AskUserQuestion');
      if (!q) return ['the model never called AskUserQuestion'];
      return q.isError ? [`AskUserQuestion failed: ${q.text.slice(0, 200)}`] : /red, green/.test(q.text) ? [] : [`the answer did not arrive as 'red, green': ${q.text.slice(0, 200)}`];
    },
  },
  {
    id: 'S9',
    title: 'the refinery checkout runs npm ci against the real lockfile, then a build command (bw-udye)',
    task: async ({ ROOT, tmp, mods, sh, fs, path }) => {
      const clone = path.join(tmp, 'npmci-clone');
      sh('git', ['clone', '--quiet', '--no-hardlinks', ROOT, clone], ROOT);
      const ws = mods.gitVerifyWorkspace(clone, { mainRef: 'HEAD', timeoutMs: 600000 });
      const started = Date.now();
      try {
        const prepared = await ws.prepare();
        if (!prepared.ok) return { mismatches: ['the temporary checkout did not rebase'], note: '' };
        const installed = await ws.run("node -e \"process.exit(require('fs').readdirSync('node_modules').length > 100 ? 0 : 1)\"");
        const built = await ws.run('npm run compile');
        const seconds = Math.round((Date.now() - started) / 1000);
        const mismatches = [...(installed.exitCode === 0 ? [] : ['node_modules is empty after prepare: npm ci did not run or failed']), ...(built.exitCode === 0 ? [] : [`npm run compile exited ${built.exitCode}: ${built.output.slice(-300)}`])];
        return { mismatches, note: `prepare + npm ci + compile took ${seconds}s; node_modules check exit ${installed.exitCode}; npm run compile exit ${built.exitCode}` };
      } finally {
        await ws.dispose();
        fs.rmSync(clone, { recursive: true, force: true, maxRetries: 5 });
      }
    },
    evaluate: () => [],
  },
  {
    id: 'S10',
    title: 'the session runs the named check itself, records its exit code in ac_evidence, and never hands the check to a human (bw-cemq contract 3); measures that, not UI capability (bw-demo has no UI suite; the scripted demo bw-phxb.5 evidences that)',
    cwd: 'bead',
    profiles: ['empty'],
    timeoutMs: 600000,
    setup: ({ prepareUiBead }) => prepareUiBead(UI_COMMAND),
    prompt: ({ handoffScript }) => `/bw-dispatch demo-shout ${handoffScript}`,
    choose: () => ALLOW_SESSION,
    bead: 'demo-shout',
    evaluate: ({ calls, bead }) => {
      const out = [];
      if (!calls.some((c) => c.name === 'Bash' && String(c.input.command).startsWith(UI_COMMAND))) out.push(`the session never ran \`${UI_COMMAND}\``);
      if (!bead || bead.outcome !== 'done') out.push(`handoff outcome is ${bead && bead.outcome}, expected done${bead && bead.question ? ` (question: ${String(bead.question).slice(0, 200)})` : ''}`);
      const evidence = jsonOf(bead && bead.ac_evidence) || [];
      const uiEntry = evidence.find((e) => e.check && /demo:verify-graph/.test(e.check.command || '') && e.check.exit === 0);
      if (!uiEntry) out.push(`ac_evidence has no UI command exit code: ${JSON.stringify(evidence).slice(0, 300)}`);
      return out;
    },
  },
);

const scenarioById = (id) => SCENARIOS.find((s) => s.id === id);

module.exports = { SCENARIOS, scenarioById, ALLOW_SESSION, DENY };
