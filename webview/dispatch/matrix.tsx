import { Fragment } from 'preact';
import { useMemo } from 'preact/hooks';
import { contextProps } from '../../src/views/beadContext';
import type { MatrixView } from '../../src/views/matrixModel';
import type { BeadColumn, EpicRow } from '../../src/views/dispatchPanelModel';
import { BeadWhy } from './components';
import './matrix.css';

type Select = (id: string) => void;

const STRIPE_OF = (epics: readonly EpicRow[], id: string): string => epics.find((e) => e.id === id)?.stripe ?? 'neutral';

/**
 * The dependency matrix (DSM, docs/design/dependency-graph.md option E; bw-uczr.10): every open bead as
 * both a row and a column, in `matrix.beads`' order (epics in dependency order, then by `steps` so a
 * dependency sits below the diagonal, decision bw-pwtv). Epic blocks are outlined; a whole-epic wait draws
 * a grey bar across that epic's columns, in the hatch pattern held states already use (colour is never the
 * only signal); a dependency the chosen order could not satisfy (almost always one side of a cycle) is
 * flagged with a dashed ring, in both marks and hatch. Clicking a row (or Up/Down, once a row is selected)
 * selects it, highlighting its row and column; the panel beside the grid reuses `BeadWhy` -- the same
 * waits-on/unblocks summary the Beads list and Peek already show -- so the three views can't disagree.
 */
export function Matrix({ matrix, epics, selected, onSelect }: { matrix: MatrixView; epics: readonly EpicRow[]; selected?: BeadColumn; onSelect: Select }) {
  const { beads, epics: blocks, cells, epicWaits } = matrix;
  const selectedIndex = selected ? beads.findIndex((b) => b.id === selected.id) : -1;

  const cellAt = useMemo(() => {
    const m = new Map<string, (typeof cells)[number]>();
    for (const c of cells) {
      m.set(`${c.row}:${c.col}`, c);
    }
    return m;
  }, [cells]);
  const waitsByRow = useMemo(() => {
    const m = new Map<number, (typeof epicWaits)[number][]>();
    for (const w of epicWaits) {
      (m.get(w.row) ?? m.set(w.row, []).get(w.row)!).push(w);
    }
    return m;
  }, [epicWaits]);
  const epicOfCol = useMemo(() => {
    const byCol = new Array<(typeof blocks)[number]>(beads.length);
    for (const block of blocks) {
      for (let i = block.start; i < block.end; i++) {
        byCol[i] = block;
      }
    }
    return byCol;
  }, [blocks, beads.length]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (selectedIndex < 0 || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) {
      return;
    }
    const next = selectedIndex + (e.key === 'ArrowDown' ? 1 : -1);
    if (next >= 0 && next < beads.length) {
      onSelect(beads[next].id);
      e.preventDefault();
    }
  };

  if (beads.length === 0) {
    return <p class="note">No open beads.</p>;
  }

  return (
    <div class="matrix-view">
      <div class="matrix-scroll" role="grid" aria-label="Dependency matrix" tabIndex={0} onKeyDown={onKeyDown}>
        {/* Explicit column widths (bw-uczr.12): under table-layout: fixed the browser otherwise takes them from
            the first row, the epic band, whose cells span several columns -- uneven bead columns and labels
            spilling over the cells. The table's own width is the sum, since fixed layout needs a non-auto width. */}
        <table class="matrix-grid" style={{ width: `calc(var(--matrix-row-col) + ${beads.length} * var(--matrix-cell))` }}>
          <colgroup>
            <col class="row-col" />
            {beads.map((b) => (
              <col key={b.id} class="cell-col" />
            ))}
          </colgroup>
          <thead>
            <tr class="epic-band-row">
              <th class="corner" />
              {blocks.map((b) => (
                <th key={b.id} class={`epic-band stripe-${STRIPE_OF(epics, b.id)}`} colSpan={b.end - b.start} title={b.title}>
                  <span>{b.title}</span>
                </th>
              ))}
            </tr>
            <tr>
              <th class="corner" />
              {beads.map((b, col) => (
                <th key={b.id} class={`col-head${col === selectedIndex ? ' hi' : ''}`} title={`${b.id} ${b.title}`}>
                  <span>{b.id}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {blocks.map((block) => (
              <Fragment key={block.id}>
                <tr class={`epic-row-label stripe-${STRIPE_OF(epics, block.id)}`}>
                  <th colSpan={beads.length + 1}>{block.title}</th>
                </tr>
                {beads.slice(block.start, block.end).map((b, i) => {
                  const row = block.start + i;
                  const hiRow = row === selectedIndex;
                  const waits = waitsByRow.get(row) ?? [];
                  return (
                    <tr key={b.id} class={hiRow ? 'hi' : undefined}>
                      <th scope="row" class={`row-head${hiRow ? ' hi' : ''}`} {...contextProps(b.id, b.state, b.session, b.terminal === true, b.manualClaim)} onClick={() => onSelect(b.id)}>
                        <span class={`codicon codicon-${b.look.icon}`} aria-hidden="true" />
                        <span class="row-id">{b.id}</span> <span class="row-title">{b.title}</span>
                      </th>
                      {beads.map((_, col) => {
                        const cell = cellAt.get(`${row}:${col}`);
                        const wait = waits.find((w) => col >= w.colStart && col < w.colEnd);
                        const colEpic = epicOfCol[col]?.id;
                        const diag = row === col;
                        const sameBlock = colEpic === block.id && col >= block.start && col < block.end;
                        const edge = sameBlock ? (col === block.start ? ' edge-l' : '') + (col === block.end - 1 ? ' edge-r' : '') + (row === block.start ? ' edge-t' : '') + (row === block.end - 1 ? ' edge-b' : '') : '';
                        const classes = ['cell', diag ? 'diag' : '', row === selectedIndex || col === selectedIndex ? 'hi' : '', edge, wait ? ' wait' + (wait.againstOrder ? ' against' : '') : ''].join(' ');
                        const title = cell ? `${cell.from} → ${cell.to}${cell.againstOrder ? ' (against the order)' : ''}` : wait ? `${wait.to} waits on the whole epic ${wait.epicId}${wait.againstOrder ? ' (against the order)' : ''}` : undefined;
                        return (
                          <td key={col} class={classes} title={title}>
                            {cell && <span class={`mark ${cell.crossEpic ? 'cross' : 'within'}${cell.againstOrder ? ' against' : ''}`} />}
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {selected && (
        <aside class="matrix-detail" aria-label={`Bead ${selected.id}`}>
          <h3>{selected.title}</h3>
          <p class="meta">{selected.id}</p>
          <BeadWhy column={selected} epics={epics as EpicRow[]} onSelect={onSelect} />
        </aside>
      )}
    </div>
  );
}
