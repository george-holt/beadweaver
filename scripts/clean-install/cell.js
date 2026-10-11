'use strict';
// One matrix cell: a runner's answer for one dimension. Every runner adapter (scripts/clean-install/runners/*.js)
// builds its cells with these two constructors so matrix.js never special-cases a runner's shape.

/** A dimension that was actually measured (a real run, or a fact read from the shipped code). */
function measured(value, evidence) {
  if (typeof value !== 'string' || value === '') throw new Error('measured() needs a non-empty value');
  if (!Array.isArray(evidence) || evidence.length === 0) throw new Error('measured() needs at least one evidence citation');
  if (evidence.some((e) => typeof e !== 'string' || e === '')) throw new Error('measured() evidence entries must be non-empty strings');
  return { status: 'measured', value, evidence };
}

/** A dimension left unmeasured for this runner, with a reason a reader can judge (not "unknown"). */
function notMeasured(reason) {
  if (typeof reason !== 'string' || reason === '') throw new Error('notMeasured() needs a reason');
  return { status: 'not-measured', reason };
}

module.exports = { measured, notMeasured };
