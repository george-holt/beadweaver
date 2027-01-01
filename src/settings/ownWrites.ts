/**
 * Notes the extension's own writes of settings files (bw-hsaj), so the outside-changes check does not charge them to a
 * running bead: its writers, and the user's saves in the VS Code editor. Only the extension calls this; a script a
 * session runs (set-gate-commands) must stay unrecorded.
 */

import * as path from 'path';
import { outsideKit } from '../dispatch/outsideChanges';
import { noteSettingsWrites } from './projectSettings';

/** What to call around the editor saving a document. */
export interface SettingsSaves {
  willSave(file: string): void;
  didSave(file: string): void;
}

export function recordOwnSettingsWrites(home: () => string): SettingsSaves {
  const noting = (file: string): { beadweaverHome: string; files: string[] } => ({ beadweaverHome: home(), files: [file] });
  noteSettingsWrites((file, write) => outsideKit.recordingWrites(noting(file), write));
  const saving = new Map<string, () => void>();
  return {
    willSave(file) {
      const inProjects = path.relative(path.join(home(), 'projects'), file);
      if (path.basename(file) === 'settings.json' && !inProjects.startsWith('..') && !path.isAbsolute(inProjects)) {
        saving.set(file, outsideKit.beginWrite(noting(file)));
      }
    },
    didSave(file) {
      saving.get(file)?.();
      saving.delete(file);
    },
  };
}

export function stopRecordingSettingsWrites(): void {
  noteSettingsWrites(undefined);
}
