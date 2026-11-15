/**
 * What a dispatched session's pending ask offers the human, and what the session receives back (bw-qjxw.2;
 * docs/design/dispatch-views.md "Asking"). The broker holds the ask; the Needs You tree shows it as a durable entry;
 * this module answers it, from a notification (the attention signal) or from that entry; a question is answered in one
 * form (bw-kahf). Closing a notification or the form answers nothing: only a button, a pick or a submit refuses or
 * allows. No `vscode` import: the UI is `AskUi`.
 */

import { AskDecision, PendingAsk, denial } from '../dispatch/permissionBroker';
import { launchCovers } from '../dispatch/permissions';

/** The few prompts an ask needs, so the logic is tested without a host. Labels in, a label (or text) out; undefined is cancelled. */
export interface AskUi {
  warn(message: string, ...buttons: string[]): PromiseLike<string | undefined>;
  info(message: string): void;
  /** All the questions of one ask at once (bw-kahf); the answers keyed by question text, or undefined when closed unanswered. */
  questionForm(ask: PendingAsk, questions: AskQuestion[]): PromiseLike<Record<string, string> | undefined>;
  /** A permission ask's choices, with editable session prefixes for a shell (bw-wubr); undefined when closed unanswered. */
  permissionForm(ask: PendingAsk, offer: PermissionOffer): PromiseLike<PermissionAnswer | undefined>;
}

/** What the permission form offers: the choice labels, the prefilled session prefixes (shell only), the choice to check first. */
export interface PermissionOffer {
  choices: string[];
  prefixes: string[];
  preselect?: string;
}

/** The choice made in the permission form, and for a session grant the prefixes as edited. */
export interface PermissionAnswer {
  choice: string;
  prefixes?: string[];
}

export interface AskAnswerer {
  answer(beadId: string, toolUseId: string, decision: AskDecision): boolean;
}

const ALLOW_ONCE = 'Allow once';
export const ALLOW_SESSION = 'Allow for this session';
const DENY = 'Deny';
const ANSWER = 'Answer…';
const SHELL_TOOLS: readonly string[] = ['Bash', 'PowerShell'];

export interface AskOption {
  label: string;
  description?: string;
  /** Monospace mock-up or snippet the session attached to the option (AskUserQuestion `preview`). */
  preview?: string;
}

export interface AskQuestion {
  question: string;
  header?: string;
  multiSelect: boolean;
  options: AskOption[];
}

/** What the form submits for one question: the option labels ticked, and the Other text (blank or absent when unused). */
export interface QuestionPick {
  picked: string[];
  other?: string;
}

/** The questions of an AskUserQuestion input, or undefined when it is not that shape. */
export function parseQuestions(input: Record<string, unknown>): AskQuestion[] | undefined {
  const raw = input.questions;
  if (!Array.isArray(raw) || raw.length === 0) {
    return undefined;
  }
  const out: AskQuestion[] = [];
  for (const q of raw as Array<Record<string, unknown>>) {
    if (typeof q?.question !== 'string' || !Array.isArray(q.options)) {
      return undefined;
    }
    const options = (q.options as Array<Record<string, unknown>>)
      .filter((o) => typeof o?.label === 'string')
      .map((o) => ({
        label: o.label as string,
        ...(typeof o.description === 'string' ? { description: o.description } : {}),
        ...(typeof o.preview === 'string' ? { preview: o.preview } : {}),
      }));
    out.push({ question: q.question, ...(typeof q.header === 'string' ? { header: q.header } : {}), multiSelect: q.multiSelect === true, options });
  }
  return out;
}

/**
 * The `answers` an AskUserQuestion allow carries (spike bw-pcvv E9), from what the form submitted — never trusted: every
 * question needs an answer, a single-select takes one, and a label must be one of the question's options. Labels are
 * joined with `, ` in option order, the trimmed Other text last.
 */
