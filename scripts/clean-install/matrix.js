'use strict';
// Pure assembly and rendering of the session-runner comparison matrix (bw-ucdc). No process, no files: compare.js
// reads runner adapters and real evidence from disk; this module only shapes what they produce.
const { DIMENSIONS } = require('./dimensions');

/** Problems with one adapter against a dimension list; [] means it is usable. Never throws: assemble() does. */
function validateRunnerAdapter(adapter, dimensions = DIMENSIONS) {
  const problems = [];
  const id = adapter && typeof adapter.id === 'string' && adapter.id !== '' ? adapter.id : undefined;
  if (id === undefined) problems.push('runner adapter is missing an id');
  if (!adapter || typeof adapter.label !== 'string' || adapter.label === '') problems.push(`${id ?? '(no id)'}: missing label`);
  const cells = adapter && adapter.cells;
  for (const d of dimensions) {
    const cell = cells && cells[d.id];
    if (!cell) {
      problems.push(`${id ?? '(no id)'}: missing cell for dimension "${d.id}"`);
      continue;
    }
    if (cell.status === 'measured') {
      if (typeof cell.value !== 'string' || cell.value === '') problems.push(`${id}/${d.id}: measured cell needs a non-empty value`);
      if (!Array.isArray(cell.evidence) || cell.evidence.length === 0) problems.push(`${id}/${d.id}: measured cell needs at least one evidence citation`);
    } else if (cell.status === 'not-measured') {
      if (typeof cell.reason !== 'string' || cell.reason === '') problems.push(`${id}/${d.id}: not-measured cell needs a reason`);
    } else {
      problems.push(`${id}/${d.id}: unknown cell status ${JSON.stringify(cell.status)}`);
    }
  }
  return problems;
}

/** Builds the matrix from a list of runner adapters (one per scripts/clean-install/runners/*.js). Throws, naming every problem, if any adapter is invalid. */
function assemble(adapters, dimensions = DIMENSIONS) {
  const problems = adapters.flatMap((a) => validateRunnerAdapter(a, dimensions));
  if (problems.length > 0) {
    throw new Error(`invalid runner adapter(s):\n${problems.join('\n')}`);
  }
  return {
    dimensions,
    runners: adapters.map((a) => ({ id: a.id, label: a.label, invocation: a.invocation, cells: a.cells })),
  };
}

const esc = (s) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const cellText = (c) => (c.status === 'measured' ? esc(c.value) : `not measured: ${esc(c.reason)}`);

/** The matrix as a markdown table plus a detail section per cell (evidence citations and not-measured reasons in full). */
function toMarkdown(m, meta = {}) {
  const lines = [];
  const header = `# Session runner comparison${meta.claudeVersion ? `, claude ${meta.claudeVersion}` : ''}${meta.date ? `, ${meta.date}` : ''}`;
  lines.push(header, '');
  lines.push(`| runner | ${m.dimensions.map((d) => d.title).join(' | ')} |`);
  lines.push(`|---|${m.dimensions.map(() => '---').join('|')}|`);
  for (const r of m.runners) {
    lines.push(`| ${esc(r.label)} | ${m.dimensions.map((d) => cellText(r.cells[d.id])).join(' | ')} |`);
  }
  lines.push('');
  for (const r of m.runners) {
    lines.push(`## ${r.label}${r.invocation ? `\n\n\`${r.invocation}\`` : ''}`, '');
    for (const d of m.dimensions) {
      const c = r.cells[d.id];
      if (c.status === 'measured') {
        lines.push(`**${d.title}**: ${c.value}`, '', `Evidence: ${c.evidence.join('; ')}`, '');
      } else {
        lines.push(`**${d.title}**: not measured — ${c.reason}`, '');
      }
    }
  }
  return lines.join('\n');
}

/** The matrix as JSON: dimension ids (not the full descriptors) plus each runner's id, label and cells. */
function toJSON(m, meta = {}) {
  return JSON.stringify({ ...meta, dimensions: m.dimensions.map((d) => d.id), runners: m.runners }, null, 2);
}

/**
 * The control check (AC3): feeds a real difference of the shape run.js's `--control-no-isolation` produces
 * (lib.js's diffRuns output: extra hooks, user-scope commands/agents leaking into the polluted run) through the
 * same classifier an isolation cell's live measurement would use. An empty diff (identical runs) is a pass; any
 * difference is a failure, not a pass — proving the harness can detect a known isolation break, not only report none.
 */
function classifyIsolationDiff(diffLines) {
  return diffLines.length === 0 ? { ok: true } : { ok: false, reason: diffLines.join('; ') };
}

module.exports = { validateRunnerAdapter, assemble, toMarkdown, toJSON, classifyIsolationDiff };
