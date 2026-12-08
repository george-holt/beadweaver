import type { OptionCard, OptionsView } from '../../src/views/planningModel';

/**
 * The Options tab (bw-1wr.18): the top eligible beads as cards in stack-rank order, each with a value bar, its OPENS
 * count and the value forgone by not choosing the best alternative. The host builds every number; Sling uses the
 * Dispatch panel's own sling message.
 */
export function Options(props: { options: OptionsView; onOpen(id: string): void; onSling(id: string): void }) {
  const { options, onOpen, onSling } = props;
  if (options.cards.length === 0) {
    return <p class="note">Nothing eligible to start.</p>;
  }
  const max = Math.max(1, ...options.cards.map((c) => c.value));
  return (
    <ol class="option-cards">
      {options.cards.map((c, n) => (
        <OptionCardView key={c.id} card={c} position={n + 1} max={max} onOpen={onOpen} onSling={onSling} />
      ))}
    </ol>
  );
}

function OptionCardView(props: { card: OptionCard; position: number; max: number; onOpen(id: string): void; onSling(id: string): void }) {
  const { card, position, max, onOpen, onSling } = props;
  return (
    <li class="option-card">
      <button class="option-open" title={`${card.id}: ${card.title}`} onClick={() => onOpen(card.id)}>
        <span class="option-rank">{position}</span>
        <span class="id">{card.id}</span>
        <span class="option-title">{card.title}</span>
      </button>
      <div
        class={`option-bar${card.unjudged ? ' unjudged' : ''}`}
        role="img"
        aria-label={`Value ${card.value}${card.unjudged ? ', unjudged' : ''}`}
      >
        <span class="option-fill" style={{ width: `${(card.value / max) * 100}%` }} />
        <span class="option-value">{card.value}</span>
      </div>
      <span class="option-opens">Unblocks {card.opens}</span>
      <span class="option-forgone">{card.forgone > 0 ? `Forgoes ${card.forgone} value` : 'Best value of these'}</span>
      <button class="option-sling" onClick={() => onSling(card.id)}>
        Sling
      </button>
    </li>
  );
}
