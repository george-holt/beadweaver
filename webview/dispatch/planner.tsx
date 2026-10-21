import { useState } from 'preact/hooks';
import type { DispatchView } from '../../src/views/dispatchPanelModel';
import { contextProps } from '../../src/views/beadContext';
import { STATE_LABEL, STATE_MEANING, batchLands, editBatch } from '../../src/views/dispatchPanelModel';
import './planner.css';

/**
 * The slot planner (docs/design/dispatch-views.md §9): slot cards (in session, the batch, free), held
 * cards, the top-18 candidate table and Sling N; under it, what the batch opens when it lands and the held
 * beads ranked by how many beads finishing each frees (bw-1wr.10). Clicking any card, row or entry selects its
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

  const inSession = slots.cells.filter((c) => c.id);
  const freeCells = Math.max(0, slots.free - batch.length);
  const sling = () => {
    if (pendingBatch !== undefined || batch.length === 0) {
      return; // a batch already in flight, or nothing picked: a repeat click is a no-op (AC3's shape for a batch).
    }
    onSling(batch);
    setEdited(undefined);
  };

  return (
    <section class="planner" aria-label="Slot planner">
      <h2>
        Slot planner <span class="count">{slots.free} free of {slots.cap}</span>
      </h2>
      <div class="strip planner-slots" aria-label="Slot cards">
        {inSession.map((c) => (
          <button key={c.id} class="cell slot in-session" aria-pressed={c.id === selectedId} title={`${c.id}: ${c.title}`} {...contextProps(c.id!, c.state)} onClick={() => onPick(c.id!)}>
            ● {c.id}
          </button>
        ))}
        {batch.map((id) => (
          <button key={id} class="cell slot batch" aria-pressed={id === selectedId} title={`${id}: ${title.get(id) ?? ''}`} {...contextProps(id, 'ready')} onClick={() => onPick(id)}>
            ▸ {id} <span class="meta">batch</span>
          </button>
        ))}
        {Array.from({ length: freeCells }, (_, n) => (
          <div key={`free-${n}`} class="cell slot idle">
            free
          </div>
        ))}
      </div>
      {view.held.length > 0 && (
        <div class="strip planner-held" aria-label="Held cards">
          {view.held.map((h) => (
            <button
              key={h.id}
              class={`cell hatch${h.attention ? ' attention' : ''}${h.stale ? ' stale' : ''}`}
              aria-pressed={h.id === selectedId}
              title={`${h.id}: ${h.title} — ${STATE_LABEL[h.state]}: ${STATE_MEANING[h.state]}${h.stale ? ' (stale)' : ''}`}
              {...contextProps(h.id, h.state, undefined, false, h.manualClaim)}
              onClick={() => onPick(h.id)}
            >
              ◌ {h.id}
            </button>
          ))}
        </div>
      )}
      {planner.candidates.length === 0 ? (
        <p class="note">No eligible beads to plan.</p>
      ) : (
        <table class="candidates">
          <caption class="sr-only">Top {planner.candidates.length} eligible beads by rank</caption>
          <thead>
            <tr>
              <th>#</th>
              <th>P</th>
              <th>Bead</th>
              <th>Epic</th>
              <th>Batch</th>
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
                  <td>
                    {chosen ? (
                      <button class="secondary" onClick={() => setEdited(editBatch(view, edited, { remove: c.id }))}>
                        Remove
                      </button>
                    ) : (
                      <button class="secondary" disabled={full} title={full ? 'No free slot left in the batch' : undefined} onClick={() => setEdited(editBatch(view, edited, { add: c.id }))}>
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
              <span class="codicon codicon-sync spin codicon-modifier-spin" aria-hidden="true" /> {`Slinging ${pendingBatch.done} of ${pendingBatch.total}`}
            </>
          ) : (
            `Sling ${batch.length}`
          )}
        </button>
        {edited !== undefined && (
          <button class="secondary" onClick={() => setEdited(undefined)}>
            Reset to suggestion
          </button>
        )}
      </div>
      <div class="planner-after">
        <section class="planner-lands" aria-label="When this batch lands">
          <h3>
            When this batch lands <span class="count">opens {lands.length}</span>
          </h3>
          {lands.length === 0 ? (
            <p class="note">{batch.length === 0 ? 'No batch picked.' : 'Opens nothing on its own.'}</p>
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
        <section class="planner-valve" aria-label="Your queue is the release valve">
          <h3>Your queue is the release valve</h3>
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