export function answersFrom(questions: readonly AskQuestion[], submission: readonly QuestionPick[]): { answers: Record<string, string> } | { error: string } {
  const answers: Record<string, string> = {};
  for (const [i, q] of questions.entries()) {
    const sub = submission[i];
    const picked = sub?.picked ?? [];
    const stray = picked.find((p) => !q.options.some((o) => o.label === p));
    if (stray !== undefined) {
      return { error: `"${stray}" is not an option of "${q.question}".` };
    }
    const other = (sub?.other ?? '').trim();
    const parts = [...q.options.map((o) => o.label).filter((l) => picked.includes(l)), ...(other === '' ? [] : [other])];
    if (parts.length === 0) {
      return { error: `Answer "${q.question}".` };
    }
    if (!q.multiSelect && parts.length > 1) {
      return { error: `"${q.question}" takes one answer.` };
    }
    answers[q.question] = parts.join(', ');
  }
  return { answers };
}

const isQuestion = (ask: PendingAsk): boolean => ask.toolName === 'AskUserQuestion' && parseQuestions(ask.input) !== undefined;

/** What the session wants, in one line: its command, else its file, else its first question, else its input. */
export function askSubject(ask: PendingAsk): string {
  const { command, file_path: file } = ask.input;
  const first = isQuestion(ask) ? parseQuestions(ask.input)![0].question : undefined;
  const what = typeof command === 'string' ? command : typeof file === 'string' ? file : first ?? JSON.stringify(ask.input);
  return what.length > 200 ? `${what.slice(0, 199)}…` : what;
}

