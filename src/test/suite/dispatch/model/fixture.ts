import { Issue } from '../../../../backend/types';

export const NOW = Date.parse('2026-10-10T00:00:00Z');
export const DAY = 24 * 60 * 60 * 1000;

/** An open, well-formed task; override what a test cares about. */
export function bead(id: string, over: Partial<Issue> = {}): Issue {
  return {
    id,
    title: `T ${id}`,
    status: 'open',
    priority: 2,
    issueType: 'task',
    acceptanceCriteria: 'does the thing',
    createdAt: '2026-10-09T00:00:00Z',
    updatedAt: '2026-10-09T00:00:00Z',
    dependencies: [],
    ...over,
  };
}

export const blocks = (...ids: string[]) => ids.map((dependsOnId) => ({ dependsOnId, type: 'blocks' }));

const longAgo = new Date(NOW - 10 * DAY).toISOString();

/**
 * A synthetic store in this repo's own conventions (no real project data). Two epics (`bw-e2` is
 * more urgent, so it orders first), every §4.1 state, a leftover draft label, a gate-labelled bead, a bead with no
 * acceptance criteria, a cross-epic block (`bw-xblk` in e2 waits on `bw-r2` in e1), a dependency
 * cycle, a spike between a task and its epic, a deferred bead, a decision (a container, not work)
 * and a closed bead. `bw-run` is the only bead with a live session.
 */
export function syntheticIssues(): Issue[] {
  const held = (id: string, label: string, over: Partial<Issue> = {}) =>
    bead(id, { status: 'in_progress', labels: [label], parent: 'bw-e1', ...over });
  return [
    bead('bw-e1', { issueType: 'epic', priority: 1, createdAt: '2026-10-01T00:00:00Z', title: 'Alpha', description: 'First line.\nMore.' }),
    bead('bw-e2', { issueType: 'epic', priority: 0, createdAt: '2026-10-02T00:00:00Z', title: 'Beta', description: 'Beta capstone' }),
    bead('bw-dec', { issueType: 'decision', parent: 'bw-e1' }),
    bead('bw-done', { status: 'closed', parent: 'bw-e1' }),

    held('bw-run', 'dispatch-running'),
    held('bw-lost', 'dispatch-running'),
    held('bw-input', 'dispatch-needs-input'),
    held('bw-fail', 'dispatch-failed', { updatedAt: longAgo }),
    held('bw-merge', 'dispatch-needs-merge'),
    // Taken over from a live dispatcher session (not a manual claim, bw-vsnu): carries the sling record a takeover keeps.
    held('bw-yours', 'dispatch-human', { updatedAt: longAgo, metadata: { dispatch_sling: '2026-10-01T00:00:00Z/r1', dispatch_session: 'd-yours' } }),
    bead('bw-out', { status: 'in_progress', parent: 'bw-e1' }),

    bead('bw-draft', { labels: ['draft'], parent: 'bw-e1' }),
    bead('bw-gate', { labels: ['needs-design'], parent: 'bw-e1' }),
    bead('bw-noac', { acceptanceCriteria: '', parent: 'bw-e1' }),
    bead('bw-def', { status: 'deferred' }),

    bead('bw-r1', { priority: 2, parent: 'bw-e1' }),
    bead('bw-r2', { priority: 3, parent: 'bw-e1' }),
    bead('bw-xblk', { priority: 0, parent: 'bw-e2', dependencies: blocks('bw-r2') }),
    bead('bw-x1', { priority: 1, parent: 'bw-e2' }),
    bead('bw-x2', { priority: 4, parent: 'bw-e2' }),
    bead('bw-spk', { issueType: 'spike', priority: 2, parent: 'bw-e2' }),
    bead('bw-kid', { priority: 3, parent: 'bw-spk' }),
    bead('bw-n1', { priority: 0 }),

    bead('bw-c1', { dependencies: blocks('bw-c2') }),
    bead('bw-c2', { dependencies: blocks('bw-c1') }),
  ];
}

export const LIVE_SESSIONS: ReadonlySet<string> = new Set(['bw-run']);
