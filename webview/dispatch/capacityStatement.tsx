/**
 * The weekly capacity statement as one disclosure row (bw-yhzq): a muted caption under the meters (the week and its
 * unused percent, and the unused dollars when known) that opens to the breakdown. A native <button>, so Enter and Space
 * open it and it is focusable; `aria-expanded` tells screen readers its state. The open/closed choice is page state the
 * caller persists (`restoreStatementOpen`).
 */

import type { DispatchView } from '../../src/views/dispatchPanelModel';

/** Reads the persisted choice back; anything but `true` is closed (the statement starts collapsed). */
export const restoreStatementOpen = (raw: unknown): boolean => raw === true;

export function CapacityStatementRow({
  statement,
  open,
  onToggle,
}: {
  statement: NonNullable<DispatchView['capacityStatement']>;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div class="capacity-statement">
      <button type="button" class="capacity-statement-row" aria-expanded={open ? 'true' : 'false'} aria-controls="capacity-statement-detail" onClick={onToggle}>
        <span class={`codicon codicon-chevron-${open ? 'down' : 'right'}`} aria-hidden="true" />
        <span class="capacity-statement-text">{statement.row}</span>
      </button>
      {open && (
        <ul class="capacity-statement-detail" id="capacity-statement-detail" aria-label="Weekly capacity statement">
          {statement.detail.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