/** The command's leading words, up to three, stopping at the first that looks like a path, a quote or a file: the part a rule should cover. */
export function defaultPrefix(command: string): string {
  const words = command.trim().split(/\s+/);
  const keep: string[] = [];
  for (const w of words.slice(0, 3)) {
    if (keep.length > 0 && /[\\/"'`$;|&<>()]|\.\w+$/.test(w)) {
      break;
    }
    keep.push(w);
  }
  return keep.join(' ');
}

/** The command without heredoc bodies and terminators (`<<EOF`, `<<'EOF'`, `<<-EOF`): the body is data, not commands (bw-qygp.3). */
function stripHeredocBodies(command: string): string {
  const out: string[] = [];
  let delimiter: string | undefined;
  let tabs = false;
  for (const line of command.split('\n')) {
    if (delimiter !== undefined) {
      if ((tabs ? line.replace(/^\t+/, '') : line).replace(/\r$/, '') === delimiter) {
        delimiter = undefined;
      }
      continue;
    }
    out.push(line);
    const m = /(?<!<)<<(-?)[ \t]*(['"]?)(\w+)\2/.exec(line);
    if (m) {
      tabs = m[1] === '-';
      delimiter = m[3];
    }
  }
  return out.join('\n');
}

/**
 * The command's segments: Claude Code matches each part joined by `&&`, `||`, `;` or `|` against the rules on its
 * own (bw-avqu), so a rule has to be per segment. Operators inside single or double quotes do not split; `2>&1` is
 * not `&&`. A leading `time` is dropped and `( ... )` is unwrapped (bw-phxb.1); `$( ... )` stays in its segment.
 */
export function splitSegments(command: string): string[] {
  command = stripHeredocBodies(command);
  const out: string[] = [];
  let cur = '';
  let quote = '';
  let substitutions = 0;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (quote) {
      quote = c === quote ? '' : quote;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if ((c === '(' && command[i - 1] === '$') || (c === ')' && substitutions > 0)) {
      substitutions += c === '(' ? 1 : -1;
    } else if (c === ';' || c === '|' || c === '\n' || c === '(' || c === ')' || (c === '&' && command[i + 1] === '&')) {
      if ((c === '|' || c === '&') && command[i + 1] === c) {
        i++;
      }
      out.push(cur);
      cur = '';
      continue;
    }
    cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim().replace(/^time(\s+|$)/, '')).filter((s) => s !== '');
}

/**
 * The prefixes a session rule needs: one per segment, minus `cd` and what the launch rules already allow, without
 * repeats. A command with nothing left (a lone `cd`) keeps its whole-command prefix.
 */
export function sessionPrefixes(command: string, covered: (segment: string) => boolean = launchCovers): string[] {
  const segments = splitSegments(command).filter((s) => !/^cd(\s|$)/.test(s) && !covered(s));
  const prefixes = [...new Set(segments.map(defaultPrefix))];
  return prefixes.length > 0 ? prefixes : [defaultPrefix(command)];
}

/** Why these session prefixes cannot be granted for `command`, or undefined: each must start one of its segments (or the line). */
export function prefixError(command: string, prefixes: readonly string[]): string | undefined {
  const line = command.trim();
  const segments = splitSegments(line);
  const ps = prefixes.map((p) => p.trim()).filter((p) => p !== '');
  if (ps.length === 0) {
    return 'The prefix cannot be empty.';
  }
  return ps.every((p) => segments.some((s) => s.startsWith(p)) || line.startsWith(p)) ? undefined : 'Each prefix must be the start of a command in the line.';
}

/** Allow, and have Claude Code hold a prefix rule for each prefix for the rest of the session (spike bw-pcvv E8). */
export function sessionAllow(ask: PendingAsk, prefix: string | string[]): AskDecision {
  const rules = (Array.isArray(prefix) ? prefix : [prefix]).map((p) => ({ toolName: ask.toolName, ruleContent: `${p}:*` }));
  return { behavior: 'allow', updatedInput: ask.input, updatedPermissions: [{ type: 'addRules', rules, behavior: 'allow', destination: 'session' }] };
}

/** Whether every segment of the ask's command is `cd`, launch-covered, or starts with a granted prefix: Claude Code would not ask. */
function coveredBy(ask: PendingAsk, prefixes: ReadonlySet<string>): boolean {
  const command = ask.input.command;
  if (!SHELL_TOOLS.includes(ask.toolName) || typeof command !== 'string') {
    return false;
  }
  const segments = splitSegments(command);
  return segments.length > 0 && segments.every((s) => /^cd(\s|$)/.test(s) || launchCovers(s) || [...prefixes].some((p) => s === p || s.startsWith(`${p} `)));
}

export class AskPrompter {
  private readonly raised = new Set<string>();
  private pending: readonly PendingAsk[] = [];
  /** Prefixes granted for the session, by `sessionId:toolName`. */
  private readonly granted = new Map<string, Set<string>>();

  constructor(
    private readonly broker: AskAnswerer,
    private readonly ui: AskUi,
  ) {}

  /** Raise a notification for each pending ask not raised before; forget asks that are gone. A closed notification is not raised again. */
  sync(pending: readonly PendingAsk[]): void {
    this.pending = pending;
    const keys = new Set(pending.map(keyOf));
    for (const k of [...this.raised]) {
      if (!keys.has(k)) {
        this.raised.delete(k);
      }
    }
    for (const ask of pending) {
      if (!this.raised.has(keyOf(ask))) {
        this.raised.add(keyOf(ask));
        if (this.allowIfGranted(ask)) {
          continue;
        }
        void this.raise(ask);
      }
    }
  }

  /** The attention signal: a notification with the buttons. Closing it answers nothing; the Needs You entry stays. */
  async raise(ask: PendingAsk): Promise<void> {
    const who = `Dispatched session (${ask.beadId})`;
    if (isQuestion(ask)) {
      const pick = await this.ui.warn(`${who} asks: ${askSubject(ask)}`, ANSWER, DENY);
      if (pick === ANSWER) {
        await this.respond(ask);
      } else if (pick === DENY) {
        await this.deny(ask);
      }
      return;
    }
    const buttons = this.actions(ask);
    const grant = buttons.includes(ALLOW_SESSION) ? ` "${ALLOW_SESSION}" lets it run commands starting with a prefix the user confirms.` : '';
    const pick = await this.ui.warn(`${who} wants to run ${ask.toolName}: ${askSubject(ask)}${grant}`, ...buttons);
    if (pick !== undefined) {
      await this.act(ask, pick);
    }
  }

  /** From the Needs You entry: the same choices in the permission form (bw-wubr), or the questions in one form. Closing answers nothing. */
  async respond(ask: PendingAsk): Promise<void> {
    const questions = isQuestion(ask) ? parseQuestions(ask.input) : undefined;
    if (questions) {
      await this.askQuestions(ask, questions);
      return;
    }
    await this.permissionForm(ask);
  }

  async deny(ask: PendingAsk): Promise<void> {
    this.send(ask, denial(ask, 'denied'));
  }

  private actions(ask: PendingAsk): string[] {
    return SHELL_TOOLS.includes(ask.toolName) && typeof ask.input.command === 'string' ? [ALLOW_ONCE, ALLOW_SESSION, DENY] : [ALLOW_ONCE, DENY];
  }

  private async act(ask: PendingAsk, pick: string): Promise<void> {
    if (pick === DENY) {
      await this.deny(ask);
    } else if (pick === ALLOW_ONCE) {
      this.send(ask, { behavior: 'allow', updatedInput: ask.input });
    } else if (pick === ALLOW_SESSION) {
      await this.permissionForm(ask, ALLOW_SESSION);
    }
  }

  /** The permission form (bw-wubr): its choice is acted on; session prefixes are re-checked, and refused ones send nothing. */
  private async permissionForm(ask: PendingAsk, preselect?: string): Promise<void> {
    const choices = this.actions(ask);
    const command = String(ask.input.command ?? '').trim();
    const offer: PermissionOffer = { choices, prefixes: choices.includes(ALLOW_SESSION) ? sessionPrefixes(command) : [], ...(preselect ? { preselect } : {}) };
    const answer = await this.ui.permissionForm(ask, offer);
    if (answer === undefined || !choices.includes(answer.choice)) {
      return;
    }
    if (answer.choice !== ALLOW_SESSION) {
      await this.act(ask, answer.choice);
      return;
    }
    const prefixes = (answer.prefixes ?? []).map((p) => p.trim()).filter((p) => p !== '');
    if (prefixError(command, prefixes) !== undefined) {
      return;
    }
    this.send(ask, sessionAllow(ask, prefixes));
    const key = `${ask.sessionId}:${ask.toolName}`;
    this.granted.set(key, new Set([...(this.granted.get(key) ?? []), ...prefixes]));
    for (const other of this.pending) {
      if (keyOf(other) !== keyOf(ask)) {
        this.allowIfGranted(other);
      }
    }
  }

  /** Answer allow, with no toast, an ask whose session already holds a grant that covers every segment. */
  private allowIfGranted(ask: PendingAsk): boolean {
    const prefixes = this.granted.get(`${ask.sessionId}:${ask.toolName}`);
    if (!prefixes || !coveredBy(ask, prefixes)) {
      return false;
    }
    return this.broker.answer(ask.beadId, ask.toolUseId, { behavior: 'allow', updatedInput: ask.input });
  }

  private async askQuestions(ask: PendingAsk, questions: AskQuestion[]): Promise<void> {
    const answers = await this.ui.questionForm(ask, questions);
    if (answers !== undefined) {
      this.send(ask, { behavior: 'allow', updatedInput: { ...ask.input, answers } });
    }
  }

  private send(ask: PendingAsk, decision: AskDecision): void {
    if (!this.broker.answer(ask.beadId, ask.toolUseId, decision)) {
      this.ui.info(`${ask.beadId}: the session is no longer waiting for that answer; nothing was sent.`);
    }
  }
}

const keyOf = (ask: PendingAsk): string => `${ask.beadId}\0${ask.toolUseId}`;
