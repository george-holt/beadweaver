'use strict';

/*
 * How the film draws Claude Code (bw-cajp): one renderer for every scripted session -- the spec-driven session of sections 2 and 3
 * and the cold open (explainer/spec-chat.js), and the asking session of section 4 (terminal-ask.js) -- so the Claude window
 * looks the same from cut to cut. No model runs; what is drawn is what a real session prints, with the output made predictable.
 *
 * Observed, not remembered: a real Claude Code 2.1.351 session (the logo header, the prompt echoed on a shaded row, the question
 * dialog with its tab strip, numbered options with their descriptions, `[ ]`/`[✔]` for several allowed, a Next row, the Submit
 * review, the "Answered Claude's questions" summary, the Write tool's result and the closing message, the rule-boxed input
 * with the mode line) was recorded in a pseudo-terminal and its screen read back, 2026-12-16. The glyphs, the order of the
 * rows and the footers below are that session's. The colours are the dark palette (the film is VS Code's Dark Modern).
 * What the film cannot reproduce is a live model's wording, the spinner's animation and the token counts: those are fixed.
 */

const VERSION = '2.1.351';
const MODEL = 'Opus 5.5 · Claude Max';

const esc = (code) => `\x1b[${code}m`;
const RESET = esc(0);
/** The dark palette Claude Code draws in on a dark terminal, as 24-bit colours. */
const COLOUR = {
  grey: '38;2;153;153;153',
  accent: '38;2;177;185;249',
  green: '38;2;78;186;101',
  orange: '38;2;215;119;87',
  rule: '38;2;136;136;136',
  mode: '38;2;177;185;249',
  userRow: '48;2;55;55;55',
};
const paint = (colour, text) => `${esc(colour)}${text}${RESET}`;
const bold = (text) => `${esc(1)}${text}${RESET}`;
const grey = (text) => paint(COLOUR.grey, text);

/** The three-line logo and what runs, at the top of every session. */
function headerLines(cwd) {
  const o = (t) => paint(COLOUR.orange, t);
  return [
    ` ${o('▐▛███▜▌')}   ${bold(`Claude Code v${VERSION}`)}`,
    `${o('▝▜█████▛▘')}  ${grey(MODEL)}`,
    `  ${o('▘▘ ▝▝')}    ${grey(cwd)}`,
    '',
  ];
}

/** The prompt as it stays in the transcript once sent: on a shaded row, the lines of a long request indented under the `❯`. */
function promptEchoLines(text) {
  return text.split('\n').map((l, i) => `${esc(COLOUR.userRow)}${i === 0 ? '❯ ' : '  '}${l}${RESET}`);
}

/** The spinner row while the model works (the animation and the token counts are not drawn). */
function spinnerLines(word) {
  return [paint(COLOUR.orange, `✻ ${word}…`), ''];
}

/** The rule drawn above and below the input, as wide as the terminal. */
const rule = (width) => paint(COLOUR.rule, '─'.repeat(width));

/** The input box: a rule, the `❯` row (with `typed` on it), a rule and the mode line. */
function inputBoxLines(width, typed = '') {
  return [rule(width), `❯ ${typed}`, rule(width), `  ${paint(COLOUR.mode, '⏵⏵ accept edits on')} ${grey('(shift+tab to cycle)')}`];
}

/**
 * The question dialog. `tabs` is the strip (`label`, `done`), `active` the tab shown (an index, or tabs.length for Submit).
 * `question` is the active question: `text`, `options` ({label, description}), `multi`, `cursor` (0-based row) and `ticked`
 * (labels, several allowed). One option row per option, then "Type something else", then for several allowed a Next row.
 */
function questionLines({ width, tabs, active, question, footer }) {
  const strip = [
    bold('Ask'),
    ...tabs.map((t, i) => (i === active ? `${esc(7)} ${t.label}${t.done ? ' ✔' : ''} ${RESET}` : `${t.label}${t.done ? ' ✔' : ''}`)),
    active === tabs.length ? `${esc(7)} Submit ${RESET}` : 'Submit',
  ].join('  ');
  const lines = [rule(width), `  ${strip}`, ''];
  lines.push(`  ${bold(question.text)}`);
  question.options.forEach((o, i) => {
    const on = i === question.cursor;
    const box = question.multi ? `${question.ticked.includes(o.label) ? paint(COLOUR.green, '[✔]') : '[ ]'} ` : '';
    const label = on ? paint(COLOUR.accent, o.label) : o.label;
    lines.push(`${on ? `${paint(COLOUR.accent, '❯')} ` : '  '}${grey(`${i + 1}.`)} ${box}${label}`);
    if (o.description) lines.push(`       ${grey(o.description)}`);
  });
  const other = question.options.length;
  lines.push(`  ${grey(`${other + 1}.`)} ${question.multi ? '[ ] ' : ''}${grey('Type something else')}`);
  if (question.multi) lines.push(`     ${bold('Next')}`);
  lines.push('', `  ${grey(footer ?? (question.multi ? '↑/↓ to navigate · ←/→ to switch · space to toggle · esc to cancel' : '↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel'))}`, '');
  return lines;
}

/** The Submit tab: what was answered, then Submit answers / Cancel. */
function submitLines({ width, tabs, answers }) {
  const lines = [rule(width), `  ${[bold('Ask'), ...tabs.map((t) => `${t.label} ✔`), `${esc(7)} Submit ${RESET}`].join('  ')}`, ''];
  for (const [label, answer] of answers) lines.push(`  ${bold(`${label}:`)}  ${answer}`);
  lines.push('', `${paint(COLOUR.accent, '❯')} ${grey('1.')} ${paint(COLOUR.accent, 'Submit answers')}`, `  ${grey('2.')} Cancel`, '', `  ${grey('↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel')}`, '');
  return lines;
}

/** What stays in the transcript once the questions are submitted. */
function answeredLines(pairs) {
  return [
    `${grey('●')} Answered Claude's questions:`,
    ...pairs.map(([q, a], i) => `  ${i === 0 ? grey('⎿ ') : '   '} ${grey('·')} ${q} → ${a}`),
    '',
  ];
}

/** The Write tool's call and result: the first lines numbered, the rest folded as Claude Code folds them. */
function writeLines(file, content, preview = 3) {
  const all = content.replace(/\n$/, '').split('\n');
  const shown = all.slice(0, preview);
  return [
    `${paint(COLOUR.green, '●')} ${bold('Write')}(${file})`,
    `  ${grey('⎿ ')} Wrote ${bold(String(all.length))} lines to ${bold(file)}`,
    ...shown.map((l, i) => `      ${esc(2)}${i + 1}${RESET} ${l}`),
    ...(all.length > shown.length ? [`      ${grey(`… +${all.length - shown.length} lines (ctrl+r to expand)`)}`] : []),
    '',
  ];
}

/** An assistant message: the `●` and its text, later lines indented under it. */
function messageLines(text) {
  return text.split('\n').map((l, i) => (i === 0 ? `● ${l}` : l ? `  ${l}` : ''));
}

/** The line Claude Code leaves under a finished turn. */
const doneLine = (seconds) => `${grey(`✻ Worked for ${seconds}s`)}`;

module.exports = { VERSION, MODEL, COLOUR, headerLines, promptEchoLines, spinnerLines, rule, inputBoxLines, questionLines, submitLines, answeredLines, writeLines, messageLines, doneLine, paint, bold, grey };
