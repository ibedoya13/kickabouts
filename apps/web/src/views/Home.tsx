import { Layout } from '../components/Layout';
import {
  radarDialogScript,
  radarStyles,
  UserStatsRadarDialog,
} from '../components/PlayerRadar';
import type { UserStatsAggregate } from '../db/users';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';

interface HomeProps {
  user?: SessionUser;
  /**
   * The signed-in user's own history-averaged stats, for the radar dialog
   * in the history section. Only passed when a session is active; other
   * users' stats are never sent to this page.
   */
  userStats?: UserStatsAggregate;
}

export function Home({ user, userStats }: HomeProps) {
  const nonce = useNonce();
  return (
    <Layout user={user}>
      <style nonce={nonce}>{`
        .close-button { background: transparent; color: var(--kb-fg-muted); border: 1px solid var(--kb-border); border-radius: 4px; padding: 0.35rem 0.75rem; cursor: pointer; font: inherit; white-space: nowrap; }
        .close-button:hover { color: var(--kb-pure-white); }
        ${radarStyles}
      `}</style>
      <div class="card">
        <h2>{user ? 'Bienvenido de nuevo' : 'Entra a la cancha'}</h2>
        <p>
          {user
            ? 'Tu sesión está activa. Registra los resultados de la última jornada o consulta el historial.'
            : 'Inicia sesión con tu cuenta de Google para registrar resultados y sortear equipos. Solo los jugadores configurados por un administrador pueden ingresar.'}
        </p>
        {user ? (
          <a class="cta-button" href="/matches">
            Ir a partidos
          </a>
        ) : (
          <a class="cta-button" href="/login">
            Iniciar sesión con Google
          </a>
        )}
      </div>
      <div class="card">
        <h2>La cancha de tu pandilla</h2>
        <p>
          Registra los resultados de tus partidos de eFootball —1v1, 2v2, 2v3 y
          3v3— y resuelve los empates con penales, como en la cancha.
        </p>
      </div>
      <div class="card">
        <h2>Sortea los equipos</h2>
        <p>
          Selecciona a los jugadores y deja que Kickabouts reparta los equipos
          para el modo cooperativo. El sorteo nunca repite la distribución del
          partido anterior.
        </p>
        {user ? (
          <a class="cta-button" href="/draws/new">
            Sortear equipos
          </a>
        ) : null}
      </div>
      <div class="card">
        <h2>Todo queda en el historial</h2>
        <p>
          Cada partido y cada sorteo quedan registrados para que las
          estadísticas hablen solas.
        </p>
        {user ? (
          <>
            <a
              class="cta-button"
              href={`#home-radar-${user.id}`}
              data-dialog-target={`home-radar-${user.id}`}
              aria-haspopup="dialog"
            >
              Ver mi radar
            </a>
            <UserStatsRadarDialog
              dialogId={`home-radar-${user.id}`}
              username={user.username}
              aggregate={userStats}
            />
            <script
              nonce={nonce}
              dangerouslySetInnerHTML={{ __html: radarDialogScript }}
            />
          </>
        ) : null}
      </div>
    </Layout>
  );
}
