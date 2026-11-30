import { Layout } from '../components/Layout';
import type { MatchDetail, ParticipantUser } from '../db/matches';
import { STAT_FIELDS, STAT_LABELS } from '../db/matches';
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
}

/** Styles for the stats table and the two update forms. */
const statsStyles = `
  .stats-table { width: 100%; border-collapse: collapse; margin-bottom: 1rem; font-size: 0.85rem; }
  .stats-table th, .stats-table td { border-bottom: 1px solid var(--kb-border); padding: 0.35rem 0.5rem; text-align: right; }
  .stats-table th:first-child, .stats-table td:first-child { text-align: left; }
  .stats-table thead th { color: var(--kb-fg-muted); font-weight: 600; font-size: 0.75rem; text-transform: uppercase; }
  .stats-table td.missing { color: var(--kb-fg-muted); }
  .stats-missing-note { color: var(--kb-energetic-yellow); margin-bottom: 0.75rem; }
  .stats-form fieldset { border: 1px solid var(--kb-border); border-radius: 8px; padding: 0.75rem; margin-bottom: 1rem; }
  .stats-form legend { color: var(--kb-field-green); font-weight: 600; padding: 0 0.25rem; }
  .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 0.5rem; margin-bottom: 0.75rem; }
  .stats-grid label { display: flex; flex-direction: column; gap: 0.2rem; font-size: 0.75rem; color: var(--kb-fg-muted); }
  .stats-grid input { background: var(--kb-dark-background); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.4rem; }
  .submit-button { background: var(--kb-field-green); color: var(--kb-dark-background); border: none; border-radius: 4px; padding: 0.5rem 1rem; cursor: pointer; font-weight: 600; }
  .submit-button.secondary { background: transparent; color: var(--kb-field-green); border: 1px solid var(--kb-field-green); }
  .form-error { color: var(--kb-competitionRed, var(--kb-competition-red)); font-weight: 600; margin-bottom: 1rem; }
  .form-notice { color: var(--kb-field-green); font-weight: 600; margin-bottom: 1rem; }
  .file-input { display: block; margin-bottom: 0.75rem; color: var(--kb-fg-muted); font-size: 0.875rem; }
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

/**
 * Statistics table: one row per participant, one column per stat.
 */
function StatsTable({ participants }: { participants: ParticipantUser[] }) {
  return (
    <table class="stats-table">
      <thead>
        <tr>
          <th>Jugador</th>
          {STAT_FIELDS.map((field) => (
            <th key={field}>{STAT_LABELS[field]}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {participants.map((participant) => (
          <tr key={participant.userId}>
            <td>{participant.username}</td>
            {STAT_FIELDS.map((field) => {
              const value = participant.stats?.[field] ?? null;
              return (
                <td key={field} class={value === null ? 'missing' : undefined}>
                  {formatStat(value)}
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * Manual form: one field per stat and participant, plus the total points.
 */
function ManualStatsForm({
  matchId,
  participants,
}: {
  matchId: number;
  participants: ParticipantUser[];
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
                  value={participant.stats?.[field] ?? ''}
                />
              </label>
            ))}
            <label>
              Puntos totales
              <input
                type="number"
                step="1"
                name={`score_${participant.userId}`}
                value={participant.score ?? ''}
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

/** OCR form: uploads a screenshot of the Team Evaluation screen. */
function ExtractStatsForm({ matchId }: { matchId: number }) {
  return (
    <form
      class="stats-form"
      method="post"
      action={`/matches/${matchId}/stats/extract`}
      enctype="multipart/form-data"
    >
      <fieldset>
        <legend>Extraer desde una captura</legend>
        <p>
          Subí la captura de la pantalla de evaluación del equipo. Los jugadores
          se reconocen por su nombre de usuario.
        </p>
        <input
          class="file-input"
          type="file"
          name="file"
          accept="image/*"
          required
        />
        <button class="submit-button secondary" type="submit">
          Extraer estadísticas
        </button>
      </fieldset>
    </form>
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
                />
                <ExtractStatsForm matchId={match.id} />
              </>
            ) : null}
          </>
        )}
      </div>
    </Layout>
  );
}
