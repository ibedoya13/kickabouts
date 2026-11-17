import { Layout } from '../components/Layout';
import type { UserRow } from '../db/users';
import type { SessionUser } from '../types';

interface MatchFormViewProps {
  users: UserRow[];
  error?: string;
  user?: SessionUser;
}

/** Form to record a new match: modality, team checkboxes, scores and date. */
export function MatchFormView({ users, error, user }: MatchFormViewProps) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <Layout user={user}>
      <style>{`
        .field { display: flex; flex-direction: column; gap: 0.25rem; margin-bottom: 0.75rem; }
        .field input, .field select { background: var(--kb-dark-background); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.5rem; }
        .team-picker { border: 1px solid var(--kb-border); border-radius: 8px; padding: 0.75rem; margin-bottom: 1rem; }
        .team-picker legend { color: var(--kb-field-green); font-weight: 600; padding: 0 0.25rem; }
        .team-picker label { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.25rem; }
        .form-error { color: var(--kb-competition-red); font-weight: 600; margin-bottom: 1rem; }
        .submit-button { background: var(--kb-field-green); color: var(--kb-dark-background); border: none; border-radius: 4px; padding: 0.5rem 1rem; cursor: pointer; font-weight: 600; }
      `}</style>
      <div class="card">
        <h2>Registrar partido</h2>
        {error ? <p class="form-error">{error}</p> : null}
        {users.length === 0 ? (
          <p>No hay jugadores registrados todavía.</p>
        ) : null}
        <form method="post" action="/matches">
          <label class="field">
            Modalidad
            <select name="modality" required>
              <option value="1v1">1v1</option>
              <option value="2v2">2v2</option>
              <option value="2v3">2v3</option>
              <option value="3v3">3v3</option>
            </select>
          </label>
          <fieldset class="team-picker">
            <legend>Equipo A</legend>
            {users.map((user) => (
              <label key={user.id}>
                <input type="checkbox" name="team_a" value={user.id} />
                {user.displayName}
              </label>
            ))}
          </fieldset>
          <fieldset class="team-picker">
            <legend>Equipo B</legend>
            {users.map((user) => (
              <label key={user.id}>
                <input type="checkbox" name="team_b" value={user.id} />
                {user.displayName}
              </label>
            ))}
          </fieldset>
          <label class="field">
            Goles Equipo A
            <input name="score_team_a" type="number" min="0" required />
          </label>
          <label class="field">
            Goles Equipo B
            <input name="score_team_b" type="number" min="0" required />
          </label>
          <label class="field">
            Penales Equipo A (opcional)
            <input name="penalties_team_a" type="number" min="0" />
          </label>
          <label class="field">
            Penales Equipo B (opcional)
            <input name="penalties_team_b" type="number" min="0" />
          </label>
          <label class="field">
            Fecha del partido
            <input name="played_at" type="date" value={today} required />
          </label>
          <button class="submit-button" type="submit">
            Guardar partido
          </button>
        </form>
      </div>
    </Layout>
  );
}
