'use strict';
// The review film's descriptors (bw-aweq): **UserStory:** and **Step (on "phrase"):** paragraphs in script.md, timed
// against the film's narration and drawn in a panel beside the picture of film-review.mp4.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { parseDescriptors, beatSections, reviewTimeline, reviewFromPlan, reviewAss, reviewArgs, REVIEW } = require('./descriptors');
const { parseBeats } = require('../run-narrate');
const { planSlides } = require('./slides');

const SCRIPT = path.join(__dirname, '..', '..', '..', 'docs', 'demos', 'explainer', 'script.md');

const SAMPLE = [
  '## 4. State: work items, kept by the AI (3:41–4:25)',
  '',
  '**UserStory:** As an engineer, I want the work written down where agents and I read the same page.',
  '',
  '**Step (on "Write the work down"):** Open the Dispatch panel',
  '**Step (on "structured work items"):** Open one bead\'s panel',
  '',
  '**Screen (3:41–4:10):** the Dispatch panel.',
  '',
  '**Narration:**',
  '',
  '> Write the work down where it outlives the session. We need structured work items.',
  '',
  '## 5. Boundaries: parallel without trampling (4:25–5:09)',
  '',
  '**UserStory:** As an engineer, I want agents in parallel without trampling.',
  '',
  '**Screen (4:25–4:48):** Sling.',
  '',
  '**Narration:**',
  '',
  '> Now we run them.',
  '',
].join('\n');

test('parseDescriptors reads one UserStory and its Steps per numbered section, the heading\'s timing dropped', () => {
  assert.deepStrictEqual(parseDescriptors(SAMPLE), [
    {
      section: 4,
      title: 'State: work items, kept by the AI',
      userStory: 'As an engineer, I want the work written down where agents and I read the same page.',
      steps: [
        { phrase: 'Write the work down', text: 'Open the Dispatch panel' },
        { phrase: 'structured work items', text: 'Open one bead\'s panel' },
      ],
    },
    { section: 5, title: 'Boundaries: parallel without trampling', userStory: 'As an engineer, I want agents in parallel without trampling.', steps: [] },
  ]);
});

test('parseDescriptors refuses a second UserStory in a section and a Step line it cannot read', () => {
  assert.throws(() => parseDescriptors(SAMPLE.replace('**Screen (3:41', '**UserStory:** again\n\n**Screen (3:41')), /section 4 has two UserStory/);
  assert.throws(() => parseDescriptors(SAMPLE.replace('**Step (on "structured work items"):**', '**Step:**')), /Step line/);
});

