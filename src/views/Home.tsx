import { Layout } from '../components/Layout';

export function Home() {
  return (
    <Layout>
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
