/**
 * One test's result in the shape VS Code's Testing API reads (bw-nstj): an id (the test's name), what happened, and the
 * file when the runner says. Pure, no `fs` or `vscode` import, so the browser-bundled settings code can reach it.
 */
export interface TestResult {
  id: string;
  outcome: 'passed' | 'failed' | 'skipped';
  file?: string;
  message?: string;
}

/** The ids that passed in `results`, each once, leaving out any id that also failed (the same name in two commands is not a pass). */
export function passingNames(results: readonly TestResult[]): string[] {
  const failed = new Set(results.filter((r) => r.outcome === 'failed').map((r) => r.id));
  return [...new Set(results.filter((r) => r.outcome === 'passed' && !failed.has(r.id)).map((r) => r.id))];
}
