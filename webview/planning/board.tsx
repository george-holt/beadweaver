import type { BoardCard, BoardFilter, BoardView } from '../../src/views/planningModel';
import { contextProps } from '../../src/views/beadContext';
import { MoreActions } from '../shared/MoreActions';

/** The Board tab (bw-1wr.3): one column per readiness bucket, filtered by epic and type. The host builds every card. */
export function Board(props: { board: BoardView; onFilter(filter: BoardFilter): void; onOpen(id: string): void }) {
  const { board, onFilter, onOpen } = props;
  const { filter } = board;
  return (
    <div class="board-tab">
      <div class="controls">
        <label class="board-filter">
          Epic
          <select value={filter.epic} onChange={(e) => onFilter({ ...filter, epic: (e.target as HTMLSelectElement).value })}>
            <option value="all">All epics</option>
            {board.epicOptions.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title}
              </option>
            ))}
          </select>
        </label>
        <label class="board-filter">
          Type
          <select value={filter.type} onChange={(e) => onFilter({ ...filter, type: (e.target as HTMLSelectElement).value })}>
            <option value="all">All types</option>
            {board.typeOptions.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div class="board">
        {board.columns.map((c) => (
          <section key={c.bucket} class={`column ${c.bucket}`} aria-label={c.label}>
            <h3>
              {c.label} <span class="count">{c.cards.length}</span>
            </h3>
            <ul>
              {c.cards.map((card) => (
                <Card key={card.id} card={card} onOpen={onOpen} />
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

function Card({ card, onOpen }: { card: BoardCard; onOpen(id: string): void }) {
  const ctx = contextProps(card.id, card.state, card.session, card.terminal, card.manualClaim, false, card.held);
  // The card button and the ⋯ button are siblings (bw-hnwp): a button cannot nest inside a button.
  return (
    <li class="card-item">
      <button class="bead-card" title={`Open ${card.id}`} {...ctx} onClick={() => onOpen(card.id)}>
        <span class="card-head">
          <span class="id">{card.id}</span>
          <span class="meta">
            {card.issueType} · P{card.priority}
          </span>
        </span>
        <span class="card-title">{card.title}</span>
        {card.gate ? <span class="gate">Gate: {card.gate}</span> : null}
        {card.waitingOn > 0 && !card.gate ? <span class="waiting">Waiting on {card.waitingOn}</span> : null}
      </button>
      <MoreActions context={ctx} />
    </li>
  );
}
