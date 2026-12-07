import { Layout } from '../components/Layout';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';

interface ProfileViewProps {
  user: SessionUser;
  error?: string;
  /** Username typed in a failed submission, echoed back into the input. */
  attemptedUsername?: string;
}

/** Player profile: shows the game username and lets the player change it. */
export function ProfileView({
  user,
  error,
  attemptedUsername,
}: ProfileViewProps) {
  const nonce = useNonce();
  return (
    <Layout user={user}>
      <style nonce={nonce}>{`
        .field { display: flex; flex-direction: column; gap: 0.25rem; margin-bottom: 0.75rem; }
        .field input { background: var(--kb-dark-background); color: var(--kb-pure-white); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.5rem; }
        .submit-button { background: var(--kb-field-green); color: var(--kb-dark-background); border: none; border-radius: 4px; padding: 0.5rem 1rem; cursor: pointer; font-weight: 600; }
        .form-error { color: var(--kb-competition-red); margin-bottom: 1rem; }
        .profile-hint { color: var(--kb-fg-muted); font-size: 0.85rem; margin-top: 0.5rem; }
      `}</style>
      <div class="card">
        <h2>Mi perfil</h2>
        {error ? <p class="form-error">{error}</p> : null}
        <p>
          Tu nombre de usuario del juego es <strong>{user.username}</strong>. Es
          como te identifican en los partidos, los sorteos y el historial.
        </p>
        <form method="post" action="/perfil/username">
          <label class="field">
            Nombre de usuario del juego
            <input
              name="username"
              type="text"
              value={attemptedUsername ?? user.username}
              minlength={3}
              maxlength={16}
              pattern="[A-Za-z0-9_-]+"
              required
            />
          </label>
          <button class="submit-button" type="submit">
            Guardar
          </button>
          <p class="profile-hint">
            Entre 3 y 16 caracteres: letras, números, guiones y guiones bajos.
          </p>
        </form>
      </div>
    </Layout>
  );
}
