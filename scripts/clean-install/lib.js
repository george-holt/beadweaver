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

module.exports = { parseEvents, hookCounts, toolCalls, wereParallel, initOf, diffRuns };
