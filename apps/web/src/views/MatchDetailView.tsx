import { Layout } from '../components/Layout';
import type { MatchDetail, ParticipantUser, PlayerStats } from '../db/matches';
import { STAT_FIELDS, STAT_LABELS, STAT_SHORT_LABELS } from '../db/matches';
import type { PlayerOption } from '../db/users';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';
import { MatchScoreboard, matchStyles } from './MatchScoreboard';

interface MatchDetailViewProps {
  match: MatchDetail;
  creator?: PlayerOption | null;
  user?: SessionUser;
  /** Whether the viewer may edit the stats (admin or the match creator). */
  canEdit?: boolean;
  error?: string;
  notice?: string;
  /** Raw manual-stats values from a failed submission, echoed into the form. */
  statsSubmitted?: Record<number, Record<string, string>>;
}

/** Styles for the stats table and the two update forms. */
const statsStyles = `
  .stats-table-wrap { overflow-x: auto; margin-bottom: 1rem; }
  .stats-table { width: 100%; border-collapse: collapse; margin-bottom: 1rem; font-size: 0.85rem; }
  .stats-table th, .stats-table td { border-bottom: 1px solid var(--kb-border); padding: 0.35rem 0.5rem; text-align: right; white-space: nowrap; }
  .stats-table th:first-child, .stats-table td:first-child { text-align: left; }
  .stats-table thead th { color: var(--kb-fg-muted); font-weight: 600; font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.02em; }
  .stats-table td.missing { color: var(--kb-fg-muted); }
  .stats-missing-note { color: var(--kb-energetic-yellow); margin-bottom: 0.75rem; }
  .stats-form fieldset { border: 1px solid var(--kb-border); border-radius: 8px; padding: 0.75rem; margin-bottom: 1rem; }
  .stats-form legend { color: var(--kb-field-green); font-weight: 600; padding: 0 0.25rem; }
  .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 0.5rem; margin-bottom: 0.75rem; }
  .stats-grid label { display: flex; flex-direction: column; gap: 0.2rem; font-size: 0.75rem; color: var(--kb-fg-muted); }
  .stats-grid input { background: var(--kb-dark-background); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.4rem; }
  .submit-button { background: var(--kb-field-green); color: var(--kb-dark-background); border: none; border-radius: 4px; padding: 0.5rem 1rem; cursor: pointer; font-weight: 600; }
  .submit-button.secondary { background: transparent; color: var(--kb-field-green); border: 1px solid var(--kb-field-green); }
  .submit-button:hover { opacity: 0.9; }
  .form-error { color: var(--kb-competitionRed, var(--kb-competition-red)); font-weight: 600; margin-bottom: 1rem; }
  .form-notice { color: var(--kb-field-green); font-weight: 600; margin-bottom: 1rem; }
  /* The extraction form is a second block: it needs breathing room under the
     manual form, whose last element is the save button. */
  .stats-form--extract { margin-top: 1.5rem; }
  .file-input { display: block; margin-bottom: 0.75rem; color: var(--kb-fg-muted); font-size: 0.875rem; }
  .file-label { display: block; margin: 1rem 0 0.5rem; font-size: 0.75rem; color: var(--kb-fg-muted); }
  /* Style the native file picker button: by default it is the only light
     element left in the dark theme. */
  .file-input::file-selector-button {
    background: transparent;
    color: var(--kb-field-green);
    border: 1px solid var(--kb-field-green);
    border-radius: 4px;
    padding: 0.5rem 1rem;
    margin-right: 0.75rem;
    cursor: pointer;
    font-weight: 600;
    font-family: inherit;
  }
  .file-input::file-selector-button:hover { background: rgba(16, 185, 129, 0.12); }
  .ocr-overlay { position: fixed; inset: 0; z-index: 50; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1rem; background: rgba(0, 0, 0, 0.62); }
  .ocr-overlay[hidden] { display: none; }
  .ocr-spinner { width: 2.75rem; height: 2.75rem; border-radius: 50%; border: 3px solid var(--kb-border); border-top-color: var(--kb-field-green); animation: ocr-spin 0.8s linear infinite; }
  @keyframes ocr-spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .ocr-spinner { animation-duration: 2.4s; } }
  .ocr-overlay-text { color: var(--kb-pure-white); font-size: 0.95rem; text-align: center; padding: 0 1rem; }
  .ocr-status { min-height: 1.2em; margin-bottom: 0.75rem; }
  .submit-button:disabled { opacity: 0.5; cursor: wait; }
  /* Radar modal: the player name becomes a button only when all six stats
     are stored; the dialog shows the hexagonal chart. */
  .radar-trigger { background: none; border: none; padding: 0; font: inherit; font-weight: 600; color: var(--kb-field-green); cursor: pointer; }
  .radar-trigger:hover { text-decoration: underline; }
  .radar-dialog { background: var(--kb-medium-gray); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 12px; padding: 1.25rem 1.5rem; max-width: 34rem; width: calc(100% - 2rem); margin: auto; }
  .radar-dialog::backdrop { background: rgba(0, 0, 0, 0.62); }
  .radar-dialog h3 { margin-bottom: 0.25rem; }
  .radar-total { color: var(--kb-fg-muted); margin-bottom: 1rem; }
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

/** Formats a stat value, or a dash when it is not recorded. */
function formatStat(value: number | null): string {
  return value === null ? '—' : String(value);
}

/** Whether the participant still has at least one stat missing. */
function hasMissingStats(participant: ParticipantUser): boolean {
  if (!participant.stats) {
    return true;
  }
  return STAT_FIELDS.some((field) => participant.stats?.[field] === null);
}

/** Whether all six stats are stored (the radar modal is only for these). */
function hasAllStats(
  participant: ParticipantUser,
): participant is ParticipantUser & { stats: PlayerStats } {
  return (
    participant.stats !== null &&
    STAT_FIELDS.every((field) => participant.stats?.[field] !== null)
  );
}

/**
 * Per-stat chart maxima, rounded above the values seen in real captures:
 * each axis scales against its own ceiling, like the game radar (dueling
 * runs into the hundreds while shooting tops out far lower).
 */
const RADAR_SCALES: Record<string, number> = {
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

/** Hexagonal radar chart (SVG) for one player's six stats. */
function PlayerRadarChart({ stats }: { stats: PlayerStats }) {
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
 * Modal with one player's radar chart and exact values. Rendered only for
 * participants with all six stats stored; the table name acts as trigger.
 */
function PlayerRadarDialog({ participant }: { participant: ParticipantUser }) {
  const stats = participant.stats;
  if (!stats) {
    return null;
  }
  return (
    <dialog
      id={`radar-${participant.userId}`}
      class="radar-dialog"
      aria-label={`Estadísticas de ${participant.username}`}
    >
      <h3>{participant.username}</h3>
      {participant.score !== null ? (
        <p class="radar-total">
          Puntos totales: <strong>{participant.score}</strong>
        </p>
      ) : null}
      <div class="radar-layout">
        <PlayerRadarChart stats={stats} />
        <ul class="radar-values">
          {STAT_FIELDS.map((field) => (
            <li key={field}>
              <span>{STAT_LABELS[field]}</span>
              <strong>{formatStat(stats[field])}</strong>
            </li>
          ))}
        </ul>
      </div>
      <button class="submit-button secondary" type="button" data-dialog-close>
        Cerrar
      </button>
    </dialog>
  );
}

/** Opens/closes the radar dialogs (same pattern as the users dialogs). */
const radarDialogScript = `(function () {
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
      trigger.addEventListener('click', function () {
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

/**
 * Statistics table: one row per participant, one column per stat.
 */
function StatsTable({ participants }: { participants: ParticipantUser[] }) {
  return (
    <div class="stats-table-wrap">
      <table class="stats-table">
        <thead>
          <tr>
            <th>Jugador</th>
            {STAT_FIELDS.map((field) => (
              <th key={field} title={STAT_LABELS[field]}>
                {STAT_SHORT_LABELS[field]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {participants.map((participant) => (
            <tr key={participant.userId}>
              <td>
                {hasAllStats(participant) ? (
                  <button
                    type="button"
                    class="radar-trigger"
                    data-dialog-target={`radar-${participant.userId}`}
                    aria-haspopup="dialog"
                    title={`Ver gráfico radar de ${participant.username}`}
                  >
                    {participant.username}
                  </button>
                ) : (
                  participant.username
                )}
              </td>
              {STAT_FIELDS.map((field) => {
                const value = participant.stats?.[field] ?? null;
                return (
                  <td
                    key={field}
                    class={value === null ? 'missing' : undefined}
                  >
                    {formatStat(value)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Manual form: one field per stat and participant, plus the total points.
 */
function ManualStatsForm({
  matchId,
  participants,
  statsSubmitted,
}: {
  matchId: number;
  participants: ParticipantUser[];
  statsSubmitted?: Record<number, Record<string, string>>;
}) {
  return (
    <form class="stats-form" method="post" action={`/matches/${matchId}/stats`}>
      {participants.map((participant) => (
        <fieldset key={participant.userId}>
          <legend>{participant.username}</legend>
          <div class="stats-grid">
            {STAT_FIELDS.map((field) => (
              <label key={field}>
                {STAT_LABELS[field]}
                <input
                  type="number"
                  step="1"
                  name={`stat_${participant.userId}_${field}`}
                  value={
                    statsSubmitted?.[participant.userId]?.[field] ??
                    participant.stats?.[field] ??
                    ''
                  }
                />
              </label>
            ))}
            <label>
              Puntos totales
              <input
                type="number"
                step="1"
                name={`score_${participant.userId}`}
                value={
                  statsSubmitted?.[participant.userId]?.score ??
                  participant.score ??
                  ''
                }
              />
            </label>
          </div>
        </fieldset>
      ))}
      <button class="submit-button" type="submit">
        Guardar estadísticas
      </button>
    </form>
  );
}

/**
 * OCR form: uploads a screenshot of the Team Evaluation screen.
 *
 * The extraction runs in the browser (public/ocr-client.js, bundled from
 * src/client/browserOcr.ts): the screenshot never leaves the device and the
 * extracted players are posted as JSON. It requires JavaScript; without it
 * the submission reaches the JSON route, which rejects non-JSON bodies.
 */
function ExtractStatsForm({
  matchId,
  participants,
}: {
  matchId: number;
  participants: ParticipantUser[];
}) {
  return (
    <>
      <form
        id="stats-extract-form"
        class="stats-form stats-form--extract"
        method="post"
        action={`/matches/${matchId}/stats/extract-json`}
        data-roster={JSON.stringify(participants.map((p) => p.username))}
        data-extract-url={`/matches/${matchId}/stats/extract-json`}
      >
        <fieldset>
          <legend>Extraer desde una captura</legend>
          <p>
            Sube la captura de la pantalla de evaluación del equipo para
            completar las estadísticas automáticamente.
          </p>
          <label class="file-label" for="stats-file">
            Captura
          </label>
          <input
            class="file-input"
            id="stats-file"
            type="file"
            name="file"
            accept="image/*"
            required
          />
          <p class="ocr-status" id="stats-ocr-status" role="status" />
          <button class="submit-button secondary" type="submit">
            Extraer estadísticas
          </button>
        </fieldset>
      </form>
      <div class="ocr-overlay" id="stats-ocr-overlay" hidden>
        <div class="ocr-spinner" aria-hidden="true" />
        <p class="ocr-overlay-text" id="stats-ocr-overlay-text" role="status" />
      </div>
      <script src="/ocr-client.js" type="module" />
    </>
  );
}

/**
 * Single match page: the shared scoreboard, the per-player stats and the
 * forms to complete them.
 */
export function MatchDetailView({
  match,
  creator,
  user,
  canEdit = false,
  error,
  notice,
  statsSubmitted,
}: MatchDetailViewProps) {
  const nonce = useNonce();
  const participants = [...match.teamA, ...match.teamB];
  const missing = participants.filter(hasMissingStats);

  return (
    <Layout user={user}>
      <style nonce={nonce}>{matchStyles}</style>
      <style nonce={nonce}>{statsStyles}</style>
      <div class="card">
        <h2>Detalle del partido</h2>
        <MatchScoreboard match={match} />
        <p class="created-by">
          Registrado por:{' '}
          {creator ? creator.username : `Jugador #${match.createdBy}`}
        </p>
        <a href="/matches">Volver al historial</a>
      </div>

      <div class="card">
        <h2>Estadísticas por jugador</h2>
        {error ? <p class="form-error">{error}</p> : null}
        {notice ? <p class="form-notice">{notice}</p> : null}
        {participants.length === 0 ? (
          <p>Este partido no tiene jugadores registrados.</p>
        ) : (
          <>
            <StatsTable participants={participants} />
            {participants.filter(hasAllStats).map((participant) => (
              <PlayerRadarDialog
                key={participant.userId}
                participant={participant}
              />
            ))}
            {participants.some(hasAllStats) ? (
              <script
                nonce={nonce}
                dangerouslySetInnerHTML={{ __html: radarDialogScript }}
              />
            ) : null}
            {missing.length > 0 ? (
              <p class="stats-missing-note">
                Faltan estadísticas de {missing.length} jugador
                {missing.length === 1 ? '' : 'es'}.
              </p>
            ) : null}
            {canEdit ? (
              <>
                <ManualStatsForm
                  matchId={match.id}
                  participants={participants}
                  statsSubmitted={statsSubmitted}
                />
                <ExtractStatsForm
                  matchId={match.id}
                  participants={participants}
                />
              </>
            ) : null}
          </>
        )}
      </div>
    </Layout>
  );
}
