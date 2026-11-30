'use strict';
// The "complex" bw-demo scenario (bw-hywc): a large dependency graph for exercising the graph,
// epic and queue views. Shapes are modelled on the machineTranslate beads in jastudy (908 beads:
// blocks chains up to 11 deep, ~190 cross-epic blocks edges beside ~220 within-epic ones, epics
// of 16-52 children, discovered-from/related links). The content is fiction around the greet app
// — these beads are structure fixtures, not work to dispatch (the basic scenario is for that).
//
// complexScenario() -> { beads, deps }
//   beads: { id, title, type, epic?, status?, priority, labels?, metadata?, acceptance? }  (status default open)
//   deps:  { id, on, type }  — `id` depends on `on`: for 'blocks', `on` must finish first.
// Parent/child is the `epic` field, not a dep entry.

const P = 'demo-';

// Executable acceptance criteria (bw-bgsv): each names a command, a function result or a file in the
// greet app, so an agent can run it. `add` throws for a bead with neither an entry here, an explicit
// `acceptance`, nor `noAc` — there is no "<title> is done" fallback. Written as lists; `add` numbers them.
const CRITERIA = {
  eng1: ['greet.py defines a `Greeting` dataclass with `name` and `template` fields', '`python -c "import greet; greet.Greeting(\'Ada\', \'Hello, {name}!\')"` exits 0'],
  eng2: ['`render(Greeting("Ada", "Hi, {name}!")) == "Hi, Ada!"`', 'rendering a template with an unknown placeholder raises `KeyError`'],
  eng3: ['`normalise("  ada LOVELACE ") == "Ada Lovelace"`', '`normalise("") == ""`'],
  eng4: ['`honorific("Ada", "Dr") == "Dr Ada"`', '`honorific("Ada", None) == "Ada"`'],
  eng5: ['`greeting_for(9) == "Good morning"` and `greeting_for(20) == "Good evening"`', '`greeting_for(25)` raises ValueError'],
  eng6: ['calling `greet("Ada")` twice renders the template once (a counter on `render` reads 1)', '`clear_cache()` makes the next call render again'],
  eng7: ['`python bench_greet.py` exits 0 and prints a line "greet: <n> us/call"', 'bench_greet.py is the only new file'],
  eng8: ['`grep -n "def greet_legacy" greet.py` finds nothing', '`python -m pytest` passes with no use of `greet_legacy`'],
  i18n1: ['locales/en.json exists and maps "hello" to "Hello, {name}!"', '`load_catalog("en")["hello"] == "Hello, {name}!"`'],
  i18n2: ['`detect_locale({"LANG": "fr_FR.UTF-8"}) == "fr"`', '`detect_locale({}) == "en"`'],
  i18n3: ['`plural("file", 1) == "1 file"` and `plural("file", 2) == "2 files"`', '`gendered("Ada", "f")` returns the feminine form from the catalog'],
  i18n4: ['`render_rtl("שלום")` wraps the text in U+202B ... U+202C', '`render_rtl("hello") == "hello"`'],
  i18n5: ['`python tools/review_translations.py locales/fr.json` exits 0 when every key has a value', '`python tools/review_translations.py` exits 1 and names the key when a value is empty'],
  i18n6: ['`resolve("fr-CA")` tries fr-CA, then fr, then en, in that order', '`resolve("xx") == ["xx", "en"]`'],
  i18n7: ['locales/ holds en.json, fr.json and de.json', '`python -m pytest test_locales.py` passes'],
  cli1: ['`python greet.py Ada` prints `Hello, Ada!`', '`python greet.py` with no name exits 2 and prints usage'],
  cli2: ['`python greet.py --shout Ada` prints `HELLO, ADA!`', '`python greet.py Ada` still prints `Hello, Ada!`'],
  cli3: ['`python greet.py --lang fr Ada` prints `Bonjour, Ada !`', '`python greet.py --lang xx Ada` exits 2 with "unknown language"'],
  cli4: ['`python greet.py --color Ada` wraps the greeting in ANSI escape codes', 'with `NO_COLOR=1` the output of `python greet.py --color Ada` has no escape codes'],
  cli5: ['`python greet.py --completions bash` prints a script containing `--shout` and `--lang`', 'the script passes `bash -n`'],
  doc1: ['docs/api.md exists and has a heading for every public function in greet.py', '`python tools/check_docs.py` exits 0'],
  doc2: ['docs/localisation.md exists and names every file in locales/', 'it shows `python greet.py --lang fr Ada` and its output'],
  doc3: ['`man ./greet.1` renders with no warnings', 'greet.1 documents `--shout` and `--lang`'],
  doc4: ['docs/migration.md shows `greet_legacy("Ada")` beside its replacement `greet("Ada")`', 'every code block in it runs with `python -c`'],
  doc6: ['`python tools/build_docs.py` exits 0 and writes site/index.html', 'site/ contains a page for each file in docs/'],
  obs1: ['`greet.py --verbose Ada` writes one JSON log line to stderr with keys "event" and "name"', '`python greet.py Ada` without `--verbose` leaves stderr empty'],
  obs2: ['`metrics.snapshot()["greetings_total"]` increases by 1 per `greet()` call', '`python greet.py --metrics` prints the snapshot as JSON'],
  obs3: ['`latency_ms("Ada")` returns a positive float', 'the trace line in stderr includes `latency_ms=`'],
  obs4: ['`python tools/dashboard.py` writes dashboard.html containing "greetings_total"', '`python tools/dashboard.py` exits 0 with no metrics recorded'],
  obs5: ['alerts.json defines a `latency_ms` threshold', '`python tools/check_alerts.py` exits 1 when the snapshot exceeds it, 0 otherwise'],
  obs6: ['`python -m pytest test_regression.py` passes', 'it covers `render`, `normalise` and `greeting_for`'],
  trace1: ['`new_trace_id()` returns 32 lowercase hex characters', '`new_trace_id() != new_trace_id()`'],
  trace1a: ['`python greet.py --trace Ada` prints a header line `trace-id: <32 hex>`', 'the same id appears in the `--verbose` log line'],
  trace1b: ['every log line from one run carries the same `trace_id` field', '`python -m pytest test_trace.py` passes'],
  trace2: ['`python greet.py --export-traces out.json Ada` writes out.json', 'out.json parses and holds one span per greeting'],
  bug1: ['`greet("")` raises ValueError("name must not be empty")', '`python greet.py ""` exits 2 with that message'],
  bug2: ['after `greet("Ada")` then a changed template, the next call returns the new text', 'a regression test in test_greet.py fails before the fix'],
  spike1: ['docs/spikes/icu.md exists and ends with a recommendation line starting "Recommend:"'],
  spike2: ['`python bench_greet.py` prints a us/call figure for the LRU cache and for the dict cache', 'docs/spikes/lru.md states which is faster'],
  bug3: ['`greet("   ")` raises ValueError', 'a test in test_greet.py covers the blank name'],
  plug1: ['docs/plugin-api.md defines `register(name, fn)` and the hook names', '`python -c "import plugins"` exits 0'],
  plug2: ['`load_plugins("plugins.d")` returns the registered plugins in file-name order', 'a plugin that raises on import is skipped with a `warnings.warn` call'],
  plug3: ['a plugin calling `open("/etc/passwd")` raises PermissionError', '`python -m pytest test_sandbox.py` passes'],
  plug4: ['plugins.d/shout_plugin.py registers a hook that upper-cases the greeting', '`python greet.py Ada` prints `HELLO, ADA!` with it installed'],
  plug5: ['docs/plugin-guide.md exists', 'its example plugin runs under `python -m pytest`'],
  plug6: ['`python tools/registry.py list` prints one line per installed plugin', '`python tools/registry.py list` exits 0 with none installed'],
};
// REL ladder steps: the command each one runs, and the file or result it produces.
const REL_CRITERIA = [
  ['`git branch --list "release/*"` prints one branch', 'feature work is rejected by `python tools/check_freeze.py` (exit 1)'],
  ['`greet.py` has `__version__ = "1.1.0"`', '`python greet.py --version` prints `1.1.0`'],
  ['CHANGELOG.md has a `## 1.1.0` heading', 'CHANGELOG.md lists `--shout` and `--lang`'],
  ['`python -m pytest test_greet.py` exits 0', '`python -m pytest test_greet.py -rs` reports no skipped tests'],
  ['`python -m pytest test_integration.py` exits 0', 'it runs `python greet.py --shout Ada` as a subprocess'],
  ['`python -m ruff check .` exits 0', '`python -m mypy greet.py` exits 0'],
  ['`python -m build --sdist` writes dist/greet-1.1.0.tar.gz', 'the archive contains greet.py and locales/en.json'],
  ['`python -m build --wheel` writes dist/greet-1.1.0-py3-none-any.whl', 'the wheel lists locales/en.json'],
  ['`pip install dist/*.whl` into a fresh venv exits 0', '`greet Ada` in that venv prints `Hello, Ada!`'],
  ['dist/SHA256SUMS lists every file in dist/', '`sha256sum -c dist/SHA256SUMS` exits 0'],
  ['dist/sbom.json parses as JSON', 'dist/sbom.json lists every dependency in pyproject.toml'],
  ['`python tools/review_translations.py locales/fr.json` exits 0', 'the same for locales/de.json'],
  ['`python tools/build_docs.py` exits 0', 'site/index.html exists'],
  ['`twine upload --repository testpypi dist/*` exits 0', '`pip index versions greet --index-url <test index>` lists 1.1.0'],
  ['`pip install --index-url <test index> greet==1.1.0` exits 0', '`greet --version` prints `1.1.0`'],
  ['`python tools/matrix.py` exits 0', '`python tools/matrix.py` prints a pass line for each of `3.10`, `3.11` and `3.12`'],
  ['`python -m pip_audit` exits 0', '`python -m pip_audit` reports no finding of severity `high` or above'],
  ['`python bench_greet.py` is within 10% of the figure in bench-baseline.txt', '`python tools/check_perf.py` exits 0'],
  ['RELEASE_NOTES.md exists', 'it mentions every changelog entry for 1.1.0'],
  ['`git tag --list v1.1.0` prints v1.1.0', '`git show v1.1.0` shows the version-bump commit'],
  ['`twine upload dist/*` exits 0', '`pip index versions greet` lists 1.1.0'],
  ['`pip install greet==1.1.0` in a fresh venv exits 0', '`greet Ada` prints `Hello, Ada!`'],
  ['docs/announcement.md exists and links the release notes', '`python tools/check_links.py docs/announcement.md` exits 0'],
  ['docs/retro.md exists with the headings "Went well", "Went badly" and "Actions"', '`python tools/check_docs.py` exits 0'],
];

