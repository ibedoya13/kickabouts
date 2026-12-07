import { Layout } from '../components/Layout';
import type { DrawModality } from '../db/draws';
import type { PlayerOption } from '../db/users';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';

interface DrawFormViewProps {
  users: PlayerOption[];
  error?: string;
  user?: SessionUser;
  /** Values from a failed submission, echoed back into the form. */
  submitted?: { modality: string; players: number[] };
}

/** Players required by each coop modality, for the option hints. */
const MODALITY_OPTIONS: { value: DrawModality; players: number }[] = [
  { value: '2v2', players: 4 },
  { value: '2v3', players: 5 },
  { value: '3v3', players: 6 },
];

/** Form to run a coop draw: modality and a single group of player checkboxes. */
export function DrawFormView({
  users,
  error,
  user,
  submitted,
}: DrawFormViewProps) {
  const nonce = useNonce();
  return (
    <Layout user={user}>
      <style nonce={nonce}>{`
        .field { display: flex; flex-direction: column; gap: 0.25rem; margin-bottom: 0.75rem; }
        .field select { background: var(--kb-dark-background); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.5rem; }
        .player-picker { border: 1px solid var(--kb-border); border-radius: 8px; padding: 0.75rem; margin-bottom: 1rem; }
        .player-picker legend { color: var(--kb-field-green); font-weight: 600; padding: 0 0.25rem; }
        .player-picker label { display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.25rem; }
        .form-error { color: var(--kb-competition-red); font-weight: 600; margin-bottom: 1rem; }
        .submit-button { background: var(--kb-field-green); color: var(--kb-dark-background); border: none; border-radius: 4px; padding: 0.5rem 1rem; cursor: pointer; font-weight: 600; }
      `}</style>
      <div class="card">
        <h2>Sortear equipos</h2>
        {error ? <p class="form-error">{error}</p> : null}
        {users.length === 0 ? (
          <p>No hay jugadores registrados todavía.</p>
        ) : null}
        <form method="post" action="/draws">
          <label class="field">
            Modalidad
            <select name="modality" required>
              {MODALITY_OPTIONS.map((option) => (
                <option
                  key={option.value}
                  value={option.value}
                  selected={submitted?.modality === option.value}
                >
                  {option.value} (requiere {option.players} jugadores)
                </option>
              ))}
            </select>
          </label>
          <fieldset class="player-picker">
            <legend>Jugadores</legend>
            {users.map((player) => (
              <label key={player.id}>
                <input
                  type="checkbox"
                  name="players"
                  value={player.id}
                  checked={submitted?.players.includes(player.id) ?? false}
                />
                {player.username}
              </label>
            ))}
          </fieldset>
          <button class="submit-button" type="submit">
            Sortear equipos
          </button>
        </form>
      </div>
    </Layout>
  );
}
