import {
  type PlayerStats,
  STAT_FIELDS,
  STAT_LABELS,
  STAT_SHORT_LABELS,
  type StatField,
} from '../db/matches';
import type { UserStatsAggregate } from '../db/users';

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

/** Styles for the radar chart and its dialogs; include once per page. */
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
  .radar-dialog { background: var(--kb-medium-gray); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 12px; padding: 1.25rem 1.5rem; max-width: 34rem; width: calc(100% - 2rem); margin: auto; }
  .radar-dialog::backdrop { background: rgba(0, 0, 0, 0.62); }
  .radar-dialog h3 { margin-bottom: 0.25rem; }
  .radar-total { color: var(--kb-fg-muted); margin-bottom: 1rem; }
  .radar-meta { color: var(--kb-fg-muted); margin-bottom: 0.75rem; }
  .dialog-actions { display: flex; justify-content: flex-end; align-items: center; gap: 0.5rem; }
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

/**
 * Dialog with one player's history-averaged radar (or the empty-state
 * message when the player has no recorded stats yet). The caller owns the
 * trigger button (`data-dialog-target={dialogId}`) and includes
 * `radarDialogScript` plus `radarStyles` on the page.
 */
export function UserStatsRadarDialog({
  dialogId,
  username,
  aggregate,
}: {
  dialogId: string;
  username: string;
  aggregate?: UserStatsAggregate;
}) {
  const rounded = (value: number | null): string =>
    value === null ? '—' : String(Math.round(value));
  return (
    <dialog
      class="radar-dialog"
      id={dialogId}
      aria-label={`Radar de ${username}`}
    >
      <h3>Radar de {username}</h3>
      {aggregate ? (
        <>
          <p class="radar-meta">
            Promedio de {aggregate.matches} partido
            {aggregate.matches === 1 ? '' : 's'}
          </p>
          {aggregate.scoreAverage !== null ? (
            <p class="radar-meta">
              Puntos totales (promedio):{' '}
              <strong>{Math.round(aggregate.scoreAverage)}</strong>
            </p>
          ) : null}
          <div class="radar-layout">
            <PlayerRadarChart stats={aggregate.stats} />
            <ul class="radar-values">
              {STAT_FIELDS.map((field) => (
                <li key={field}>
                  <span>{STAT_LABELS[field]}</span>
                  <strong>{rounded(aggregate.stats[field])}</strong>
                </li>
              ))}
            </ul>
          </div>
        </>
      ) : (
        <p>Todavía no se han registrado estadísticas para este jugador.</p>
      )}
      <div class="dialog-actions">
        <button class="close-button" type="button" data-dialog-close>
          Cerrar
        </button>
      </div>
    </dialog>
  );
}

/** Opens/closes radar dialogs from `[data-dialog-target]` triggers. */
export const radarDialogScript = `(function () {
  function openDialog(id) {
    var dialog = document.getElementById(id);
    if (!dialog) return;
    if (typeof dialog.showModal === 'function') {
      dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
  }
  function closeDialog(dialog) {
    if (typeof dialog.close === 'function') {
      dialog.close();
    } else {
      dialog.removeAttribute('open');
    }
  }
  Array.prototype.forEach.call(
    document.querySelectorAll('[data-dialog-target]'),
    function (trigger) {
      trigger.addEventListener('click', function (event) {
        event.preventDefault();
        openDialog(trigger.getAttribute('data-dialog-target'));
      });
    },
  );
  Array.prototype.forEach.call(
    document.querySelectorAll('[data-dialog-close]'),
    function (button) {
      button.addEventListener('click', function () {
        var dialog = button.closest('dialog');
        if (!dialog) return;
        closeDialog(dialog);
      });
    },
  );
  Array.prototype.forEach.call(
    document.querySelectorAll('dialog.radar-dialog'),
    function (dialog) {
      dialog.addEventListener('click', function (event) {
        if (event.target === dialog) closeDialog(dialog);
      });
    },
  );
})();`;
