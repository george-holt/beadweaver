'use strict';

/*
 * The explainer film's spec-driven sequence (bw-yhez, bw-kcmp; docs/drafts/explainer-spec-driven.md, script.md section 3): the one
 * request, the agent's two clarifying questions, the spec it writes, the line the user adds, and the epic /plan-epic plans
 * from the spec -- eight pieces, three of them roots, a diamond and a chain after it. Pure data and the one function that
 * creates the epic (as dale/seed.js importDale does for the old three-piece epic); spec-chat.js prints it, the take films it.
 *
 * Piece 3 (Say goodbye) is section 6's asking bead and piece 1 (Parse arguments) the bead section 7 merges; piece 8 (README) is
 * the [review] one, the end of the chain, so it never runs in the film.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { BD } = require('../../seed-bw-demo.js');
const { tempWorkspace, removeTempWorkspace } = require('../../temp-workspace.js');

const EPIC_ID = 'demo-hello';

/** What the user types into the empty session (script.md section 3, verbatim). */
const REQUEST =
  'I need to build a hello world app to illustrate the benefits of using Beadweaver. We need to start with "hello world", ' +
  'but we also need some additional features so that we can show dependencies and how work is broken down.';

/** The agent's two questions, each answered with one click; `answers` are the options picked, `left` the one a person did not. */
const QUESTIONS = [
  { header: 'Platform', question: 'Command line or web page?', multi: false, options: ['Command line', 'Web page'], answers: ['Command line'] },
  {
    header: 'Features',
    question: 'Which features beyond hello world?',
    multi: true,
    options: ['Greet by name', 'Choose a language', 'Say goodbye', 'Remember returning visitors'],
    answers: ['Greet by name', 'Choose a language', 'Say goodbye'],
  },
];

/** The line a real Claude Code question dialog prints under each option (bw-cajp: observed, claude-look.js). */
const OPTION_DESCRIPTIONS = {
  'Command line': 'A program run from the terminal.',
  'Web page': 'A page opened in a browser.',
  'Greet by name': 'Ask for the visitor\'s name and use it.',
  'Choose a language': 'Greet in the language the visitor picks.',
  'Say goodbye': 'See the visitor off when they leave.',
  'Remember returning visitors': 'Recognise people who have been here before.',
};

/** docs/spec.md as the agent writes it. Its "What done looks like" list is where the user's line goes. */
const SPEC = [
  '# Hello, visitor',
  '',
  'A command-line greeter: it says hello, greets a visitor by name and in their language, and sees them off.',
  '',
  "## Who it's for",
  '',
  'Anyone at a terminal who runs it, starting with someone running it for the first time.',
  '',
  '## What done looks like',
  '',
  '- `python hello.py` prints "Hello, world!"',
  '- `python hello.py --name Ada` prints "Hello, Ada!"',
  '- `python hello.py --name Ada --lang fr` prints "Bonjour, Ada!"',
  '- `python hello.py --bye Ada` prints "Goodbye, Ada!"',
  '- `python -m pytest` passes',
  '- `pip install .` installs a `hello` command',
  '',
  // The gaps the request never mentioned, filled in by the agent: the undifferentiated heavy lifting every CLI needs.
  '## Standards the agent added',
  '',
  '- Starts and answers in under 100 ms',
  '- `--help` lists every option; a mistyped option says what went wrong and exits with code 2',
  '- Plain text when `NO_COLOR` is set or the output is not a terminal, so screen readers and pipes get clean output',
  '- Every command has a test, run on every change',
  '- Runs on Python 3.9 and later, on Windows, macOS and Linux',
  '',
  '## Out of scope',
  '',
  '- Remembering returning visitors',
  '',
].join('\n');

/** The line the runner types at the end of "What done looks like": the user's own, which the agent's questions never asked for. */
const README_LINE = '- a README that shows every command, for someone who has never run it, checked by a person';

/** The line of SPEC after which README_LINE goes. */
const LAST_DONE_LINE = '- `pip install .` installs a `hello` command';

