'use strict';
/*
 * The explainer's review film (bw-aweq): film-review.mp4, the finished film.mp4 widened to REVIEW's frame with a panel
 * to the right of the picture -- the section's user story, its high-level steps with the one whose phrase was spoken
 * last lit, and the film's timecode and beat -- so a review note can name the exact place it is about. Review and
 * debugging only: film.mp4 and the capture size are untouched.
 *
 * The descriptors live in docs/demos/explainer/script.md, each in its own paragraph within a numbered section:
 *
 *   **UserStory:** As an engineer, I want ...                 (one per section)
 *   **Step (on "Now we run them"):** Sling the two ready beads  (any number; lit when its section's narration says it)
 *
 * Neither the narration's parser (run-narrate.js parseBeats) nor the slides' (slides.js planSlides) reads these lines.
 * A Step is timed as the takes' cues are (cues.js wordTimes: the clip's heard words when known, else its characters).
 * Pure apart from nothing: run.js writes the .ass and runs ffmpeg.
 */
const { wordTimes, cueAt } = require('./cues');

/** The review frame: the film's picture, unscaled, at its left; the panel fills the rest. */
const REVIEW = { width: 2400, height: 1080, film: { width: 1920, height: 1080 } };
const PANEL_BG = '0x15171b';
const HEADING_RE = /^## (\d+)\.\s+(.+?)(?:\s*\(\d+:\d\d[–-]\d+:\d\d\))?\s*$/;
const STORY_RE = /^\*\*UserStory:\*\*\s*(.+)$/;
const STEP_RE = /^\*\*Step \(on "([^"]+)"\):\*\*\s*(.+)$/;

/** script.md -> `[{ section, title, userStory, steps: [{ phrase, text }] }]`, one per numbered section, in order. */
function parseDescriptors(script) {
  const sections = [];
  let current = null;
  let fenced = false;
  for (const raw of script.split(/\r?\n/)) {
    const line = raw.trim();
    // A ``` block (the spec the film shows, whose own headings start `## `) is screen text, not the script's structure.
    if (line.startsWith('```')) fenced = !fenced;
    if (fenced || line.startsWith('```')) continue;
    if (line.startsWith('## ')) {
      const h = HEADING_RE.exec(line);
      current = h ? { section: Number(h[1]), title: h[2], userStory: null, steps: [] } : null;
      if (current) sections.push(current);
      continue;
    }
    if (!current) continue;
    const story = STORY_RE.exec(line);
    if (story) {
      if (current.userStory) throw new Error(`section ${current.section} has two UserStory lines`);
      current.userStory = story[1].trim();
      continue;
    }
    if (line.startsWith('**Step')) {
      const step = STEP_RE.exec(line);
      if (!step) throw new Error(`section ${current.section}: cannot read this Step line (want **Step (on "<phrase>"):** <text>): ${line}`);
      current.steps.push({ phrase: step[1], text: step[2].trim() });
    }
  }
  return sections;
}

const ms = (t) => Math.round(t * 1000) / 1000;

/**
 * Where everything falls in the film: each section from its first clip to the next section's, each Step at the moment
 * its section's narration says its phrase, each beat from its clip to the next. `clips`: film-plan.json's
 * `[{ beat, start, duration, text }]`; `sectionOfBeat`: beat -> section number; `wordsOf(clip)`: its heard words, if known.
 */
function reviewTimeline({ sections, clips, sectionOfBeat, duration, wordsOf = () => undefined }) {
  const ordered = [...clips].sort((a, b) => a.start - b.start);
  const beats = ordered.map((c, i) => ({ beat: c.beat, start: c.start, end: i + 1 < ordered.length ? ordered[i + 1].start : duration }));
  const shown = sections
    .map((s) => ({ s, own: ordered.filter((c) => sectionOfBeat[c.beat] === s.section) }))
    .filter(({ own }) => own.length);
  const out = shown.map(({ s, own }, i) => ({
    section: s.section,
    title: s.title,
    userStory: s.userStory,
    start: own[0].start,
    end: i + 1 < shown.length ? shown[i + 1].own[0].start : duration,
    steps: s.steps.map((step) => ({ ...step, t: stepTime(s, step, own, wordsOf) })),
  }));
  return { sections: out, beats, duration };
}

function stepTime(section, step, own, wordsOf) {
  for (const c of own) {
    try {
      return ms(c.start + cueAt(wordTimes(c.text, c.duration, wordsOf(c)), step.phrase));
    } catch {
      // not in this clip; try the section's next
    }
  }
  throw new Error(`section ${section.section}'s Step "${step.text}" is on "${step.phrase}", which its narration never says`);
}

/**
 * Beat number (1-based) -> the numbered section it is spoken in: one beat per **Narration:** header, in order, as
 * run-narrate.js parseBeats counts them (script.test.js holds it to that).
 */
function beatSections(script) {
  const out = {};
  let section;
  let n = 0;
  let fenced = false;
  for (const raw of script.split(/\r?\n/)) {
    if (raw.trim().startsWith('```')) fenced = !fenced;
    if (fenced) continue; // screen text in a ``` block, such as the spec's own `## ` headings
    const h = HEADING_RE.exec(raw.trim());
    if (raw.trim().startsWith('## ')) section = h ? Number(h[1]) : undefined;
    if (/^\*\*Narration:\*\*/.test(raw)) out[++n] = section;
  }
  return out;
}

