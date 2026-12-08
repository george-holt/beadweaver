import { useEffect, useRef, useState } from 'preact/hooks';
import type { FocusArrowKey, FocusBeadNode, FocusNode, FocusView } from '../../src/views/focusModel';
import { moveFocusHighlight, popFocusTrail, pushFocusTrail } from '../../src/views/focusModel';
import { contextProps } from '../../src/views/beadContext';
import type { DependencyView } from '../../src/views/dependencyViewModel';
import type { MinimapMode, MinimapView } from '../../src/views/minimapModel';
import { MiniMap } from './minimap';
import type { TraceView } from '../../src/views/rootCause';
import { TracePane } from './trace';
import './focus.css';

type Select = (id: string) => void;

const ARROW_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']);

function Node({ node, highlighted, onSelect, nodeRef }: { node: FocusNode; highlighted: boolean; onSelect: Select; nodeRef: (el: HTMLButtonElement | null) => void }) {
  if (node.kind === 'epic') {
    return (
      <button class={`row focus-epic${highlighted ? ' highlighted' : ''}`} ref={nodeRef} aria-pressed={highlighted} title={`${node.title}: a whole open epic`} onClick={() => onSelect(node.id)}>
        <span class="codicon codicon-milestone" aria-hidden="true" />
        <span class="grow">
          <span class="title">{node.title}</span>
          <span class="meta">{node.id} · whole epic</span>
        </span>
      </button>
    );
  }
  const b = node as FocusBeadNode;
  return (
    <button
      class={`row state-${b.state}${highlighted ? ' highlighted' : ''}`}
      ref={nodeRef}
      data-id={b.id}
      aria-pressed={highlighted}
      title={b.title}
      {...contextProps(b.id, b.state, b.session, b.terminal === true, b.manualClaim)}
      onClick={() => onSelect(b.id)}
    >
      <span class={`codicon codicon-${b.look.icon}`} aria-hidden="true" />
      <span class="grow">
        <span class="title">{b.title}</span>
        <span class="meta">
          {b.id} · {b.look.word}
        </span>
      </span>
    </button>
  );
}

function Column({
  hop,
  nodes,
  more,
  highlighted,
  onSelect,
  register,
}: {
  hop: number;
  nodes: FocusNode[];
  more: number;
  highlighted: string | undefined;
  onSelect: Select;
  register: (id: string, el: HTMLButtonElement | null) => void;
}) {
  return (
    <ul class="focus-column" aria-label={`${hop} ${hop === 1 ? 'step' : 'steps'} away`}>
      {nodes.map((n) => (
        <li key={n.id}>
          <Node node={n} highlighted={n.id === highlighted} onSelect={onSelect} nodeRef={(el) => register(n.id, el)} />
        </li>
      ))}
      {more > 0 && (
        <li class="focus-more" aria-hidden="true">
          +{more} more
        </li>
      )}
    </ul>
  );
}

/**
 * The Focus view (docs/design/dispatch-views.md §9, option D): the selected bead in the middle, what
 * it waits on to the left and what it unlocks to the right, drawn from `view` (`buildFocusView`,
 * already hop-limited and capped at 7 nodes a column). Clicking a neighbour recentres on it (through
 * `onSelect`, the same shared-selection channel every other view writes); the bead left behind is
 * pushed onto a local trail so Backspace can return to it. Arrow keys move which node is highlighted
 * (not yet the centre) without recentring; Enter recentres on the highlighted node.
 */
export function FocusPane({
  view,
  dependencies,
  minimap,
  minimapMode,
  onMinimapModeChange,
  trace,
  onSelect,
  onTraceRun,
}: {
  view: FocusView;
  /** The mini-map's shared slice (bw-uczr.3), for the Map mode's own elkjs layout. */
  dependencies: DependencyView;
  /** The mini-map's classification (bw-uczr.9), built the same way Focus itself is -- from the already-selected bead. */
  minimap: MinimapView;
  minimapMode: MinimapMode;
  onMinimapModeChange: (mode: MinimapMode) => void;
  /** The trace panel's own slice (bw-uczr.8), built the same way -- from the already-selected bead. */
  trace: TraceView;
  onSelect: Select;
  onTraceRun: (id: string) => void;
}) {
  const centerId = view.center?.id;
  const [highlighted, setHighlighted] = useState<string | undefined>(centerId);
  const [trail, setTrail] = useState<string[]>([]);
  const nodeRefs = useRef(new Map<string, HTMLButtonElement>());

  // A new centre (clicked, Enter, Backspace, or chosen from another view) always starts highlighted.
  useEffect(() => {
    setHighlighted(centerId);
  }, [centerId]);

  const register = (id: string, el: HTMLButtonElement | null) => {
    if (el) {
      nodeRefs.current.set(id, el);
    } else {
      nodeRefs.current.delete(id);
    }
  };

  if (!view.center || centerId === undefined) {
    return <p class="note">Select a bead to see its neighbourhood.</p>;
  }

  const recentre = (id: string) => {
    if (id === centerId) {
      return;
    }
    setTrail((t) => pushFocusTrail(t, centerId));
    onSelect(id);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (ARROW_KEYS.has(e.key)) {
      e.preventDefault();
      const next = moveFocusHighlight(view, highlighted, e.key as FocusArrowKey);
      setHighlighted(next);
      if (next !== undefined) {
        nodeRefs.current.get(next)?.focus();
      }
    } else if (e.key === 'Enter' && highlighted !== undefined) {
      e.preventDefault();
      recentre(highlighted);
    } else if (e.key === 'Backspace') {
      const back = popFocusTrail(trail);
      if (back.id !== undefined) {
        e.preventDefault();
        setTrail(back.trail);
        onSelect(back.id);
      }
    }
  };

  const waitsLeftToRight = [...view.waits].sort((a, b) => b.hop - a.hop);
  const unlocksLeftToRight = [...view.unlocks].sort((a, b) => a.hop - b.hop);

  return (
    <div class="focus-layout">
      <div class="focus-board" role="group" aria-label="Focus: the selected bead's neighbourhood" onKeyDown={onKeyDown}>
        <div class="focus-side focus-waits">
          <h2>Waits on</h2>
          <div class="focus-cols">
            {waitsLeftToRight.map((col) => (
              <Column key={`w${col.hop}`} hop={col.hop} nodes={col.nodes} more={col.more} highlighted={highlighted} onSelect={recentre} register={register} />
            ))}
          </div>
        </div>
        <div class="focus-centre">
          <Node node={view.center} highlighted={highlighted === centerId} onSelect={() => undefined} nodeRef={(el) => register(centerId, el)} />
        </div>
        <div class="focus-side focus-unlocks">
          <h2>Unblocks</h2>
          <div class="focus-cols">
            {unlocksLeftToRight.map((col) => (
              <Column key={`u${col.hop}`} hop={col.hop} nodes={col.nodes} more={col.more} highlighted={highlighted} onSelect={recentre} register={register} />
            ))}
          </div>
        </div>
      </div>
      <MiniMap dependencies={dependencies} minimap={minimap} mode={minimapMode} onModeChange={onMinimapModeChange} onSelect={recentre} />
      <TracePane view={trace} onRun={onTraceRun} />
    </div>
  );
}
