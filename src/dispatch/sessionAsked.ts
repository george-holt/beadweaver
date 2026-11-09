import * as fs from 'fs';
import { ClaudeSession } from './claudeSessions';
import { claudeConfigDir } from './claudeConfigDir';
import { endsOnAssistantTurn, transcriptPath } from '../views/sessionOutput';

/**
 * `attributeSessions`'s `asked` reader (bw-tagp): whether the session's transcript ends on an assistant turn, so a
 * `waiting` session that really asked is told from one whose turn died mid-request. Undefined when the file cannot be read.
 */
export function sessionAskedFromDisk(s: Pick<ClaudeSession, 'sessionId' | 'cwd'>, configDir: string = claudeConfigDir()): boolean | undefined {
  try {
    return endsOnAssistantTurn(fs.readFileSync(transcriptPath(configDir, s.cwd, s.sessionId), 'utf8'));
  } catch {
    return undefined;
  }
}
