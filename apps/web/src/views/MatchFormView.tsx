import { Layout } from '../components/Layout';
import type { DrawModality } from '../db/draws';
import type { PlayerOption } from '../db/users';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';

/** Teams preloaded from a coop draw (query param ?draw=<id>). */
export interface MatchFormPresets {
  modality: DrawModality;
  teamA: number[];
  teamB: number[];
  drawId: number;
}

/**
 * Values submitted by the user, echoed back into the form when a validation
 * error re-renders it, so nothing typed is lost.
 */
export interface MatchFormValues {
  vsOnline: boolean;
  modality: string;
  teamA: number[];
  teamB: number[];
  playerScores: Record<number, string>;
  scoreTeamA: string;
  scoreTeamB: string;
  penaltiesTeamA: string;
  penaltiesTeamB: string;
  playedAt: string;
}

interface MatchFormViewProps {
  users: PlayerOption[];
  error?: string;
  user?: SessionUser;
  presets?: MatchFormPresets;
  /** Values from a failed submission, taking precedence over presets. */
  submitted?: MatchFormValues;
}

/**
 * Dependency-free script for the match form: hides the team B picker while
 * the 'Rivales en línea' radio is selected (anonymous rivals have no
 * registered players), and marks the penalties inputs as required while the
 * score is a draw (the server rejects a draw without penalties).
 * Uses the RadioNodeList value API so the markup stays clean.
 */
const matchFormScript = `(function () {
  var form = document.querySelector('form[action="/matches"]');
  if (!form) return;
  var teamB = form.querySelector('[data-team-b]');
  var rivals = form.elements.vs_online;
  if (rivals && !rivals.value) {
    rivals.value = '0';
  }
  var scoreA = form.elements.score_team_a;
  var scoreB = form.elements.score_team_b;
  var penA = form.elements.penalties_team_a;
  var penB = form.elements.penalties_team_b;
  var hint = document.getElementById('penalties-hint');
  function syncPenalties() {
    var tie = !!scoreA && !!scoreB && scoreA.value !== '' && scoreA.value === scoreB.value;
    if (penA) penA.required = tie;
    if (penB) penB.required = tie;
    if (hint) hint.hidden = !tie;
  }
  function sync() {
    var online = !!rivals && rivals.value === '1';
    if (teamB) teamB.hidden = online;
    syncPenalties();
  }
  Array.prototype.forEach.call(rivals, function (radio) {
    radio.addEventListener('change', sync);
  });
  [scoreA, scoreB].forEach(function (input) {
    if (input) input.addEventListener('input', syncPenalties);
  });
  sync();
})();`;