const EPIC = {
  id: EPIC_ID,
  title: 'Hello, visitor',
  description:
    'Customer value: someone at a terminal is greeted, by name and in their language if they give them, and seen off; a first-time user can learn every command from the README.\n\n' +
    'Untracked paths: none.\n\n' +
    'A command-line greeter, planned from docs/spec.md: argument parsing, greetings in three languages, a name, a goodbye, tests, packaging and a README.',
};

/*
 * Eight pieces: three roots (1 Parse arguments, 2 Greetings by language, 3 Say goodbye), a diamond (1 -> 4 and 1 -> 5, then
 * 4 -> 6 and 5 -> 6) and the chain after it (6 -> 7 -> 8). Three pieces start on Sling epic, five wait (bw-kcmp).
 */
const CHILDREN = [
  {
    id: `${EPIC_ID}.1`,
    title: 'Parse arguments',
    description: 'hello.py reads --name, --lang and --bye with argparse and prints "Hello, world!" with none. Touches hello.py only.',
    criteria: ['`python hello.py` prints "Hello, world!"', '`--name`, `--lang` and `--bye` are accepted'],
  },
  {
    id: `${EPIC_ID}.2`,
    title: 'Greetings by language',
    description: 'greetings.py maps en, fr and es to a greeting. Touches greetings.py only.',
    criteria: ['`greeting("fr")` returns "Bonjour"', 'an unknown language falls back to "Hello"'],
  },
  {
    id: `${EPIC_ID}.3`,
    title: 'Say goodbye',
    description: 'farewell.py has farewell(name) returning "Goodbye, <name>!". Touches farewell.py only.',
    criteria: ['`farewell(name)` returns "Goodbye, <name>!"', 'an empty name returns "Goodbye!"'],
  },
  {
    id: `${EPIC_ID}.4`,
    title: 'Greet by name',
    description: 'hello.py greets the visitor given with --name. Touches hello.py.',
    criteria: ['`python hello.py --name Ada` prints "Hello, Ada!"', 'with no --name it still prints "Hello, world!"'],
    after: [`${EPIC_ID}.1`],
  },
  {
    id: `${EPIC_ID}.5`,
    title: 'Choose a language',
    description: 'hello.py takes --lang and greets in that language, using greetings.py. Touches hello.py.',
    criteria: ['`python hello.py --name Ada --lang fr` prints "Bonjour, Ada!"', 'an unknown --lang falls back to English'],
    after: [`${EPIC_ID}.1`, `${EPIC_ID}.2`],
  },
  {
    id: `${EPIC_ID}.6`,
    title: 'Tests for every command',
    description: 'test_hello.py runs each command, goodbye included, and checks its output. Touches test_hello.py only.',
    criteria: ['`python -m pytest` passes', 'every flag has a test'],
    after: [`${EPIC_ID}.3`, `${EPIC_ID}.4`, `${EPIC_ID}.5`],
  },
  {
    id: `${EPIC_ID}.7`,
    title: 'Package it',
    description: 'pyproject.toml installs a hello command. Touches pyproject.toml only.',
    criteria: ['`pip install .` installs a `hello` command', '`hello --name Ada` prints "Hello, Ada!"'],
    after: [`${EPIC_ID}.6`],
  },
  {
    id: `${EPIC_ID}.8`,
    title: 'README shows every command',
    // The bead the film opens on "This is State": what its building agent is told, and nothing from the chat.
    description:
      'README.md shows each command and how to install it, for someone who has never run it. Touches README.md only.\n\n' +
      'From the spec, the user\'s own line: "a README that shows every command, for someone who has never run it, checked by a person".',
    // The [review] criterion comes first, as the bead panel and the decision screen list it (the user's line is its source).
    criteria: [
      '[review] someone who has never run it can follow it',
      'each command in it runs as shown',
      'install comes first, in one command',
      'it shows --help and what a mistyped option prints',
    ],
    design:
      'One page, top to bottom: install, then each command with the line to type and what it prints, then --help. ' +
      'The commands are copied from test_hello.py, so the README cannot drift from what runs.',
    notes: 'Last in the chain: it documents what pieces 1 to 7 build. A person checks it because only a reader can say it is clear.',
    after: [`${EPIC_ID}.7`],
  },
];

