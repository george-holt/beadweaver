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

const scenarioById = (id) => SCENARIOS.find((s) => s.id === id);

module.exports = { SCENARIOS, scenarioById, ALLOW_SESSION, DENY };