/** Form to record a new match: modality, team checkboxes, scores and date. */
export function MatchFormView({
  users,
  error,
  user,
  presets,
  submitted,
}: MatchFormViewProps) {
  const nonce = useNonce();
  const today = new Date().toISOString().slice(0, 10);
  const vsOnline = submitted?.vsOnline ?? false;
  const modality = submitted?.modality ?? presets?.modality;
  const teamAValues = submitted?.teamA ?? presets?.teamA ?? [];
  const teamBValues = submitted?.teamB ?? presets?.teamB ?? [];
  return (
    <Layout user={user}>
      <style nonce={nonce}>{`
        .field { display: flex; flex-direction: column; gap: 0.25rem; margin-bottom: 0.75rem; }
        .field input, .field select { background: var(--kb-dark-background); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.5rem; }
        .team-picker { border: 1px solid var(--kb-border); border-radius: 8px; padding: 0.75rem; margin-bottom: 1rem; }
        .team-picker legend { color: var(--kb-field-green); font-weight: 600; padding: 0 0.25rem; }
        .team-picker label { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.25rem; }
        .team-hint { color: var(--kb-fg-muted); font-size: 0.8rem; margin: 0 0 0.5rem; }
        .player-score { width: 5.5rem; margin-left: auto; background: var(--kb-dark-background); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.15rem 0.3rem; }
        .form-error { color: var(--kb-competition-red); font-weight: 600; margin-bottom: 1rem; }
        .preset-note { color: var(--kb-energetic-yellow); font-weight: 600; margin-bottom: 1rem; }
        .submit-button { background: var(--kb-field-green); color: var(--kb-dark-background); border: none; border-radius: 4px; padding: 0.5rem 1rem; cursor: pointer; font-weight: 600; }
      `}</style>
      <div class="card">
        <h2>Registrar partido</h2>
        {error ? <p class="form-error">{error}</p> : null}
        {presets ? (
          <p class="preset-note">
            Equipos precargados del sorteo #{presets.drawId}
          </p>
        ) : null}
        {users.length === 0 ? (
          <p>No hay jugadores registrados todavía.</p>
        ) : null}
        <form method="post" action="/matches">
          <fieldset class="team-picker">
            <legend>Rivales</legend>
            <label>
              <input
                type="radio"
                name="vs_online"
                value="0"
                checked={submitted ? !vsOnline : presets === undefined}
              />
              Jugadores registrados
            </label>
            <label>
              <input
                type="radio"
                name="vs_online"
                value="1"
                checked={vsOnline}
                disabled={presets !== undefined}
              />
              Rivales en línea
            </label>
          </fieldset>
          <label class="field">
            Modalidad
            <select name="modality" required>
              <option value="1v1" selected={modality === '1v1'}>
                1v1
              </option>
              <option value="2v2" selected={modality === '2v2'}>
                2v2
              </option>
              <option value="2v3" selected={modality === '2v3'}>
                2v3
              </option>
              <option value="3v3" selected={modality === '3v3'}>
                3v3
              </option>
            </select>
          </label>
          <fieldset class="team-picker">
            <legend>Equipo A</legend>
            {users.map((user) => (
              <label key={user.id}>
                <input
                  type="checkbox"
                  name="team_a"
                  value={user.id}
                  checked={teamAValues.includes(user.id)}
                />
                {user.username}
                <input
                  class="player-score"
                  type="number"
                  name={`score_${user.id}`}
                  value={submitted?.playerScores[user.id] ?? ''}
                  placeholder="Puntos"
                  min="0"
                  step="1"
                  title="Puntuación del jugador (habitual 800-2000)"
                  aria-label={`Puntuación de ${user.username}`}
                />
              </label>
            ))}
          </fieldset>
          <fieldset class="team-picker" data-team-b>
            <legend>Equipo B</legend>
            <p class="team-hint">
              Solo para rivales registrados — ignora este equipo si eliges
              rivales en línea
            </p>
            {users.map((user) => (
              <label key={user.id}>
                <input
                  type="checkbox"
                  name="team_b"
                  value={user.id}
                  checked={teamBValues.includes(user.id)}
                />
                {user.username}
                <input
                  class="player-score"
                  type="number"
                  name={`score_${user.id}`}
                  value={submitted?.playerScores[user.id] ?? ''}
                  placeholder="Puntos"
                  min="0"
                  step="1"
                  title="Puntuación del jugador (habitual 800-2000)"
                  aria-label={`Puntuación de ${user.username}`}
                />
              </label>
            ))}
          </fieldset>
          <label class="field">
            Goles Equipo A
            <input
              name="score_team_a"
              type="number"
              min="0"
              required
              value={submitted?.scoreTeamA ?? ''}
            />
          </label>
          <label class="field">
            Goles Equipo B
            <input
              name="score_team_b"
              type="number"
              min="0"
              required
              value={submitted?.scoreTeamB ?? ''}
            />
          </label>
          <p class="team-hint" id="penalties-hint" hidden>
            En caso de empate, los penales son obligatorios y deben ser
            distintos.
          </p>
          <label class="field">
            Penales Equipo A (opcional)
            <input
              name="penalties_team_a"
              type="number"
              min="0"
              value={submitted?.penaltiesTeamA ?? ''}
            />
          </label>
          <label class="field">
            Penales Equipo B (opcional)
            <input
              name="penalties_team_b"
              type="number"
              min="0"
              value={submitted?.penaltiesTeamB ?? ''}
            />
          </label>
          <label class="field">
            Fecha del partido
            <input
              name="played_at"
              type="date"
              value={submitted?.playedAt || today}
              required
            />
          </label>
          <button class="submit-button" type="submit">
            Guardar partido
          </button>
        </form>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{ __html: matchFormScript }}
        />
      </div>
    </Layout>
  );
}
