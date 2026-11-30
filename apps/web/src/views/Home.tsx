import { Layout } from '../components/Layout';
import type { SessionUser } from '../types';

interface HomeProps {
  user?: SessionUser;
}

export function Home({ user }: HomeProps) {
  return (
    <Layout user={user}>
      <div class="card">
        <h2>{user ? 'Bienvenido de nuevo' : 'Entra a la cancha'}</h2>
        <p>
          {user
            ? 'Tu sesión está activa. Registrá los resultados de la última jornada o consultá el historial.'
            : 'Iniciá sesión con tu cuenta de Google para registrar resultados y sortear equipos. Solo los jugadores configurados por un administrador pueden ingresar.'}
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
      </div>
    </Layout>
  );
}
