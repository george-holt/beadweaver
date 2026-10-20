import type { ActiveBeadsGroupNode, BeadNode } from '../../src/views/dispatchTreeModel';
import type { Candidate } from '../../src/views/dispatchPanelModel';
import type { AskNode, FirstMoveGroupNode, NeedsYouChild } from '../../src/views/needsYouModel';
import type { NowLandedBead, NowView } from '../../src/views/nowModel';
import { isPending } from '../../src/views/pendingSling';
import type { FailureMap, PendingMap } from '../../src/views/pendingSling';
import './now.css';

/** One row shared by every Now tab column: an id, an icon, and the label/description a `BeadNode`-shaped
 * entry already carries (bw-vkgh.2: Needs you and In flight read `needsYouModel.ts`/`dispatchTreeModel.ts`
 * straight, so this is the one place that draws their shared shape). */
function Row({ node, onSelect }: { node: BeadNode | NeedsYouChild | AskNode; onSelect: (id: string) => void }) {
  return (
    <li>
      <button class="now-row" title={node.tooltip} onClick={() => onSelect(node.id)}>
        {node.icon && <span class={`codicon codicon-${node.icon}`} aria-hidden="true" />}
        <span class="now-row-text">
          <span class="now-row-label">{node.label}</span>
          <span class="now-row-desc">{node.description}</span>
        </span>
      </button>
    </li>
  );
}

function NeedsYouColumn({ groups, onSelect }: { groups: readonly FirstMoveGroupNode[]; onSelect: (id: string) => void }) {
  return (
    <section class="now-col now-needsyou" aria-label="Needs you">
      <h3>Needs you</h3>
      {groups.length === 0 ? (
        <p class="now-empty">Nothing needs you right now.</p>
      ) : (
        groups.map((g) => (
          <div class="now-group" key={g.id}>
            <h4>{g.label}</h4>
            <ul>
              {g.children.map((c) => (
                <Row key={'treeId' in c ? c.treeId : c.id} node={c} onSelect={onSelect} />
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}

function InFlightColumn({ groups, onSelect }: { groups: readonly ActiveBeadsGroupNode[]; onSelect: (id: string) => void }) {
  return (
    <section class="now-col now-inflight" aria-label="In flight">
      <h3>In flight</h3>
      {groups.length === 0 ? (
        <p class="now-empty">Nothing is in flight right now.</p>
      ) : (
        groups.map((g) => (
          <div class="now-group" key={g.id}>
            <h4>
              <span class={`codicon codicon-${g.icon}`} aria-hidden="true" /> {g.label}
            </h4>
            <ul>
              {g.children.map((c) => (
                <Row key={c.id} node={c} onSelect={onSelect} />
              ))}
            </ul>
          </div>
        ))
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

function LandedColumn({ landed, onSelect }: { landed: readonly NowLandedBead[]; onSelect: (id: string) => void }) {
  return (
    <section class="now-col now-landed" aria-label="Landed">
      <h3>Landed (4h)</h3>
      {landed.length === 0 ? (
        <p class="now-empty">Nothing has landed in the last 4 hours.</p>
      ) : (
        <ul>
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
        <p class="now-empty">Nothing is eligible to sling.</p>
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
                <button class={busy ? 'pending-sling' : ''} aria-busy={busy} aria-disabled={busy} onClick={() => onSling(c.id)}>
                  {busy ? (
                    <>
                      <span class="codicon codicon-sync spin codicon-modifier-spin" aria-hidden="true" /> Slinging…
                    </>
                  ) : (
                    'Sling'
                  )}
                </button>
                {failure && <span class="now-sling-failed">{failure}</span>}
              </li>
            );
          })}
        </ul>
      )}
      <button class="secondary" onClick={onOpenPlanner}>
        Sling…
      </button>
    </section>
  );
}

/**
 * The Now tab (docs/design/dispatch-views.md "Now view", bw-vkgh.2): three columns built from the same
 * grouping as the sidebar's Active Beads pane, plus Landed and the Up next strip. Selecting a row selects
 * that bead the same way every other list in this page does; the one-hop "what it waits on/unblocks" and
 * "Show in graph" wiring is bw-vkgh.3's own scope, not drawn here.
 */
export function NowTab({
  nowView,
  upNext,
  onSelect,
  onSling,
  onOpenPlanner,
  pending,
  failures,
}: {
  nowView: NowView;
  upNext: readonly Candidate[];
  onSelect: (id: string) => void;
  onSling: (id: string) => void;
  onOpenPlanner: () => void;
  pending: PendingMap;
  failures: FailureMap;
}) {
  return (
    <div class="now-page">
      <div class="now-cols">
        <NeedsYouColumn groups={nowView.needsYou} onSelect={onSelect} />
        <InFlightColumn groups={nowView.inFlight} onSelect={onSelect} />
        <LandedColumn landed={nowView.landed} onSelect={onSelect} />
      </div>
      <UpNextStrip candidates={upNext} onSling={onSling} onOpenPlanner={onOpenPlanner} pending={pending} failures={failures} />
    </div>
  );
}
