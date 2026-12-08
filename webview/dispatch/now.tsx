import type { ActiveBeadsGroupNode, BeadNode } from '../../src/views/dispatchTreeModel';
import type { Candidate } from '../../src/views/dispatchPanelModel';
import type { LaneCard } from '../../src/views/dispatchGraphModel';
import type { AskNode, NeedsYouChild } from '../../src/views/needsYouModel';
import { Card } from './graph';
import type { NowLandedBead, NowNeighbour, NowNeighbourhood, NowView } from '../../src/views/nowModel';
import { isPending } from '../../src/views/pendingSling';
import type { FailureMap, PendingMap } from '../../src/views/pendingSling';
import type { QueueList } from '../../src/views/queueFold';
import { QueueRequest, QueueSection } from './queue';
import './now.css';

/** What a card needs to select its bead and, once selected, show its one hop (bw-vkgh.3). */
interface RowActions {
  onSelect: (id: string) => void;
  /** Double-click: open Peek on the bead (on the Graph, where Peek lives). */
  onPeek: (id: string) => void;
  onShowInGraph: (id: string) => void;
  /** The selected bead's one hop, from the model; drawn under that bead's own card only. */
  hop?: NowNeighbourhood;
  /** The model's cards (`NowView.cards`): the Graph's own `LaneCard`, so the menu and look are the graph card's (bw-byxb). */
  cards: Readonly<Record<string, LaneCard>>;
  /** Clock reading for the card's activity age stamp. */
  now: number;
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
function Row({ cardKey, ...actions }: { cardKey: string } & RowActions) {
  const c = actions.cards[cardKey];
  // An entry the model built no card for (never expected) draws nothing rather than a second look.
  return c ? <CardItem c={c} {...actions} /> : null;
}

/** One bead as the Graph's own `Card`, in flow (bw-byxb): click selects, double-click opens Peek, right-click selects then
 * opens the card's webview menu (the card carries its `contextProps`); a selected card shows its one hop under it. */
function CardItem({ c, onSelect, onPeek, onShowInGraph, hop, now }: { c: LaneCard } & RowActions) {
  const selected = c.selected && hop?.id === c.id;
  return (
    <li>
      <Card
        c={c}
        now={now}
        onSelect={onSelect}
        onPeek={onPeek}
        onRightClick={onSelect}
        onHover={() => undefined}
        tabIndex={0}
        onKeyDown={() => undefined}
        cardRef={() => undefined}
        showCritical={false}
        dim={false}
      />
      {selected && <Hop hop={hop!} onSelect={onSelect} onShowInGraph={onShowInGraph} />}
    </li>
  );
}

/** Needs You (bw-rjtj): one flat list, the same rows as the sidebar's Active Beads pane, each with its own state's icon. */
function NeedsYouColumn({ rows, ...actions }: { rows: readonly (NeedsYouChild | AskNode)[] } & RowActions) {
  return (
    <section class="now-col now-needsyou" aria-label="Needs the user">
      <h3>Needs the user</h3>
      {rows.length === 0 ? (
        <p class="now-empty">Nothing needs the user right now.</p>
      ) : (
        <ul>
          {rows.map((c) => (
            <Row key={'treeId' in c ? c.treeId : c.id} cardKey={'treeId' in c ? c.treeId : c.id} {...actions} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Queued (bw-hfze.8) and Working (bw-eptd.7): a column of the same rows; Working is the system's move, each row naming its own state, Queued is waiting for a free session. */
function WorkingColumn({ group, title, empty, className, onShowQueue, ...actions }: { group: ActiveBeadsGroupNode; title: string; empty: string; className: string; onShowQueue: (epicId: string | undefined) => void } & RowActions) {
  return (
    <section class={`now-col ${className}`} aria-label={title}>
      <h3>{title}</h3>
      {group.children.length === 0 ? (
        <p class="now-empty">{empty}</p>
      ) : (
        <ul>
          {group.children.map((c) =>
            // bw-szyr.5: a fold row stands for many queued beads, one plain row per epic; it opens that epic's queue list.
            c.fold ? (
              <li key={c.id}>
                <button class="now-fold secondary" title={c.tooltip} onClick={() => onShowQueue(c.fold!.epicId)}>
                  {c.label}
                </button>
              </li>
            ) : (
              <Row key={c.id} cardKey={c.id} {...actions} />
            ),
          )}
        </ul>
      )}
    </section>
  );
}

/** Done (bw-byxb): a landed bead is the Graph's done card; its age and what it unblocked are the line under the title. */
function DoneColumn({ landed, cleanups, ...actions }: { landed: readonly NowLandedBead[]; cleanups: readonly BeadNode[] } & RowActions) {
  return (
    <section class="now-col now-landed" aria-label="Done">
      <h3>Done (4h)</h3>
      {landed.length === 0 && cleanups.length === 0 ? (
        <p class="now-empty">Nothing has landed in the last 4 hours.</p>
      ) : (
        <ul>
          {cleanups.map((c) => (
            <Row key={c.id} cardKey={c.id} {...actions} />
          ))}
          {landed.map((b) => (
            <Row key={b.id} cardKey={b.id} {...actions} />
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
  upNext,
  onSelect,
  onPeek,
  onShowInGraph,
  onSling,
  onOpenPlanner,
  pending,
  failures,
  queue,
  queueRequest,
  onShowQueue,
  onCloseQueue,
}: {
  nowView: NowView;
  upNext: readonly Candidate[];
  onSelect: (id: string) => void;
  onPeek: (id: string) => void;
  onShowInGraph: (id: string) => void;
  onSling: (id: string) => void;
  onOpenPlanner: () => void;
  pending: PendingMap;
  failures: FailureMap;
  /** The panel's queue list (bw-szyr.5) and the request to show it (set by a sidebar fold row or a Working fold row here). */
  queue: QueueList;
  queueRequest: QueueRequest | undefined;
  onShowQueue: (epicId: string | undefined) => void;
  onCloseQueue: () => void;
}) {
  const shared: RowActions = { onSelect, onPeek, onShowInGraph, hop: nowView.selected, cards: nowView.cards, now: Date.now() };
  return (
    <div class="now-page">
      {queueRequest && <QueueSection queue={queue} request={queueRequest} onSelect={onSelect} onClose={onCloseQueue} />}
      <div class="now-cols">
        <NeedsYouColumn rows={nowView.needsYou} {...shared} />
        <WorkingColumn group={nowView.queued} title="Queued" empty="Nothing is queued right now." className="now-queued" onShowQueue={onShowQueue} {...shared} />
        <WorkingColumn group={nowView.working} title="Working" empty="Nothing is being worked on right now." className="now-inflight" onShowQueue={onShowQueue} {...shared} />
        <DoneColumn landed={nowView.done} cleanups={nowView.cleanups} {...shared} />
      </div>
      <UpNextStrip candidates={upNext} onSling={onSling} onOpenPlanner={onOpenPlanner} pending={pending} failures={failures} />
    </div>
  );
}
