#!/usr/bin/env node
'use strict';

/*
 * The human's typed confirmation (bw-gcch). A UserPromptSubmit hook sees only what the human types: an agent cannot submit that
 * event, so a prompt that is EXACTLY one line "confirm <label>" is the human saying yes, recorded in the same per-session stores
 * the confirm scripts use. It replaces "ask the human, then the agent runs a confirm script", which Claude Code's auto-mode
 * classifier refuses as Self-Modification whatever the human said in conversation.
 *
 *   confirm kit edit                 -> store-guard-state label "kit edit"   (also: bd migrate, bd dolt push, ... as a guard names it)
 *   confirm repo <directory>         -> repo-guard-state: out-of-repo edits under <directory>
 *   confirm epic <id>                -> epic-close-state (bw-tvqe.14): closing that epic, for this session
 *
 * Exact match on purpose: the hook sees every prompt, so a sentence that merely contains the phrase, a quoted phrase or a
 * multi-line paste confirms nothing. Extra words only record a longer label no guard asks for (inert). The label is stored
 * lower-case (every guard label is). The session id is the hook's own stdin, never an environment variable. The hook never
 * blocks the prompt: it exits 0, and prints additionalContext only when it recorded something, so the session learns of it.
 *
 * Kept as a fallback for the human: bd-store-guard-confirm.js and bd-repo-guard-confirm.js, run with the ! prefix.
 * See .claude/kit/POLICY.md, "Kit self-protection".
 */

const { readStdinJson } = require('./lib/bd-common');
const { confirmLabel } = require('./lib/store-guard-state');
const { confirmDirectory } = require('./lib/repo-guard-state');
const { confirmEpicClose } = require('./lib/epic-close-state');
const { confirmLabelFor } = require('./lib/manual-criteria');
const { resolveConfirmation } = require('./lib/manual-criteria-confirm');

/** What a prompt confirms, or null. One line only, starting with the word `confirm`. */
function parsePrompt(prompt) {
  if (typeof prompt !== 'string') return null;
  const text = prompt.trim();
  if (text === '' || /[\r\n]/.test(text)) return null;
  const m = /^confirm\s+(\S.*)$/i.exec(text);
  if (!m) return null;
  const rest = m[1].trim();
  const repo = /^repo\s+(\S.*)$/i.exec(rest);
  if (repo) return { kind: 'repo', dir: repo[1].trim() };
  const epic = /^epic\s+(\S+)$/i.exec(rest);
  if (epic) return { kind: 'epic', id: epic[1].trim() };
  const manual = /^manual criteria(?:\s+(\S.*))?$/i.exec(rest);
  if (manual) return { kind: 'manual', words: (manual[1] || '').split(/\s+/).filter(Boolean) };
  return { kind: 'label', label: rest.replace(/\s+/g, ' ').toLowerCase() };
}

function main() {
  const input = readStdinJson();
  const sessionId = input && typeof input.session_id === 'string' ? input.session_id : '';
  const parsed = sessionId ? parsePrompt(input.prompt) : null;
  if (!parsed) process.exit(0);

  let said;
  if (parsed.kind === 'repo') {
    const dir = confirmDirectory(sessionId, parsed.dir);
    said = `out-of-repo edits under ${dir} are allowed for this session`;
  } else if (parsed.kind === 'epic') {
    confirmEpicClose(sessionId, parsed.id);
    said = `closing epic ${parsed.id} is confirmed for this session`;
  } else if (parsed.kind === 'manual') {
    // bw-juap: one typed line covers every id it names, and every bead a selector matches at this moment
    const r = resolveConfirmation(parsed.words, typeof input.cwd === 'string' ? input.cwd : process.cwd());
    if (r.error) {
      process.stdout.write(
        JSON.stringify({
          hookSpecificOutput: {
            hookEventName: 'UserPromptSubmit',
            additionalContext: `The human typed "confirm manual criteria", but the kit recorded nothing: ${r.error}.`,
          },
        })
      );
      return;
    }
    for (const id of r.ids) confirmLabel(sessionId, confirmLabelFor(id));
    said = `manual criteria are allowed for ${r.ids.join(', ')}`;
  } else {
    confirmLabel(sessionId, parsed.label);
    said = `"${parsed.label}" is allowed for this session`;
  }
  process.stdout.write(
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: 'UserPromptSubmit',
        additionalContext: `The human typed a confirmation, recorded by the kit (not by the agent): ${said}. Retry the action that was denied.`,
      },
    })
  );
}

main();
