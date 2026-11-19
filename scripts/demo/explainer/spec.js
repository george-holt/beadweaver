'use strict';

/*
 * The explainer film's spec-driven sequence (bw-yhez; docs/drafts/explainer-spec-driven.md, script.md section 3): the one
 * request, the agent's two clarifying questions, the spec it writes, the line the user adds, and the epic /plan-epic plans
 * from the spec -- four pieces, blocks 1 -> 2, 2 -> 4, 3 -> 4. Pure data and the one function that creates the epic (as
 * dale/seed.js importDale does for the old three-piece epic); spec-chat.js prints it, the take films it.
 *
 * Piece 3 (Say goodbye) is section 6's asking bead and piece 1 (Say hello) the bead section 7 merges; piece 4 (README) is
 * the [review] one, waiting on 2 and 3, so it never runs in the film.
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
    options: ['Greet by name', 'Say goodbye', 'Remember returning visitors'],
    answers: ['Greet by name', 'Say goodbye'],
  },
];

/** docs/spec.md as the agent writes it. Its "What done looks like" list is where the user's line goes. */
const SPEC = [
  '# Hello, visitor',
  '',
  'A command-line greeter: it says hello, greets a visitor by name, and sees them off.',
  '',
  "## Who it's for",
  '',
  'Anyone at a terminal who runs it, starting with someone running it for the first time.',
  '',
  '## What done looks like',
  '',
  '- `python hello.py` prints "Hello, world!"',
  '- `python hello.py --name Ada` prints "Hello, Ada!"',
  '- `python hello.py --bye Ada` prints "Goodbye, Ada!"',
  '',
  '## Out of scope',
  '',
  '- Remembering returning visitors',
  '',
].join('\n');

/** The line the runner types at the end of "What done looks like": the user's own, which the agent's questions never asked for. */
const README_LINE = '- a README that shows all three, for someone who has never run it, checked by a person';

/** The line of SPEC after which README_LINE goes. */
const LAST_DONE_LINE = '- `python hello.py --bye Ada` prints "Goodbye, Ada!"';

const EPIC = {
  id: EPIC_ID,
  title: 'Hello, visitor',
  description:
    'Customer value: someone at a terminal is greeted, by name if they give one, and seen off; a first-time user can learn all three from the README.\n\n' +
    'Untracked paths: none.\n\n' +
    'A command-line greeter, planned from docs/spec.md: hello, a name, a goodbye, and a README that shows all three.',
};

const CHILDREN = [
  {
    id: `${EPIC_ID}.1`,
    title: 'Say hello',
    description: 'hello.py prints "Hello, world!". Touches hello.py only.',
    criteria: ['`python hello.py` prints "Hello, world!"'],
  },
  {
    id: `${EPIC_ID}.2`,
    title: 'Greet by name',
    description: 'hello.py takes --name and greets that visitor. Touches hello.py.',
    criteria: ['`python hello.py --name Ada` prints "Hello, Ada!"', 'with no --name it still prints "Hello, world!"'],
    after: [`${EPIC_ID}.1`],
  },
  {
    id: `${EPIC_ID}.3`,
    title: 'Say goodbye',
    description: 'farewell.py has farewell(name) returning "Goodbye, <name>!", and hello.py takes --bye. Touches farewell.py and hello.py.',
    criteria: ['`farewell(name)` returns "Goodbye, <name>!"', '`python hello.py --bye Ada` uses it'],
  },
  {
    id: `${EPIC_ID}.4`,
    title: 'README shows all three',
    description: 'README.md shows hello, a name and goodbye, for someone who has never run it. Touches README.md only.',
    // The [review] criterion comes first, as the bead panel and the decision screen list it (the user's line is its source).
    criteria: ['[review] someone who has never run it can follow it', 'each command in it runs as shown'],
    after: [`${EPIC_ID}.2`, `${EPIC_ID}.3`],
  },
];

const acceptance = (c) => c.criteria.map((t, i) => `${i + 1}. ${t}`).join('\n');

/** The edges /plan-epic prints on its `Blocks:` line, by piece number: `1 → 2; 2 → 4; 3 → 4`. */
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
}

/** Creates the epic and its four open children in `dir`, in one `bd import` (as dale/seed.js importDale). Returns `{ epic, children }`. */
function importEpic(dir) {
  const rows = [
    { id: EPIC.id, title: EPIC.title, description: EPIC.description, issue_type: 'epic', priority: 2, status: 'open', dependencies: [] },
    ...CHILDREN.map((c) => ({
      id: c.id,
      title: c.title,
      description: c.description,
      acceptance_criteria: acceptance(c),
      issue_type: 'task',
      priority: 2,
      status: 'open',
      dependencies: [
        { issue_id: c.id, depends_on_id: EPIC.id, type: 'parent-child' },
        ...(c.after ?? []).map((a) => ({ issue_id: c.id, depends_on_id: a, type: 'blocks' })),
      ],
    })),
  ];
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
  EPIC_ID, EPIC, CHILDREN, REQUEST, QUESTIONS, SPEC, README_LINE, LAST_DONE_LINE,
  acceptance, blocksLine, planText, clearBeads, importEpic, specWithReadmeLine,
};