/** reviewTimeline for a film: film-plan.json's `plan` (clips, duration) against the current script's descriptors. */
function reviewFromPlan({ script, plan, wordsOf }) {
  const sectionOfBeat = beatSections(script);
  const scriptBeats = Object.keys(sectionOfBeat).length;
  if (plan.clips.length !== scriptBeats) {
    throw new Error(`the film has ${plan.clips.length} narration beats; script.md has ${scriptBeats}: assemble the take again from this script first`);
  }
  return reviewTimeline({ sections: parseDescriptors(script), clips: plan.clips, sectionOfBeat, duration: plan.duration, wordsOf });
}

/** ASS time: h:mm:ss.cc. */
function assTime(t) {
  const cs = Math.round(t * 100);
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

/** Script text made safe inside an ASS event: no override blocks, no \N-style codes, one line. */
const plain = (s) => String(s).replace(/\\/g, '/').replace(/\{/g, '(').replace(/\}/g, ')').replace(/\s+/g, ' ').trim();

// ASS colours are &HBBGGRR.
const COLOUR = { heading: '&HFFC266&', label: '&H9A9A9A&', story: '&HFFFFFF&', lit: '&H00D7FF&', done: '&H8C8C8C&', next: '&HDCDCDC&' };
const PANEL_LEFT = REVIEW.film.width + 32;

function panelText(section, lit) {
  const lines = [
    `{\\b1\\c${COLOUR.heading}}§${section.section} ${plain(section.title)}{\\b0}`,
    '',
    `{\\fs20\\c${COLOUR.label}}USER STORY{\\fs26}`,
    `{\\c${COLOUR.story}}${plain(section.userStory ?? '–')}`,
  ];
  if (section.steps.length) {
    lines.push('', `{\\fs20\\c${COLOUR.label}}STEPS{\\fs26}`);
    section.steps.forEach((step, i) => {
      const style = i === lit ? `\\b1\\c${COLOUR.lit}` : `\\b0\\c${i < lit ? COLOUR.done : COLOUR.next}`;
      lines.push(`{${style}}${i + 1}. ${plain(step.text)}`);
    });
  }
  return lines.join('\\N');
}

/** The review panel as an ASS script on REVIEW's frame: one Panel event per stretch a Step stays lit, one Clock a second. */
function reviewAss(timeline, { duration = timeline.duration } = {}) {
  const events = [];
  // Cut on ASS's own centisecond grid, so two moments it cannot tell apart never make a zero-length event.
  const cs = (t) => Math.round(t * 100) / 100;
  for (const s of timeline.sections) {
    const [start, end] = [cs(s.start), cs(s.end)];
    const cuts = [...new Set([start, ...s.steps.map((x) => cs(x.t)).filter((t) => t > start && t < end), end])].sort((a, b) => a - b);
    for (let i = 0; i + 1 < cuts.length; i++) {
      // The Step lit is the one whose phrase was spoken last by this stretch's start.
      let lit = -1;
      s.steps.forEach((x, k) => { if (cs(x.t) <= cuts[i] && (lit < 0 || x.t >= s.steps[lit].t)) lit = k; });
      events.push(`Dialogue: 0,${assTime(cuts[i])},${assTime(cuts[i + 1])},Panel,,0,0,0,,${panelText(s, lit)}`);
    }
  }
  for (let t = 0; t < duration; t++) {
    const beat = timeline.beats.find((b) => t >= b.start && t < b.end);
    const clock = `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')} · beat ${beat ? beat.beat : '–'}`;
    events.push(`Dialogue: 0,${assTime(t)},${assTime(Math.min(t + 1, duration))},Clock,,0,0,0,,${clock}`);
  }
  const style = (name, size, bold, align, marginV) =>
    `Style: ${name},Segoe UI,${size},&H00E6E6E6,&H000000FF,&H00000000,&H00000000,${bold},0,0,0,100,100,0,0,1,0,0,${align},${PANEL_LEFT},32,${marginV},1`;
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${REVIEW.width}`,
    `PlayResY: ${REVIEW.height}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('Panel', 26, 0, 7, 40),
    style('Clock', 34, -1, 1, 36),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...events,
    '',
  ].join('\n');
}

/** ffmpeg's filter-graph quoting for a path: forward slashes, the drive colon escaped, inside single quotes. */
const filterPath = (p) => `'${p.replace(/\\/g, '/').replace(/:/g, '\\:')}'`;

/** ffmpeg's arguments for film-review.mp4: `film` padded out to REVIEW's frame on the right, the panel `ass` burned in. */
function reviewArgs({ film, ass, out }) {
  return [
    '-y', '-loglevel', 'error', '-i', film,
    '-vf', `pad=${REVIEW.width}:${REVIEW.height}:0:0:color=${PANEL_BG},subtitles=filename=${filterPath(ass)}`,
    '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'copy',
    out,
  ];
}

module.exports = { REVIEW, parseDescriptors, beatSections, reviewTimeline, reviewFromPlan, reviewAss, reviewArgs, assTime };
