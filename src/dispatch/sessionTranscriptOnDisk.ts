/** The disk side of the "did this session ever start" check (sessionStarted.ts, bw-jrmm). Node only: never import it from the webview bundle. */

import * as fs from 'fs';
import { claudeConfigDir, transcriptPath } from './sessionTranscript';
import type { TranscriptCheck } from './sessionStarted';

/** The check against Claude Code's own files; `exists` and `configDir` are injectable for tests. */
export function transcriptOnDisk(configDir: () => string = claudeConfigDir, exists: (p: string) => boolean = fs.existsSync): TranscriptCheck {
  return (worktree, session) => {
    try {
      return exists(transcriptPath(configDir(), worktree, session));
    } catch {
      return true; // an unreadable disk is not evidence the session never started: do not block a resume on a guess
    }
  };
}
