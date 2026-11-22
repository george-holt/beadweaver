import { ClaudeSession } from './claudeSessions';
import { claudeConfigDir } from './claudeConfigDir';
import { fromTail } from './fileTail';
import { endsOnAssistantTurn, transcriptPath } from './sessionTranscript';

/**
 * `attributeSessions`'s `asked` reader (bw-tagp): whether the session's transcript ends on an assistant turn, so a
 * `waiting` session that really asked is told from one whose turn died mid-request. Undefined when the file cannot be read.
 * Reads only the transcript's tail (bw-szyr.4): the answer is in its last rows, and a transcript can be 100 MB.
 */
export function sessionAskedFromDisk(s: Pick<ClaudeSession, 'sessionId' | 'cwd'>, configDir: string = claudeConfigDir()): boolean | undefined {
  try {
    return fromTail(transcriptPath(configDir, s.cwd, s.sessionId), endsOnAssistantTurn);
  } catch {
    return undefined;
  }
}
