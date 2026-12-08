/**
 * The run ids pruning must keep (bw-tbws): those an open Red main bead names as the run that filed it
 * (`red_main_run`) or as a step that decided its culprit (`culprit_runs`). No `vscode` import.
 */

import type { Issue } from '../backend/types';
import { META_CULPRIT_RUNS, META_RED_RUN, META_RED_TEST } from './conventions';

export function redMainRunIds(issues: readonly Issue[]): Set<string> {
  const ids = new Set<string>();
  for (const bead of issues) {
    if (bead.status === 'closed' || typeof bead.metadata?.[META_RED_TEST] !== 'string') {
      continue;
    }
    const filed = bead.metadata?.[META_RED_RUN];
    if (typeof filed === 'string' && filed) {
      ids.add(filed);
    }
    const steps = bead.metadata?.[META_CULPRIT_RUNS];
    if (typeof steps === 'string') {
      steps.split(',').filter(Boolean).forEach((s) => ids.add(s));
    }
  }
  return ids;
}
