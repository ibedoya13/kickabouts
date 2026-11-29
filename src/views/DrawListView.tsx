import { Layout } from '../components/Layout';
import type { DrawDetail } from '../db/draws';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';

interface DrawListViewProps {
  draws: DrawDetail[];
  user?: SessionUser;
}

/** History of coop draws, newest first (order comes from listDraws). */
export function DrawListView({ draws, user }: DrawListViewProps) {
  const nonce = useNonce();
  return (
    <Layout user={user}>
      <style nonce={nonce}>{`
        .draw-card { border: 1px solid var(--kb-border); border-radius: 8px; padding: 1rem; margin-bottom: 1rem; }
        .draw-header { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem; }
        .draw-modality { background: var(--kb-medium-gray); border: 1px solid var(--kb-border); color: var(--kb-pure-white); border-radius: 999px; padding: 0.15rem 0.6rem; font-size: 0.8rem; font-weight: 600; }
        .draw-date { color: var(--kb-fg-muted); font-size: 0.85rem; }
        .team-a-name { color: var(--kb-sport-blue); font-weight: 600; }
        .team-b-name { color: var(--kb-competition-red); font-weight: 600; }
        .draw-players { color: var(--kb-fg-muted); font-size: 0.9rem; line-height: 1.5; }
      `}</style>
      <div class="card">
        <h2>Historial de sorteos</h2>
        <p>
          <a href="/draws/new">Sortear equipos</a>
        </p>
        {draws.length === 0 ? (
          <p>
            Todavía no hay sorteos registrados. ¡Sorteá los equipos de tu
            próximo partido!
          </p>
        ) : (
          draws.map((draw) => {
            const teamA = draw.teams.filter(
              (participant) => participant.team === 'a',
            );
            const teamB = draw.teams.filter(
              (participant) => participant.team === 'b',
            );
            return (
              <article class="draw-card" key={draw.id}>
                <header class="draw-header">
                  <span class="draw-modality">{draw.modality}</span>
                  <time datetime={draw.createdAt} class="draw-date">
                    {draw.createdAt}
                  </time>
                </header>
                <p class="draw-players">
                  {teamA.length} vs {teamB.length}
                  {' · '}
                  <span class="team-a-name">Equipo A:</span>{' '}
                  {teamA
                    .map((participant) => participant.displayName)
                    .join(', ')}
                  {' · '}
                  <span class="team-b-name">Equipo B:</span>{' '}
                  {teamB
                    .map((participant) => participant.displayName)
                    .join(', ')}
                </p>
                <a href={`/draws/${draw.id}`}>Ver detalle</a>
              </article>
            );
          })
        )}
      </div>
    </Layout>
  );
}