test('the descriptor paragraphs change nothing the narration or the slides read from the script', () => {
  const script = fs.readFileSync(SCRIPT, 'utf8');
  assert.match(script, /^\*\*UserStory:\*\*/m, 'script.md carries descriptors');
  const without = script.split(/\r?\n/).filter((l) => !/^\*\*(UserStory:|Step \()/.test(l)).join('\n');
  assert.deepStrictEqual(parseBeats(script), parseBeats(without));
  assert.deepStrictEqual(planSlides(script), planSlides(without));
});

test('script.md has a UserStory in every numbered section, and Steps in each section the screen takes film', () => {
  const sections = parseDescriptors(fs.readFileSync(SCRIPT, 'utf8'));
  // Section 4 (State) joined section 3 in the spec-driven redraft (bw-yhez); section 8 (the loop) is cut.
  assert.deepStrictEqual(sections.map((s) => s.section), [0, 1, 2, 3, 5, 6, 7, 9]);
  for (const s of sections) assert.ok(s.userStory, `section ${s.section} has a UserStory`);
  // The close (9) is a blank slide and the title card: no screen take, so no Steps.
  for (const n of [3, 5, 6, 7]) assert.ok(sections.find((s) => s.section === n).steps.length, `section ${n} has Steps`);
  assert.deepStrictEqual(sections.find((s) => s.section === 9).steps, [], 'the close films nothing');
  assert.strictEqual(sections.find((s) => s.section === 3).steps.length, 13, "section 3's thirteen Steps, request to Sling epic (the questions opening and answered; the graph, then Ready and Blocked lit)");
});

test('a ``` block\'s own "## " lines (the spec the film shows) are screen text: they end no section and open none (bw-yhez)', () => {
  const script = ['## 3. Intent and State', '', '**UserStory:** As an engineer, I want a spec.', '', '```markdown', '# Hello', '## Who it\'s for', '```', '',
    '**Step (on "a spec"):** Read it', '', '**Narration:**', '', '> Read a spec.', '', '## 5. Boundaries', '', '**Narration:**', '', '> Then run.'].join('\n');
  assert.deepStrictEqual(beatSections(script), { 1: 3, 2: 5 });
  const sections = parseDescriptors(script);
  assert.deepStrictEqual(sections.map((s) => [s.section, s.steps.length]), [[3, 1], [5, 0]]);
  assert.deepStrictEqual(parseDescriptors(script.replace('**Step', '```\n```\n**Step')).find((s) => s.section === 3).steps.length, 1);
});

// Two clips of section 4 and one of section 5, as film-plan.json's clips carry them.
const CLIPS = [
  { beat: 1, start: 10, duration: 4, text: 'Write the work down where it outlives the session.' },
  { beat: 2, start: 15, duration: 3, text: 'We need structured work items.' },
  { beat: 3, start: 20, duration: 2, text: 'Now we run them.' },
];
const SECTION_OF_BEAT = { 1: 4, 2: 4, 3: 5 };

test('reviewTimeline times each Step where its section\'s narration speaks its phrase, and each section and beat', () => {
  const t = reviewTimeline({ sections: parseDescriptors(SAMPLE), clips: CLIPS, sectionOfBeat: SECTION_OF_BEAT, duration: 30 });
  assert.deepStrictEqual(t.sections.map((s) => [s.section, s.start, s.end]), [[4, 10, 20], [5, 20, 30]]);
  // No heard words: a word by its character share of the clip (cues.js estimatedTimes) -- "structured" is 8 of 30.
  assert.deepStrictEqual(t.sections[0].steps.map((s) => s.t), [10, 15.8]);
  assert.deepStrictEqual(t.beats, [{ beat: 1, start: 10, end: 15 }, { beat: 2, start: 15, end: 20 }, { beat: 3, start: 20, end: 30 }]);
});

test('reviewTimeline takes a clip\'s heard word times when given them', () => {
  const words = { 2: [{ w: 'We', s: 0.5 }, { w: 'need', s: 0.7 }, { w: 'structured', s: 1.25 }, { w: 'work', s: 1.8 }, { w: 'items.', s: 2 }] };
  const t = reviewTimeline({ sections: parseDescriptors(SAMPLE), clips: CLIPS, sectionOfBeat: SECTION_OF_BEAT, duration: 30, wordsOf: (c) => words[c.beat] });
  assert.strictEqual(t.sections[0].steps[1].t, 16.25);
});

test('reviewTimeline refuses a Step whose phrase its section never speaks, naming the phrase and the section', () => {
  const sections = parseDescriptors(SAMPLE.replace('(on "structured work items")', '(on "Now we run them")'));
  assert.throws(() => reviewTimeline({ sections, clips: CLIPS, sectionOfBeat: SECTION_OF_BEAT, duration: 30 }), /section 4.*"Now we run them"/);
});

test('reviewFromPlan times the script\'s descriptors on a film plan, each beat in the section its heading names', () => {
  const script = fs.readFileSync(SCRIPT, 'utf8');
  const beats = parseBeats(script).beats;
  let t = 0;
  const clips = beats.map((b) => { const c = { beat: b.index, file: `${b.index}.wav`, start: t, duration: 20, text: b.text }; t += 21; return c; });
  const timeline = reviewFromPlan({ script, plan: { clips, duration: t } });
  assert.deepStrictEqual(timeline.sections.map((s) => s.section), [0, 1, 2, 3, 5, 6, 7, 9]);
  assert.strictEqual(timeline.sections.reduce((n, s) => n + s.steps.length, 0), parseDescriptors(script).reduce((n, s) => n + s.steps.length, 0));
});

test('reviewFromPlan refuses a film made from a script with a different number of beats', () => {
  const script = fs.readFileSync(SCRIPT, 'utf8');
  assert.throws(() => reviewFromPlan({ script, plan: { clips: CLIPS, duration: 30 } }), /film has 3 narration beats; script.md has \d+/);
});

function dialogues(ass, style) {
  return ass.split('\n').filter((l) => l.startsWith(`Dialogue: 0,`) && l.split(',')[3] === style);
}

test('reviewAss lays the panel out right of the film\'s picture, on the review frame', () => {
  const ass = reviewAss(reviewTimeline({ sections: parseDescriptors(SAMPLE), clips: CLIPS, sectionOfBeat: SECTION_OF_BEAT, duration: 30 }), { duration: 30 });
  assert.match(ass, /PlayResX: 2400\nPlayResY: 1080/);
  assert.deepStrictEqual(REVIEW, { width: 2400, height: 1080, film: { width: 1920, height: 1080 } });
  for (const style of ['Panel', 'Clock']) {
    const fields = ass.split('\n').find((l) => l.startsWith(`Style: ${style},`)).split(',');
    assert.ok(Number(fields[19]) >= 1920, `${style}'s left margin keeps it off the picture`);
  }
});

test('reviewAss highlights the Step whose phrase was spoken last, from that phrase until the next', () => {
  const ass = reviewAss(reviewTimeline({ sections: parseDescriptors(SAMPLE), clips: CLIPS, sectionOfBeat: SECTION_OF_BEAT, duration: 30 }), { duration: 30 });
  const panel = dialogues(ass, 'Panel');
  const at = (time) => panel.find((l) => l.split(',')[1] === time);
  // 10.00: the first Step is lit, the second is still to come; 15.80: the second is lit, the first done.
  assert.match(at('0:00:10.00'), /\{\\b1\\c&H00D7FF&\}1\. Open the Dispatch panel/);
  assert.match(at('0:00:10.00'), /\{\\b0\\c&HDCDCDC&\}2\. Open one bead's panel/);
  assert.match(at('0:00:15.80'), /\{\\b0\\c&H8C8C8C&\}1\. Open the Dispatch panel/);
  assert.match(at('0:00:15.80'), /\{\\b1\\c&H00D7FF&\}2\. Open one bead's panel/);
  assert.match(at('0:00:10.00'), /As an engineer, I want the work written down/);
  assert.match(at('0:00:10.00'), /§4 State: work items, kept by the AI/);
  assert.match(at('0:00:20.00'), /§5 Boundaries/);
});

test('reviewAss writes no zero-length event when a section\'s first Step is on its first word and the clip starts between milliseconds', () => {
  const clips = CLIPS.map((c) => (c.beat === 1 ? { ...c, start: 10.0006 } : c));
  const ass = reviewAss(reviewTimeline({ sections: parseDescriptors(SAMPLE), clips, sectionOfBeat: SECTION_OF_BEAT, duration: 30 }), { duration: 30 });
  for (const l of dialogues(ass, 'Panel')) assert.notStrictEqual(l.split(',')[1], l.split(',')[2], l);
  assert.match(dialogues(ass, 'Panel')[0], /^Dialogue: 0,0:00:10\.00,0:00:15\.80,Panel,.*\{\\b1\\c&H00D7FF&\}1\. Open the Dispatch panel/);
});

test('reviewAss shows the film\'s timecode and beat every second, a dash before the first beat', () => {
  const clock = dialogues(reviewAss(reviewTimeline({ sections: parseDescriptors(SAMPLE), clips: CLIPS, sectionOfBeat: SECTION_OF_BEAT, duration: 30 }), { duration: 30 }), 'Clock');
  assert.strictEqual(clock.length, 30);
  assert.match(clock[0], /^Dialogue: 0,0:00:00\.00,0:00:01\.00,Clock,.*,0:00 · beat –$/);
  assert.match(clock[16], /^Dialogue: 0,0:00:16\.00,0:00:17\.00,Clock,.*,0:16 · beat 2$/);
});

test('reviewAss keeps the panel text from opening an override block', () => {
  const sections = parseDescriptors(SAMPLE.replace('Open the Dispatch panel', 'Open {the} panel\\N'));
  const ass = reviewAss(reviewTimeline({ sections, clips: CLIPS, sectionOfBeat: SECTION_OF_BEAT, duration: 30 }), { duration: 30 });
  assert.match(ass, /1\. Open \(the\) panel\/N/);
});

test('reviewArgs widens the film to the review frame with the picture at left, unscaled, and burns the panel in', () => {
  const args = reviewArgs({ film: 'C:\\t\\film.mp4', ass: 'C:\\t\\film-work\\review.ass', out: 'C:\\t\\film-review.mp4' });
  assert.deepStrictEqual(args.slice(0, 4), ['-y', '-loglevel', 'error', '-i']);
  assert.strictEqual(args[4], 'C:\\t\\film.mp4');
  const vf = args[args.indexOf('-vf') + 1];
  assert.strictEqual(vf, "pad=2400:1080:0:0:color=0x15171b,subtitles=filename='C\\:/t/film-work/review.ass'");
  assert.deepStrictEqual(args.slice(args.indexOf('-c:a'), args.indexOf('-c:a') + 2), ['-c:a', 'copy']);
  assert.strictEqual(args.at(-1), 'C:\\t\\film-review.mp4');
});
