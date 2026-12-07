import {
  type PlayerStats,
  STAT_FIELDS,
  STAT_SHORT_LABELS,
  type StatField,
} from '../db/matches';

/**
 * Per-stat chart maxima, rounded above the values seen in real captures:
 * each axis scales against its own ceiling, like the game radar (dueling
 * runs into the hundreds while shooting tops out far lower).
 */
const RADAR_SCALES: Record<StatField, number> = {
  offensivePositioning: 250,
  shooting: 220,
  dueling: 900,
  defensivePositioning: 320,
  passing: 240,
  dribbling: 170,
};

const RADAR_CENTER = 100;
const RADAR_RADIUS = 68;

/** One radar axis: STAT_FIELDS order, from north, clockwise in 60° steps. */
const RADAR_AXES = STAT_FIELDS.map((field, i) => ({
  field,
  radians: ((-90 + i * 60) * Math.PI) / 180,
  max: RADAR_SCALES[field],
}));

function radarPoint(radians: number, fraction: number): [number, number] {
  const r = RADAR_RADIUS * fraction;
  return [
    RADAR_CENTER + r * Math.cos(radians),
    RADAR_CENTER + r * Math.sin(radians),
  ];
}

function radarFraction(value: number | null, max: number): number {
  if (value === null) {
    return 0;
  }
  return Math.min(1, Math.max(0, value / max));
}

function formatCoord(n: number): string {
  return String(Number(n.toFixed(1)));
}

function radarPolygonPoints(
  fraction: (axis: (typeof RADAR_AXES)[number]) => number,
): string {
  return RADAR_AXES.map((axis) => {
    const [x, y] = radarPoint(axis.radians, fraction(axis));
    return `${formatCoord(x)},${formatCoord(y)}`;
  }).join(' ');
}

/** Styles for the radar chart; include once per page that renders it. */
export const radarStyles = `
  .radar-layout { display: flex; gap: 1.25rem; flex-wrap: wrap; align-items: center; margin-bottom: 1rem; }
  .radar-chart { flex: 0 1 260px; width: 100%; height: auto; }
  .radar-values { list-style: none; flex: 1 1 180px; }
  .radar-values li { display: flex; justify-content: space-between; gap: 1rem; padding: 0.3rem 0; border-bottom: 1px solid var(--kb-border); }
  .radar-values li span { color: var(--kb-fg-muted); }
  .radar-grid { fill: none; stroke: var(--kb-border); }
  .radar-axis { stroke: var(--kb-border); }
  .radar-data { fill: var(--kb-field-green); fill-opacity: 0.25; stroke: var(--kb-field-green); stroke-width: 2; }
  .radar-vertex { fill: var(--kb-field-green); }
  .radar-label { fill: var(--kb-fg-muted); font-size: 9px; font-weight: 600; }
`;

/**
 * Hexagonal radar chart (SVG) for one player's six stats, oriented like the
 * game: north offensive positioning, northeast shooting, southeast dueling,
 * south defensive positioning, southwest passing, northwest dribbling.
 * Each axis scales against its own ceiling; values clamp to [0, 1].
 */
export function PlayerRadarChart({ stats }: { stats: PlayerStats }) {
  const dataPoints = radarPolygonPoints((axis) =>
    radarFraction(stats[axis.field], axis.max),
  );
  return (
    <svg
      class="radar-chart"
      viewBox="0 0 200 200"
      role="img"
      aria-label="Gráfico radar de estadísticas"
    >
      {[0.25, 0.5, 0.75, 1].map((fraction) => (
        <polygon
          key={fraction}
          class="radar-grid"
          points={radarPolygonPoints(() => fraction)}
        />
      ))}
      {RADAR_AXES.map((axis) => {
        const [x, y] = radarPoint(axis.radians, 1);
        return (
          <line
            key={axis.field}
            class="radar-axis"
            x1={RADAR_CENTER}
            y1={RADAR_CENTER}
            x2={formatCoord(x)}
            y2={formatCoord(y)}
          />
        );
      })}
      <polygon class="radar-data" points={dataPoints} />
      {RADAR_AXES.map((axis) => {
        const [x, y] = radarPoint(
          axis.radians,
          radarFraction(stats[axis.field], axis.max),
        );
        return (
          <circle
            key={axis.field}
            class="radar-vertex"
            cx={formatCoord(x)}
            cy={formatCoord(y)}
            r="2.5"
          />
        );
      })}
      {RADAR_AXES.map((axis) => {
        const [x, y] = radarPoint(axis.radians, 1.22);
        const cos = Math.cos(axis.radians);
        const sin = Math.sin(axis.radians);
        return (
          <text
            key={axis.field}
            class="radar-label"
            x={formatCoord(x)}
            y={formatCoord(y + (sin < -0.5 ? -2 : sin > 0.5 ? 8 : 3))}
            text-anchor={cos > 0.5 ? 'start' : cos < -0.5 ? 'end' : 'middle'}
          >
            {STAT_SHORT_LABELS[axis.field]}
          </text>
        );
      })}
    </svg>
  );
}
