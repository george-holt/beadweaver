import { useState } from 'preact/hooks';
import type { DispatchView } from '../../src/views/dispatchPanelModel';
import { contextProps } from '../../src/views/beadContext';
import { STATE_LABEL, STATE_MEANING, batchLands, editBatch } from '../../src/views/dispatchPanelModel';
import './planner.css';

/** The "batch is full" / "no slot free" line, which the disabled Add buttons reference (bw-zbuj). */
const FULL_ID = 'planner-full';

/**
 * The slot planner (docs/design/dispatch-views.md §9): slot cards (in session, the batch, free), held
 * cards, the top-18 candidate table and Start N sessions; under it, what finishing the batch frees and the held
 * beads ranked by how many beads finishing each frees (bw-1wr.10). Every area says in words what it is (bw-zbuj). Clicking any card, row or entry selects its
 * bead and focuses its epic. The page holds only the user's edit of the batch; everything else is the posted view.
 */
export function Planner({
  view,
  selectedId,
  onPick,
  onSling,
  pendingBatch,
}: {
  view: DispatchView;
  selectedId?: string;
  /** Select the bead and focus its epic. */
  onPick: (id: string) => void;
  onSling: (ids: string[]) => void;
  /** Pending sling (bw-xuhh AC8): the batch most recently sent, still resolving; unset once every bead in it has. */
  pendingBatch?: { total: number; done: number };
}) {
  const [edited, setEdited] = useState<string[] | undefined>();
  const { planner, slots } = view;
  const batch = editBatch(view, edited, {});
  const lands = batchLands(view, batch);
  const inBatch = new Set(batch);
  const full = batch.length >= slots.free;
  const epicOf = new Map(view.epics.map((e) => [e.id, e]));
  const title = new Map(planner.candidates.map((c) => [c.id, c.title]));

  const candidatesEmpty = planner.candidates.length === 0;
  const inSession = slots.cells.filter((c) => c.id);
  const freeCells = Math.max(0, slots.free - batch.length);
  const sling = () => {
    if (pendingBatch !== undefined || batch.length === 0) {
      return; // a batch already in flight, or nothing picked: a repeat click is a no-op (AC3's shape for a batch).
    }
    onSling(batch);
    setEdited(undefined);
  };

  const noSlots = slots.free === 0;
  const batchFull = !noSlots && full;
  const sessions = (n: number) => `${n} session${n === 1 ? '' : 's'}`;
  const beads = (n: number) => `${n} bead${n === 1 ? '' : 's'}`;
  const startBlocked = pendingBatch === undefined && batch.length === 0;
  const startReason = noSlots ? 'No session slot is free.' : candidatesEmpty ? 'No ready bead to start.' : 'Add a bead to the batch to start.';

  return (
    <section class="planner" aria-label="Slot planner">
      <h2>
        Slot planner{' '}
        <span class="count">
          {slots.free} of {slots.cap} session slots free
        </span>
      </h2>
      <p class="planner-purpose">Choose which ready beads start in the free session slots, each in its own agent session.</p>
      <div class="sr-only" role="status" aria-live="polite">
        {`Batch: ${batch.length} of ${slots.free} slots filled`}
      </div>
      {noSlots && (
        <p class="note planner-full" id={FULL_ID}>
          All session slots are in use. A slot frees when a running session ends.
        </p>
      )}
      {batchFull && (
        <p class="note planner-full" id={FULL_ID}>
          The batch is full. Remove a bead to make room for another.
        </p>
      )}
      <h3 class="planner-heading">Session slots</h3>
      <div class="strip planner-slots" aria-label="Slot cards">
        {inSession.map((c) => (
          <button key={c.id} class="cell slot in-session" aria-pressed={c.id === selectedId} title={`${c.id}: ${c.title}`} {...contextProps(c.id!, c.state)} onClick={() => onPick(c.id!)}>
            ● {c.id} <span class="meta">Running</span>
          </button>
        ))}
        {batch.map((id) => (
          <button key={id} class="cell slot batch" aria-pressed={id === selectedId} title={`${id}: ${title.get(id) ?? ''}`} {...contextProps(id, 'ready')} onClick={() => onPick(id)}>
            ▸ {id} <span class="meta">In this batch</span>
          </button>
        ))}
        {Array.from({ length: freeCells }, (_, n) => (
          <div key={`free-${n}`} class="cell slot idle">
            Free
          </div>
        ))}
      </div>
      {view.held.length > 0 && (
        <h3 class="planner-heading">Held beads</h3>
      )}
      {view.held.length > 0 && (
        <p class="note">These beads are already dispatched and are not in a running session. They hold no session slot.</p>
      )}
      {view.held.length > 0 && (
        <div class="strip planner-held" aria-label="Held cards">
          {view.held.map((h) => (
            <button
              key={h.id}
              class={`cell hatch${h.attention ? ' attention' : ''}${h.stale ? ' stale' : ''}`}
              aria-pressed={h.id === selectedId}
              title={`${h.id}: ${h.title} — ${STATE_LABEL[h.state]}: ${STATE_MEANING[h.state]}${h.stale ? ' (claim idle)' : ''}`}
              {...contextProps(h.id, h.state, undefined, false, h.manualClaim)}
              onClick={() => onPick(h.id)}
            >
              ◌ {h.id}
            </button>
          ))}
        </div>
      )}
      {candidatesEmpty ? (
        <p class="note">No ready beads: every open bead is waiting, held or running. Next: open the Dispatch panel and clear what blocks a bead.</p>
      ) : (
        <div class="planner-batch-note">
          {edited === undefined ? (
            <p class="note">{`Beadweaver suggested this batch: the top ${planner.batch.length} ready beads by rank (${planner.rankMode === 'epic' ? 'epic-first' : 'priority-first'}).`}</p>
          ) : (
            <p class="note">
              The user edited this batch.{' '}
              <button class="secondary" onClick={() => setEdited(undefined)}>
                Reset to suggestion
              </button>
            </p>
          )}
        </div>
      )}
      {!candidatesEmpty && (
        <table class="candidates">
          <caption class="sr-only">Top {planner.candidates.length} ready beads by rank</caption>
          <thead>
            <tr>
              <th>Rank</th>
              <th>Priority</th>
              <th>Bead</th>
              <th>Epic</th>
              <th>Frees</th>
              <th>In batch</th>
            </tr>
          </thead>
          <tbody>
            {planner.candidates.map((c) => {
              const epic = c.epicId ? epicOf.get(c.epicId) : undefined;
              const chosen = inBatch.has(c.id);
              return (
                <tr key={c.id} class={chosen ? 'chosen' : ''} aria-selected={c.id === selectedId} {...contextProps(c.id, 'ready')}>
                  <td>{c.rank}</td>
                  <td>P{c.effectivePriority}</td>
                  <td>
                    <button class="link" onClick={() => onPick(c.id)}>
                      {c.id}
                    </button>{' '}
                    {c.title}
                  </td>
                  <td>{epic ? `${epic.rank} ${epic.title}` : ''}</td>
                  <td>{c.opens.length}</td>
                  <td>
                    {chosen ? (
                      <button class="secondary" onClick={() => setEdited(editBatch(view, edited, { remove: c.id }))}>
                        Remove
                      </button>
                    ) : (
                      <button class="secondary" disabled={full} aria-describedby={full ? FULL_ID : undefined} onClick={() => setEdited(editBatch(view, edited, { add: c.id }))}>
                        Add
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div class="actions">
        <button
          class={`primary${pendingBatch !== undefined ? ' pending-sling' : ''}`}
          aria-disabled={pendingBatch !== undefined || batch.length === 0}
          aria-busy={pendingBatch !== undefined}
          onClick={sling}
        >
          {pendingBatch !== undefined ? (
            <>
              <span class="codicon codicon-sync spin codicon-modifier-spin" aria-hidden="true" /> {`Starting ${pendingBatch.done} of ${pendingBatch.total}`}
            </>
          ) : (
            `Start ${sessions(batch.length)}`
          )}
        </button>
        {startBlocked && <span class="note planner-reason">{startReason}</span>}
      </div>
      <div class="planner-after">
        <section class="planner-lands" aria-label="Beads freed by this batch">
          <h3>Finishing this batch frees {beads(lands.length)}</h3>
          {lands.length === 0 ? (
            <p class="note">{batch.length === 0 ? 'No batch picked.' : 'Frees nothing on its own.'}</p>
          ) : (
            <ul>
              {lands.map((r) => (
                <li key={r.id} aria-selected={r.id === selectedId}>
                  <button class="link" {...contextProps(r.id, r.state ?? 'waiting')} onClick={() => onPick(r.id)}>
                    {r.id}
                  </button>{' '}
                  {r.title}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section class="planner-valve" aria-label="Held beads that free the most work">
          <h3>Held beads that free the most work</h3>
          <p class="note">Finishing these unblocks waiting beads without starting a session.</p>
          {planner.valve.length === 0 ? (
            <p class="note">Nothing held.</p>
          ) : (
            <ol>
              {planner.valve.map((e) => (
                <li key={e.id} aria-selected={e.id === selectedId}>
                  <button class="link" {...contextProps(e.id, e.state)} onClick={() => onPick(e.id)}>
                    {e.id}
                  </button>{' '}
                  {e.title} <span class="meta">{STATE_LABEL[e.state]}</span> <span class="frees">frees {e.frees}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </section>
  );
}
