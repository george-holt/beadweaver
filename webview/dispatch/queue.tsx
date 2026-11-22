import { useEffect, useRef } from 'preact/hooks';
import type { QueueList } from '../../src/views/queueFold';

/** A request to show the queue list (bw-szyr.5): the epic to narrow it to (none: every group); `n` makes a repeat request count as new. */
export interface QueueRequest {
  epicId: string | undefined;
  n: number;
}

/**
 * The Dispatch panel's queue list (bw-szyr.5): every queued bead grouped by epic, each with its wait reason, laid out like
 * the sidebar's conveyor (the next starter lowest) and opened scrolled to the bottom, so the beads about to start are
 * what is in view. Narrowed to one epic when a fold row asked for it, with a way back to every group.
 */
export function QueueSection({ queue, request, onSelect, onClose }: { queue: QueueList; request: QueueRequest; onSelect: (id: string) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const groups = request.epicId === undefined ? queue.groups : queue.groups.filter((g) => g.epicId === request.epicId);
  // Starts at the bottom each time it is asked for, but not on every model refresh: the user's place in the list is theirs.
  useEffect(() => {
    const el = box.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [request.n, request.epicId]);
  return (
    <section class="queue-list" aria-label="Queue">
      <header class="queue-head">
        <h3>
          Queue ({queue.total}){request.epicId !== undefined ? ` · ${request.epicId}` : ''}
        </h3>
        <button class="secondary" onClick={onClose}>
          Close
        </button>
      </header>
      <div class="queue-scroll" ref={box}>
        {groups.length === 0 ? (
          <p class="now-empty">Nothing is queued.</p>
        ) : (
          groups.map((g) => (
            <div class="queue-group" key={g.epicId ?? 'none'}>
              <h4>
                {g.epicId ?? 'No epic'}
                {g.epicTitle ? ` ${g.epicTitle}` : ''} ({g.rows.length})
              </h4>
              <ol class="queue-rows">
                {g.rows.map((r) => (
                  <li key={r.id}>
                    <button class="queue-row" title={`${r.id} ${r.title}`} onClick={() => onSelect(r.id)}>
                      <span class="queue-pos">#{r.startPosition}</span> <span class="queue-id">{r.id}</span> <span class="queue-title">{r.title}</span>
                      <span class="queue-wait"> · waiting for {r.waitReason}</span>
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
