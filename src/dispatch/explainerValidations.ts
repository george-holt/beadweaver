/**
 * The explainer film's dry runs as post-merge validations (bw-zjde). The takes run only when someone films them, so a
 * UI change that breaks one (bw-ywhg, bw-bjgd) was found at the next recording. Each dry run is its own `bead.merged`
 * entry, filtered to the paths the takes depend on, so a merge touching none of them runs nothing, and a red run
 * files `command failed: <the take's command>` (failureTitles) naming the take.
 *
 * These live here and are written into the local project settings file by `Beadweaver: Install Explainer Checks`
 * (addProjectValidations), because `validations` is not repo-settable (settingsLayers.ts, R12): a landed file may not
 * add commands that run on the human's machine. They are post-merge, not in `npm test`, because a dry run takes minutes
 * per take (sections 4,5,7 about 3).
 */

import type { Validation } from './validations';
import { EVENT_MERGED } from './validations';

/** What the takes depend on: the views they drive, their drivers and the shared promo harness. */
export const EXPLAINER_PATHS: readonly string[] = ['src/views/', 'src/test/demo/explainer', 'scripts/demo/explainer/', 'scripts/demo/promo/'];

const entry = (name: string, command: string): Validation => ({ name, trigger: 'event', on: EVENT_MERGED, commands: [command], paths: [...EXPLAINER_PATHS] });

export const EXPLAINER_VALIDATIONS: readonly Validation[] = [
  entry('explainer-film-plan', 'npm run demo:explainer'),
  entry('explainer-sections23', 'npm run demo:explainer -- --section 2,3'),
  entry('explainer-sections457', 'npm run demo:explainer -- --section 4,5,7'),
];
