import type { GoalBackView } from '../../src/views/planningPanelModel';

export function GoalBack(props: { view: GoalBackView; onPick(id: string | undefined): void }) {
  const { view, onPick } = props;
  const titleOf = (id: string) => view.candidates.find((c) => c.id === id)?.title ?? id;
  return (
    <div class="goalback-tab">
      <div class="controls">
        <label class="target-picker">
          Goal
          <select
            value={view.selected?.target ?? ''}
            onChange={(e) => {
              const value = (e.target as HTMLSelectElement).value;
              onPick(value === '' ? undefined : value);
            }}
          >
            <option value="">Pick a target…</option>
            {view.candidates.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id} — {c.title}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!view.selected ? (
        <p class="note">Pick a bead to see the cheapest route to it.</p>
      ) : view.selected.route.length === 0 ? (
        <p class="note">No unfinished blockers: {titleOf(view.selected.target)} is already on the ready frontier.</p>
      ) : (
        <div class="goalback-body">
          <div class="stats">
            <Stat label="Beads on the route" value={view.selected.route.length} />
            <Stat label="Waves" value={view.selected.waves.length} />
            <Stat label="Widest wave" value={Math.max(...view.selected.waves.map((w) => w.length))} />
            <Stat label="Untouched" value={view.selected.untouched} />
          </div>
          <ol class="waves">
            {view.selected.waves.map((wave, n) => (
              <li key={n}>
                <span class="wave-label">Wave {n + 1}</span>
                <ul class="wave-beads">
                  {wave.map((id) => (
                    <li key={id}>
                      <span class="id">{id}</span> {titleOf(id)}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div class="stat">
      <span class="stat-value">{value}</span>
      <span class="stat-label">{label}</span>
    </div>
  );
}
