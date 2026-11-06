import type { LedgerBlock, LedgerView } from '../../src/views/planningModel';

/**
 * The Ledger tab (bw-1wr.17): in-session and eligible beads as blocks whose area is their share of the total value,
 * an idle-slot strip, and the line 'N slots idle, X value waiting'. The host builds every number; a block with no
 * judgment is hatched, so a guess never reads as a measurement.
 */
export function Ledger(props: { ledger: LedgerView; onOpen(id: string): void }) {
  const { ledger, onOpen } = props;
  const idleSlots = Array.from({ length: ledger.idle }, (_, k) => k);
  return (
    <div class="ledger-tab">
      <p class="ledger-line" role="status">
        {ledger.line}
      </p>
      <div class="ledger-slots" aria-label={`${ledger.inSession} of ${ledger.cap} slots in use`}>
        {ledger.blocks
          .filter((b) => b.inSession)
          .map((b) => (
            <span key={b.id} class="ledger-slot used" title={b.id} />
          ))}
        {idleSlots.map((k) => (
          <span key={`idle-${k}`} class="ledger-slot idle" title="Idle slot" />
        ))}
      </div>
      {ledger.blocks.length === 0 ? (
        <p class="note">Nothing in flight or ready.</p>
      ) : (
        <ul class="ledger-blocks">
          {ledger.blocks.map((b) => (
            <LedgerBlockCell key={b.id} block={b} onOpen={onOpen} />
          ))}
        </ul>
      )}
      {ledger.unjudged > 0 && <p class="note">Hatched blocks are unjudged: they count as value 3 until someone judges them.</p>}
    </div>
  );
}

function LedgerBlockCell({ block, onOpen }: { block: LedgerBlock; onOpen(id: string): void }) {
  // The flex-grow is the value share, so block area is proportional to value.
  return (
    <li class="ledger-item" style={{ flex: `${block.area} 1 0` }}>
      <button
        class={`ledger-block${block.inSession ? ' in-session' : ''}${block.unjudged ? ' unjudged' : ''}`}
        title={`${block.id}: ${block.title} (value ${block.value}${block.unjudged ? ', unjudged' : ''})`}
        onClick={() => onOpen(block.id)}
      >
        <span class="id">{block.id}</span>
        <span class="ledger-value">{block.value}</span>
      </button>
    </li>
  );
}
