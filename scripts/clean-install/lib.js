'use strict';
// Reading and comparing `claude -p --output-format stream-json --include-hook-events` output for the clean-install
// check (docs/design/clean-install.md section 1). Pure: no process, no files.

/** Hook events that fire once per tool call, so their count scales with how many calls the model made. */
const TOOL_HOOKS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'PermissionDenied']);

function parseEvents(text) {
  const events = [];
  for (const line of text.split('\n')) {
    try {
      events.push(JSON.parse(line));
    } catch {
      // blank line or non-JSON output: not an event
    }
  }
  return events;
}

const blocks = (e) => (Array.isArray(e.message && e.message.content) ? e.message.content : []);

/** `hook_started` events by `hook_event`. They name no command or scope, so scope is told by comparing runs. */
function hookCounts(events) {
  const counts = {};
  for (const e of events) {
    if (e.type === 'system' && e.subtype === 'hook_started') {
      counts[e.hook_event] = (counts[e.hook_event] || 0) + 1;
    }
  }
  return counts;
}

const flatten = (c) => (Array.isArray(c) ? c.map((p) => (typeof p === 'string' ? p : p.text || '')).join('') : String(c ?? ''));

/** Each tool call with its result, in call order. */
function toolCalls(events) {
  const calls = [];
  for (const e of events) {
    for (const b of blocks(e)) {
      if (e.type === 'assistant' && b.type === 'tool_use') {
        calls.push({ id: b.id, name: b.name, input: b.input, isError: false, text: '' });
      } else if (e.type === 'user' && b.type === 'tool_result') {
        const call = calls.find((c) => c.id === b.tool_use_id);
        if (call) {
          call.isError = b.is_error === true;
          call.text = flatten(b.content);
        }
      }
    }
  }
  return calls;
}

/** Whether the model issued two tool calls in one message (the stream splits a message's blocks into separate events). */
function wereParallel(events) {
  const perMessage = new Map();
  for (const e of events) {
    if (e.type !== 'assistant') continue;
    const n = blocks(e).filter((b) => b.type === 'tool_use').length;
    perMessage.set(e.message.id, (perMessage.get(e.message.id) || 0) + n);
  }
  return [...perMessage.values()].some((n) => n > 1);
}

function initOf(events) {
  return events.find((e) => e.type === 'system' && e.subtype === 'init') || {};
}

const setDiff = (what, a, b) => {
  const out = [];
  for (const x of b.filter((v) => !a.includes(v))) out.push(`${what} only in run B: ${x}`);
  for (const x of a.filter((v) => !b.includes(v))) out.push(`${what} only in run A: ${x}`);
  return out;
};

/** What differs between two runs of the same scenario: hooks fired, commands and agents loaded, permission mode. Empty = identical. */
function diffRuns(a, b) {
  const out = [];
  const [ha, hb] = [hookCounts(a), hookCounts(b)];
  const [ca, cb] = [toolCalls(a).length, toolCalls(b).length];
  for (const event of new Set([...Object.keys(ha), ...Object.keys(hb)])) {
    const [na, nb] = [ha[event] || 0, hb[event] || 0];
    const same = TOOL_HOOKS.has(event) && ca > 0 && cb > 0 ? na * cb === nb * ca : na === nb;
    if (!same) out.push(`${event} hook_started: ${na} in run A over ${ca} tool calls, ${nb} in run B over ${cb}`);
  }
  const [ia, ib] = [initOf(a), initOf(b)];
  out.push(...setDiff('slash command', ia.slash_commands || [], ib.slash_commands || []));
  out.push(...setDiff('agent', ia.agents || [], ib.agents || []));
  if (ia.permissionMode !== ib.permissionMode) out.push(`permissionMode: ${ia.permissionMode} in run A, ${ib.permissionMode} in run B`);
  return out;
}


const hooksOf = (settings) => Object.entries((settings && settings.hooks) || {});

/** A hook's script name for messages: the word after run.js in a kit command, else the whole command. */
const hookLabel = (command) => (/run\.js"?\s+(\S+)\s*$/.exec(command) || [, command])[1];

/**
 * How many `hook_started` events each event should produce for a session that made tool calls named `toolNames`, given the
 * settings it ran under (bw-rcxh.10). A tool event counts each hook whose matcher fully matches the tool's name (an empty
 * matcher matches all); every other event counts all its hooks once. Events with no hooks are left out.
 */
function expectedHookStarts(settings, toolNames) {
  const expected = {};
  for (const [event, groups] of hooksOf(settings)) {
    for (const g of groups) {
      const n = (g.hooks || []).length;
      const times = TOOL_HOOKS.has(event) ? toolNames.filter((t) => !g.matcher || new RegExp(`^(?:${g.matcher})$`).test(t)).length : 1;
      if (n * times > 0) expected[event] = (expected[event] || 0) + n * times;
    }
  }
  return expected;
}

/** Where a run's hook_started counts differ from `expected`, one message per event; empty = they match. */
function kitHookMismatches(expected, events) {
  const counts = hookCounts(events);
  const out = [];
  for (const event of [...Object.keys(expected), ...Object.keys(counts).filter((e) => !(e in expected))]) {
    const [want, saw] = [expected[event] || 0, counts[event] || 0];
    if (want !== saw) out.push(`${event}: expected ${want} hook_started, saw ${saw}`);
  }
  return out;
}

/** The hooks of `fragment` that `installed` settings do not register, as "<event>: <script>". */
function missingKitHooks(fragment, installed) {
  const out = [];
  for (const [event, groups] of hooksOf(fragment)) {
    const have = new Set(((installed && installed.hooks && installed.hooks[event]) || []).flatMap((g) => (g.hooks || []).map((h) => h.command)));
    for (const g of groups) for (const h of g.hooks || []) if (!have.has(h.command)) out.push(`${event}: ${hookLabel(h.command)}`);
  }
  return out;
}

module.exports = { parseEvents, hookCounts, toolCalls, wereParallel, initOf, diffRuns, expectedHookStarts, kitHookMismatches, missingKitHooks };