const acceptance = (c) => c.criteria.map((t, i) => `${i + 1}. ${t}`).join('\n');

/** The edges /plan-epic prints on its `Blocks:` line, by piece number: `1 → 4; 1 → 5; 2 → 5; 3 → 6; ...`. */
function blocksLine() {
  const n = (id) => Number(id.split('.').pop());
  return CHILDREN.flatMap((c) => (c.after ?? []).map((a) => [n(a), n(c.id)]))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
    .map(([from, to]) => `${from} → ${to}`)
    .join('; ');
}

/** The plan as /plan-epic prints it (`.claude/commands/plan-epic.md:206-211`): the epic with its Customer value, each piece with its criteria, the edges, the one question. */
function planText() {
  const [value] = EPIC.description.split('\n\n');
  return [
    `Epic: ${EPIC.title}`,
    `  ${value}`,
    '',
    ...CHILDREN.flatMap((c, i) => [`${i + 1}. ${c.title}`, ...c.criteria.map((t) => `   - ${t}`)]),
    '',
    `Blocks: ${blocksLine()}`,
    '',
    `Create the epic and these ${CHILDREN.length} beads? (yes / no)`,
    '',
  ].join('\n');
}

const bd = (cwd, ...args) => execFileSync(BD, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

/** Deletes every bead in `dir`. */
function clearBeads(dir) {
  const existing = JSON.parse(bd(dir, 'list', '--all', '--json', '--limit', '0')).map((b) => b.id);
  if (existing.length) bd(dir, 'delete', ...existing, '--cascade', '--force');
  // bd's passive export lags the delete, so the fixture's rows could still sit in issues.jsonl when the extension starts; its
  // store-empty guard (storageProfile.ts checkNotEmpty) then refuses the take. The store is empty, so the export is too (bw-txry).
  const exported = path.join(dir, '.beads', 'issues.jsonl');
  if (fs.existsSync(exported)) fs.writeFileSync(exported, '');
}

/** The epic and its eight open children as `bd import` rows: a piece's design and notes go in when it has them. */
function epicRows() {
  return [
    { id: EPIC.id, title: EPIC.title, description: EPIC.description, issue_type: 'epic', priority: 2, status: 'open', dependencies: [] },
    ...CHILDREN.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      acceptance_criteria: acceptance(c),
      ...(c.design ? { design: c.design } : {}),
      ...(c.notes ? { notes: c.notes } : {}),
      issue_type: 'task',
      priority: 2,
      status: 'open',
      dependencies: [
        { issue_id: c.id, depends_on_id: EPIC.id, type: 'parent-child' },
        ...(c.after ?? []).map((a) => ({ issue_id: c.id, depends_on_id: a, type: 'blocks' })),
      ],
    })),
  ];
}

/** Creates the epic and its eight open children in `dir`, in one `bd import` (as dale/seed.js importDale). Returns `{ epic, children }`. */
function importEpic(dir) {
  const rows = epicRows();
  const file = path.join(tempWorkspace('bw-spec-seed-'), 'spec.jsonl');
  fs.writeFileSync(file, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  try {
    bd(dir, 'import', file);
  } finally {
    removeTempWorkspace(path.dirname(file));
  }
  return { epic: EPIC.id, children: CHILDREN.map((c) => c.id) };
}

/** The spec with the user's line added after the last "done" line. */
function specWithReadmeLine(spec = SPEC) {
  if (!spec.includes(LAST_DONE_LINE)) throw new Error('the spec has no last "What done looks like" line to add to');
  return spec.replace(LAST_DONE_LINE, `${LAST_DONE_LINE}\n${README_LINE}`);
}

module.exports = {
  EPIC_ID, EPIC, CHILDREN, REQUEST, QUESTIONS, OPTION_DESCRIPTIONS, SPEC, README_LINE, LAST_DONE_LINE,
  acceptance, blocksLine, planText, clearBeads, epicRows, importEpic, specWithReadmeLine,
};
