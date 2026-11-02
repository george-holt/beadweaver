import type { ActiveBeadsGroupNode, BeadNode } from '../../src/views/dispatchTreeModel';
import type { BeadRow, Candidate } from '../../src/views/dispatchPanelModel';
import { contextProps } from '../../src/views/beadContext';
import type { AskNode, NeedsYouChild } from '../../src/views/needsYouModel';
import type { NowLandedBead, NowNeighbour, NowNeighbourhood, NowView } from '../../src/views/nowModel';
import { isPending } from '../../src/views/pendingSling';
import type { FailureMap, PendingMap } from '../../src/views/pendingSling';
import './now.css';

/** What a row needs to select its bead and, once selected, show its one hop (bw-vkgh.3). */
interface RowActions {
  onSelect: (id: string) => void;
  onShowInGraph: (id: string) => void;
  /** The selected bead's one hop, from the model; drawn under that bead's own row only. */
  hop?: NowNeighbourhood;
  /** Every bead's facts by id, so a row carries the same context menu as its graph card (bw-jpbr). */
  beads: ReadonlyMap<string, BeadRow>;
}

function HopList({ label, refs, onSelect }: { label: string; refs: readonly NowNeighbour[]; onSelect: (id: string) => void }) {
  return (
    <div class="now-hop-list" aria-label={label}>
      <span class="now-hop-label">{label}</span>
      {refs.length === 0 ? (
        <span class="now-hop-none">nothing</span>
      ) : (
        <ul>
          {refs.map((r) => (
            <li key={r.id}>
              <button class="now-hop-ref" title={`${r.id} ${r.title}`} onClick={() => onSelect(r.id)}>
                {r.id} {r.title}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A selected Now card's one hop, inline under it (bw-vkgh.3): what it waits on, what it unblocks, and Show in graph. */
function Hop({ hop, onSelect, onShowInGraph }: { hop: NowNeighbourhood; onSelect: (id: string) => void; onShowInGraph: (id: string) => void }) {
  return (
    <div class="now-hop">
      <HopList label="Waits on" refs={hop.waitsOn} onSelect={onSelect} />
      <HopList label="Unblocks" refs={hop.unblocks} onSelect={onSelect} />
      <button class="secondary now-show-in-graph" onClick={() => onShowInGraph(hop.id)}>
        Show in graph
      </button>
    </div>
  );
}

/** One row shared by every Now tab column: an id, an icon, and the label/description a `BeadNode`-shaped
 * entry already carries (bw-vkgh.2: Waiting on you and Working read `needsYouModel.ts`/`dispatchTreeModel.ts`
 * straight, so this is the one place that draws their shared shape). */
function Row({ node, onSelect, onShowInGraph, hop, beads }: { node: BeadNode | NeedsYouChild | AskNode } & RowActions) {
  const selected = hop?.id === node.id;
  const b = beads.get(node.id);
  // An ask row stands for its bead too; a row for a bead the model no longer tracks gets no menu.
  const ctx = b ? contextProps(b.id, b.state, b.session, b.terminal === true, b.manualClaim, false, b.held, b.ended === true, b.stalled === true) : {};
  return (
    <li>
      <button class={`now-row${selected ? ' selected' : ''}`} title={node.tooltip} aria-pressed={selected} {...ctx} onClick={() => onSelect(node.id)}>
        {node.icon && <span class={`codicon codicon-${node.icon}`} aria-hidden="true" />}
        <span class="now-row-text">
          <span class="now-row-label">{node.label}</span>
          <span class="now-row-desc">{node.description}</span>
        </span>
      </button>
      {selected && <Hop hop={hop!} onSelect={onSelect} onShowInGraph={onShowInGraph} />}
    </li>
  );
}

/** Needs You (bw-rjtj): one flat list, the same rows as the sidebar's Active Beads pane, each with its own state's icon. */
function NeedsYouColumn({ rows, ...actions }: { rows: readonly (NeedsYouChild | AskNode)[] } & RowActions) {
  return (
    <section class="now-col now-needsyou" aria-label="Needs You">
      <h3>Needs You</h3>
      {rows.length === 0 ? (
        <p class="now-empty">Nothing needs you right now.</p>
      ) : (
        <ul>
          {rows.map((c) => (
            <Row key={'treeId' in c ? c.treeId : c.id} node={c} {...actions} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Working (bw-eptd.7): the system's move, each row naming its own state. */
function WorkingColumn({ group, ...actions }: { group: ActiveBeadsGroupNode } & RowActions) {
  return (
    <section class="now-col now-inflight" aria-label="Working">
      <h3>Working</h3>
      {group.children.length === 0 ? (
        <p class="now-empty">Nothing is being worked on right now.</p>
      ) : (
        <ul>
          {group.children.map((c) => (
            <Row key={c.id} node={c} {...actions} />
          ))}
        </ul>
      )}
    </section>
  );
}

function LandedRow({ bead, onSelect }: { bead: NowLandedBead; onSelect: (id: string) => void }) {
  return (
    <li>
      <button class={`now-row now-landed-row${bead.isNew ? ' now-new' : ''}`} onClick={() => onSelect(bead.id)}>
        <span class="now-row-text">
          <span class="now-row-label">
            {bead.isNew && (
              <span class="now-new-badge" title="Landed since you last looked at Now">
                new
              </span>
            )}
            {bead.id} {bead.title}
          </span>
          <span class="now-row-desc">
            {bead.age}
            {bead.unblocked.length > 0 ? ` · unblocked ${bead.unblocked.length} → now ready (${bead.unblocked.join(', ')})` : ''}
          </span>
        </span>
      </button>
    </li>
  );
}

function DoneColumn({ landed, cleanups, ...actions }: { landed: readonly NowLandedBead[]; cleanups: readonly BeadNode[] } & RowActions) {
  const { onSelect } = actions;
  return (
    <section class="now-col now-landed" aria-label="Done">
      <h3>Done (4h)</h3>
      {landed.length === 0 && cleanups.length === 0 ? (
        <p class="now-empty">Nothing has landed in the last 4 hours.</p>
      ) : (
        <ul>
          {cleanups.map((c) => (
            <Row key={c.id} node={c} {...actions} />
          ))}
          {landed.map((b) => (
            <LandedRow key={b.id} bead={b} onSelect={onSelect} />
          ))}
        </ul>
      )}
    </section>
  );
}

function UpNextStrip({
  candidates,
  onSling,
  onOpenPlanner,
  pending,
  failures,
}: {
  candidates: readonly Candidate[];
  onSling: (id: string) => void;
  onOpenPlanner: () => void;
  pending: PendingMap;
  failures: FailureMap;
}) {
  const shown = candidates.slice(0, 5);
  return (
    <section class="now-upnext" aria-label="Up next">
      <h3>Up next</h3>
      {shown.length === 0 ? (
        <p class="now-empty">Nothing is eligible to start.</p>
      ) : (
        <ul>
          {shown.map((c) => {
            const busy = isPending(pending, c.id);
            const failure = !busy ? failures[c.id] : undefined;
            return (
              <li key={c.id}>
                <span class="now-upnext-title" title={`${c.id} ${c.title}`}>
                  #{c.rank} {c.title}
                </span>
                <button class={busy ? 'primary pending-sling' : 'primary'} aria-busy={busy} aria-disabled={busy} onClick={() => onSling(c.id)}>
                  {busy ? (
                    <>
                      <span class="codicon codicon-sync spin codicon-modifier-spin" aria-hidden="true" /> Starting…
                    </>
                  ) : (
                    'Start'
                  )}
                </button>
                {failure && <span class="now-sling-failed">{failure}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <button class="secondary" onClick={onOpenPlanner}>
        Start…
      </button>
    </section>
  );
}

/**
 * The Now tab (docs/design/dispatch-views.md "Now view", bw-vkgh.2): the three visible groups (bw-eptd.7) as columns,
 * Waiting on you, Working and Done, built from the same grouping as the sidebar's Active Beads pane, plus the Up next
 * strip. Selecting a row selects
 * that bead the same way every other list in this page does, and draws its one hop under it (bw-vkgh.3):
 * what it waits on, what it unblocks, and Show in graph.
 */
export function NowTab({
  nowView,
  beads,
  upNext,
  onSelect,
  onShowInGraph,
  onSling,
  onOpenPlanner,
  pending,
  failures,
}: {
  nowView: NowView;
  beads: readonly BeadRow[];
  upNext: readonly Candidate[];
  onSelect: (id: string) => void;
  onShowInGraph: (id: string) => void;
  onSling: (id: string) => void;
  onOpenPlanner: () => void;
  pending: PendingMap;
  failures: FailureMap;
}) {
  const byId = new Map(beads.map((b) => [b.id, b]));
  return (
    <div class="now-page">
      <div class="now-cols">
        <NeedsYouColumn rows={nowView.needsYou} onSelect={onSelect} onShowInGraph={onShowInGraph} hop={nowView.selected} beads={byId} />
        <WorkingColumn group={nowView.working} onSelect={onSelect} onShowInGraph={onShowInGraph} hop={nowView.selected} beads={byId} />
        <DoneColumn landed={nowView.done} cleanups={nowView.cleanups} onSelect={onSelect} onShowInGraph={onShowInGraph} beads={byId} />
      </div>
      <UpNextStrip candidates={upNext} onSling={onSling} onOpenPlanner={onOpenPlanner} pending={pending} failures={failures} />
    </div>
  );
}