function complexScenario() {
  const beads = [];
  const deps = [];
  const epic = (key, title, o = {}) =>
    beads.push({ id: P + key, title, type: 'epic', epic: o.parent ? P + o.parent : undefined, priority: '1', labels: o.labels, description: o.description });
  const numbered = (list) => list.map((c, i) => `${i + 1}. ${c}`).join('\n');
  const criteriaFor = (key, title) => {
    const rel = /^rel(\d\d)$/.exec(key);
    const list = rel ? REL_CRITERIA[Number(rel[1]) - 1] : CRITERIA[key];
    if (!list) throw new Error(`seed-bw-demo-complex: ${key} (${title}) has no executable acceptance criteria`);
    return numbered(list);
  };
  const add = (key, epicKey, title, o = {}) =>
    beads.push({ id: P + key, title, type: o.type || 'task', epic: epicKey ? P + epicKey : undefined, status: o.status, priority: o.priority || '2', labels: o.labels, metadata: o.metadata, description: o.description, files: o.files, acceptance: o.noAc ? undefined : o.acceptance || criteriaFor(key, title) });
  const blocks = (key, ...onKeys) => onKeys.forEach((k) => deps.push({ id: P + key, on: P + k, type: 'blocks' }));
  const link = (type, key, onKey) => deps.push({ id: P + key, on: P + onKey, type });

  // ---- Epics and the dependencies between them: ENG -> I18N, DOC -> REL (a diamond), CLI -> REL.
  epic('eng', 'Greeting engine');
  epic('i18n', 'Localisation');
  epic('cli', 'CLI polish');
  epic('doc', 'Documentation');
  epic('rel', 'Release ladder');
  epic('obs', 'Observability');
  blocks('i18n', 'eng');
  blocks('doc', 'eng');
  blocks('rel', 'i18n', 'cli', 'doc'); // fan-in: three epics gate the release

  // ---- ENG: fan-out from eng1, fan-in at eng5, then a tail.
  add('eng1', 'eng', 'Define the greeting data model', { status: 'closed' });
  add('eng2', 'eng', 'Template renderer', { status: 'closed' });
  add('eng3', 'eng', 'Name normalisation', { status: 'in_progress' });
  // bw-eptd.3: Waiting on you, its session's question (dispatch-waiting + waiting_reason; dispatch-needs-input is gone).
  add('eng4', 'eng', 'Honorific rules', { labels: ['dispatch-waiting'], metadata: { waiting_reason: 'question' } });
  add('eng5', 'eng', 'Time-of-day greetings');
  add('eng6', 'eng', 'Greeting cache');
  add('eng7', 'eng', 'Profile greeting benchmarks'); // free-standing, ready
  add('eng8', 'eng', 'Remove the legacy greet() shim');
  blocks('eng2', 'eng1'); blocks('eng3', 'eng1'); blocks('eng4', 'eng1');
  blocks('eng5', 'eng3', 'eng4');
  blocks('eng6', 'eng5');
  blocks('eng8', 'eng6');

  // ---- I18N: children lean on ENG children (cross-epic), one is a join of two epics.
  add('i18n1', 'i18n', 'Message catalog format');
  add('i18n2', 'i18n', 'Locale detection');
  add('i18n3', 'i18n', 'Plural and gender forms');
  add('i18n4', 'i18n', 'Right-to-left rendering');
  add('i18n5', 'i18n', 'Translation review workflow');
  add('i18n6', 'i18n', 'Locale fallback chain');
  add('i18n7', 'i18n', 'Ship the locale packs');
  blocks('i18n1', 'eng2');
  blocks('i18n2', 'i18n1');
  blocks('i18n3', 'i18n2', 'eng4'); // join: i18n + eng
  blocks('i18n4', 'i18n2');
  blocks('i18n5', 'i18n3');
  blocks('i18n6', 'i18n2', 'eng5');
  blocks('i18n7', 'i18n4', 'i18n5', 'i18n6');

  // ---- CLI: a closed head, a draft, a deferred bead with no acceptance criteria, a cross-epic join.
  add('cli1', 'cli', 'Argument parser rewrite', { status: 'closed' });
  add('cli2', 'cli', 'The --shout flag');
  add('cli3', 'cli', 'The --lang flag');
  add('cli4', 'cli', 'Colour output', { labels: ['draft'] });
  add('cli5', 'cli', 'Shell completions');
  add('cli6', 'cli', 'Interactive mode', { status: 'deferred', noAc: true });
  blocks('cli2', 'cli1'); blocks('cli3', 'cli1', 'i18n1'); blocks('cli4', 'cli1');
  blocks('cli5', 'cli2', 'cli3');

  // ---- DOC.
  add('doc1', 'doc', 'API reference');
  add('doc2', 'doc', 'Localisation guide');
  add('doc3', 'doc', 'CLI man page');
  add('doc4', 'doc', 'Migration guide');
  add('doc5', 'doc', 'Contributor guide', { noAc: true }); // ready, but flagged: no acceptance criteria
  add('doc6', 'doc', 'Build the docs site');
  blocks('doc1', 'eng1'); blocks('doc2', 'i18n3'); blocks('doc3', 'cli5'); blocks('doc4', 'eng8');
  blocks('doc6', 'doc1', 'doc2', 'doc3', 'doc4');

  // ---- REL: the 24-step ladder, 1 <- 2 <- ... <- 24; steps 1-6 done, 7 is the live frontier.
  const steps = [
    'Freeze the feature branch', 'Bump the version', 'Update the changelog', 'Run unit tests',
    'Run integration tests', 'Lint and type-check', 'Build the sdist', 'Build the wheel',
    'Smoke-test the wheel', 'Sign the artifacts', 'Generate the SBOM', 'Verify the locale packs',
    'Build the docs', 'Stage to the test index', 'Install from the test index', 'Run the platform matrix',
    'Security scan', 'Performance regression check', 'Write the release notes', 'Tag the release',
    'Publish to the index', 'Verify the published install', 'Announce the release', 'Post-release retro',
  ];
  steps.forEach((title, i) => {
    const n = String(i + 1).padStart(2, '0');
    add('rel' + n, 'rel', title, { status: i < 6 ? 'closed' : undefined });
    if (i > 0) blocks('rel' + n, 'rel' + String(i).padStart(2, '0'));
  });
  blocks('rel12', 'i18n7'); // the ladder reaches into other epics
  blocks('rel13', 'doc6');
  blocks('rel18', 'eng7');

  // ---- OBS: an epic with no epic-level dependencies — a plain, mostly ready, small graph.
  add('obs1', 'obs', 'Structured logging');
  add('obs2', 'obs', 'Greeting metrics');
  add('obs3', 'obs', 'Trace greeting latency');
  add('obs4', 'obs', 'Dashboard');
  add('obs5', 'obs', 'Alert thresholds');
  blocks('obs2', 'obs1'); blocks('obs3', 'obs1'); blocks('obs4', 'obs2', 'obs3'); blocks('obs5', 'obs4');
  link('related', 'obs3', 'eng7');

  // ---- No epic: found-along-the-way beads and non-blocking links.
  add('bug1', null, 'Crash on an empty name', { type: 'bug', priority: '0' });
  add('bug2', null, 'Greeting cache returns a stale entry', { type: 'bug' });
  add('spike1', null, 'Evaluate the ICU message format', { type: 'spike', status: 'closed' });
  link('discovered-from', 'bug1', 'eng3');
  link('discovered-from', 'bug2', 'eng5');
  blocks('bug2', 'eng6');
  link('related', 'spike1', 'i18n1');

  // ---- Every other dependency type bd has, wired between the beads above. Of these only
  // `blocks` and `conditional-blocks` keep a bead out of `bd ready`; the rest are information.
  link('conditional-blocks', 'rel22', 'eng7'); // blocks only while eng7 is unresolved
  link('waits-for', 'i18n7', 'obs4'); // soft: does not hold i18n7 back
  link('tracks', 'obs', 'rel'); // an epic following another epic's progress
  link('caused-by', 'bug1', 'eng2');
  link('caused-by', 'bug2', 'eng4');
  add('obs6', 'obs', 'Greeting regression suite');
  link('validates', 'obs6', 'eng5'); // tests that vouch for a feature, without gating it
  link('until', 'cli6', 'cli5'); // deferred until cli5 is done
  link('relates-to', 'doc1', 'obs1');
  add('spike2', null, 'Rewrite the greeting cache around an LRU', { type: 'spike' });
  link('supersedes', 'spike2', 'eng6');
  add('bug3', null, 'Greeting crashes on a blank name', { type: 'bug', status: 'closed' });
  link('duplicates', 'bug3', 'bug1');

  // ---- Nesting: an epic inside an epic, and subtasks under a task (as machineTranslate's ho7.17 does).
  epic('trace', 'Request tracing', { parent: 'obs' });
  add('trace1', 'trace', 'Propagate trace ids');
  add('trace1a', 'trace1', 'Trace id in the greeting header');
  add('trace1b', 'trace1', 'Trace id in log lines');
  add('trace2', 'trace', 'Sample and export traces');
  blocks('trace2', 'trace1');

  // ---- Ready to sling: real, small deliverables in the greet app, one new module + test file
  // each, so a dispatched session visibly writes code and the beads never contend for a file.
  // The epic is unblocked, so none of this inherits a block.
  epic('play', 'Greeting toys (ready to sling)', { description: 'Small, independent additions to the greet app. Each bead creates one new module and its test file, runs under pytest, and can be dispatched at once; the word-count beads form a chain that unblocks as each merges.' });
  const toy = (key, title, module, spec, criteria, o = {}) =>
    add(key, 'play', title, {
      files: [`${module}.py`, `test_${module}.py`],
      priority: o.priority || '2',
      description: `${spec}\n\nCreate ${module}.py and test_${module}.py (pytest, like test_greet.py). Touch no other file.${o.extra || ''}`,
      acceptance: criteria.map((c, i) => `${i + 1}. ${c}`).join('\n') + `\n${criteria.length + 1}. \`python -m pytest\` passes`,
    });
  toy('play1', 'Add a wave() greeting', 'wave', 'wave(name) returns a waving greeting.', ['wave("Ada") == "*waves* Hello, Ada!"', 'wave("") raises ValueError'], { priority: '1' });
  toy('play2', 'Translate text to Morse code', 'morse', 'to_morse(text) converts letters and digits to Morse.', ['to_morse("SOS") == "... --- ..."', 'words are separated by " / "', 'unknown characters raise ValueError']);
  toy('play3', 'Add a ROT13 cipher', 'rot13', 'rot13(text) rotates letters by 13 places, leaving everything else alone.', ['rot13("Hello") == "Uryyb"', 'rot13(rot13(s)) == s for any string'], { priority: '1' });
  toy('play4', 'Translate text to Pig Latin', 'pig_latin', 'pig_latin(text) translates each word.', ['pig_latin("hello world") == "ellohay orldway"', 'a word starting with a vowel gets "way" appended', 'punctuation stays at the end of its word']);
  toy('play5', 'Convert numbers to Roman numerals', 'roman', 'to_roman(n) for 1..3999.', ['to_roman(1994) == "MCMXCIV"', 'to_roman(4) == "IV"', '0 and 4000 raise ValueError'], { priority: '3' });
  toy('play6', 'Add FizzBuzz', 'fizz', 'fizzbuzz(n) returns the list for 1..n.', ['fizzbuzz(15)[-1] == "FizzBuzz"', 'fizzbuzz(5) == ["1", "2", "Fizz", "4", "Buzz"]']);
  toy('play7', 'Build acronyms from phrases', 'acronym', 'acronym(phrase) upper-cases the first letter of each word.', ['acronym("Portable Network Graphics") == "PNG"', 'hyphens split words: acronym("Self-contained") == "SC"'], { priority: '3' });
  toy('play8', 'Detect palindromes', 'palindrome', 'is_palindrome(text) ignores case, spaces and punctuation.', ['is_palindrome("A man, a plan, a canal: Panama") is True', 'is_palindrome("beads") is False']);
  toy('play9', 'Count the words in a text', 'wordcount', 'count_words(text) returns a dict of lower-cased word -> count.', ['count_words("a b a") == {"a": 2, "b": 1}', 'punctuation is not part of a word'], { priority: '1' });
  toy('play10', 'Rank the most frequent words', 'wordfreq', 'top_words(text, n) returns the n most frequent (word, count) pairs, highest first, ties alphabetical. Uses count_words from wordcount.py, which must already exist.', ['top_words("a b a c", 1) == [("a", 2)]', 'ties are broken alphabetically']);
  toy('play11', 'Format a word-frequency report', 'report', 'format_report(text, n) renders top_words as lines of "word  count". Uses wordfreq.py.', ['the first line is the most frequent word', 'columns are aligned']);
  toy('play12', 'Add a word-count command line', 'wc_cli', 'wc_cli.py is a CLI: `python wc_cli.py FILE [N]` prints format_report for the file. Uses report.py.', ['`python wc_cli.py FILE` prints the report', 'a missing file exits non-zero with a message']);
  blocks('play10', 'play9'); blocks('play11', 'play10'); blocks('play12', 'play11');
  toy('play13', 'Add a mascot to the greeting', 'mascot', 'mascot() returns a greeting mascot. Which mascot (and its name) is the owner\'s call and is NOT specified here: a session should ask rather than invent one.', ['the owner has chosen the mascot', 'mascot() returns it'], { priority: '2' });
  add('play14', 'play', 'Tidy the comments in greet.py', { noAc: true, description: 'Comments in greet.py could be clearer. (Ready, but flagged: no acceptance criteria.)' });

  // ---- Ready for planning (nothing here is dispatchable).
  // (a) An epic still labelled `draft`. No shipped command makes drafts since bw-pyyk, and the state and Drafts view are
  //     gone (bw-qktp); the fixture keeps the label so it exercises the migration: a leftover `draft` label is held as a
  //     gate label, cleared by removing the label.
  const D = ['draft'];
  epic('plugin', 'Plugin system', { labels: D, description: 'Let third parties extend greet with plugins. Left over from a planning session; remove the draft label to release it to the dispatcher.' });
  add('plug1', 'plugin', 'Design the plugin API', { labels: D });
  add('plug2', 'plugin', 'Plugin loader', { labels: D });
  add('plug3', 'plugin', 'Plugin sandboxing', { labels: D });
  add('plug4', 'plugin', 'Sample plugin', { labels: D });
  add('plug5', 'plugin', 'Plugin author guide', { labels: D });
  add('plug6', 'plugin', 'Plugin registry', { labels: D });
  blocks('plug2', 'plug1'); blocks('plug3', 'plug2'); blocks('plug4', 'plug2'); blocks('plug5', 'plug3', 'plug4'); blocks('plug6', 'plug3');
  // (b) Epics with a goal but no children yet: run /plan-epic on them.
  epic('a11y', 'Accessibility', { description: 'Make greet usable with a screen reader and without colour: audit output, add plain-text mode, document it. No children yet; plan this epic.' });
  epic('telem', 'Opt-in usage telemetry', { description: 'Anonymous, opt-in counters for which flags are used. Needs a privacy review before any code. No children yet; plan this epic.' });
  // (c) Beads that need a design or a decision before they can be sent anywhere.
  add('idea1', null, 'Voice greetings (text-to-speech)', { type: 'spike', labels: ['needs-design'], noAc: true, description: 'Could greet speak its greeting? Needs a design: engine, platforms, cost.' });
  add('idea2', null, 'Where should greeting history live: a file or sqlite?', { type: 'feature', labels: ['needs-decision'], noAc: true, description: 'Remembering past greetings needs a storage decision first.' });
  add('dec1', null, 'Choose the plugin API shape', { type: 'milestone', noAc: true, description: 'Decide between entry-point plugins and a hook registry before plug1 is approved.' });
  link('related', 'dec1', 'plug1');
  link('related', 'idea2', 'dec1');

  // ---- Not ready to execute (bw-bgsv): an unblocked epic whose children have no acceptance criteria,
  // so the cockpit shows beads that cannot be slung beside the executable ones above.
  epic('nac', 'Greeting history (needs acceptance criteria)', { description: 'Remember past greetings. The children are scoped but have no acceptance criteria yet; add them before dispatching.' });
  add('nac1', 'nac', 'Record each greeting to a history file', { noAc: true, description: 'Append every greeting to a local history file.' });
  add('nac2', 'nac', 'List the recent greetings', { noAc: true, description: 'A way to show the last few greetings.' });
  add('nac3', 'nac', 'Clear the greeting history', { noAc: true, description: 'A way to wipe the history.' });
  add('nac4', 'nac', 'Limit the history size', { noAc: true, description: 'The history should not grow without bound.' });
  blocks('nac3', 'nac1');

  return { beads, deps };
}

module.exports = { complexScenario };
