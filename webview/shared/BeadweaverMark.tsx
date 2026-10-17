import { useMemo } from 'preact/hooks';
import { MARK_GEOMETRY } from './markGeometry';

let nextMarkInstance = 0;

/**
 * The Beadweaver mark (docs/design/source/logo/README.md): inline SVG so it follows the editor
 * theme (threads `--vscode-foreground`, beads `--beadweaver-bead`/`--vscode-contrastActiveBorder`
 * in high contrast). `working` only ever reflects what the caller passes -- the component never
 * decides for itself whether an agent is spending tokens.
 *
 * Each instance gets its own mask id (`useMemo` over a module counter) so two marks on one page
 * never share a mask.
 */
export function BeadweaverMark({ size, working }: { size: 16 | 24 | 32 | 96; working: boolean }) {
  const maskId = useMemo(() => `bw-mark-${++nextMarkInstance}`, []);
  const g = MARK_GEOMETRY[size];
  const beadRx = (w: number, h: number) => Math.min(w, h) / 2;

  return (
    <svg class="bw-mark" viewBox={`0 0 ${size} ${size}`} width={size} height={size} xmlns="http://www.w3.org/2000/svg">
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width={size} height={size}>
          <g transform={g.transform}>
            {g.maskRects.map((r, i) => (
              <rect key={i} x={r.x} y={r.y} width={r.width} height={r.height} rx={r.rx} fill={r.fill} />
            ))}
          </g>
        </mask>
      </defs>
      <rect class="bw-thread" width={size} height={size} mask={`url(#${maskId})`} />
      <g transform={g.transform}>
        {!working && g.centreBead && <circle class="bw-bead" cx={g.centreBead.cx} cy={g.centreBead.cy} r={g.centreBead.r} />}
        {!working &&
          g.beads.map((b, i) => (
            <rect key={i} class="bw-bead" x={b.x} y={b.y} width={b.width} height={b.height} rx={beadRx(b.width, b.height)} />
          ))}
        {working && g.centreBead && (
          <>
            <circle class="bw-bead-rest" cx={g.centreBead.cx} cy={g.centreBead.cy} r={g.centreBead.r} />
            <circle class="bw-bead-lit bw-bead-lit-centre" cx={g.centreBead.cx} cy={g.centreBead.cy} r={g.centreBead.r} />
          </>
        )}
        {working &&
          g.beads.map((b, i) => (
            <g key={i}>
              <rect class="bw-bead-rest" x={b.x} y={b.y} width={b.width} height={b.height} rx={beadRx(b.width, b.height)} />
              <rect
                class="bw-bead-lit"
                style={{ animationDelay: `${i * 0.5}s` }}
                x={b.x}
                y={b.y}
                width={b.width}
                height={b.height}
                rx={beadRx(b.width, b.height)}
              />
            </g>
          ))}
      </g>
    </svg>
  );
}
