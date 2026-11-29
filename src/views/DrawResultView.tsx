import { Layout } from '../components/Layout';
import type { DrawDetail } from '../db/draws';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';

interface DrawResultViewProps {
  draw: DrawDetail;
  user?: SessionUser;
}

/** Single draw page: the two teams plus result recording and redraw actions. */
export function DrawResultView({ draw, user }: DrawResultViewProps) {
  const nonce = useNonce();
  const teamA = draw.teams.filter((participant) => participant.team === 'a');
  const teamB = draw.teams.filter((participant) => participant.team === 'b');
  return (
    <Layout user={user}>
      <style nonce={nonce}>{`
        .draw-meta { color: var(--kb-fg-muted); margin-bottom: 1rem; }
        .draw-modality { background: var(--kb-medium-gray); border: 1px solid var(--kb-border); color: var(--kb-pure-white); border-radius: 999px; padding: 0.15rem 0.6rem; font-size: 0.8rem; font-weight: 600; }
        .draw-teams { display: flex; gap: 1rem; margin-bottom: 1.25rem; }
        .draw-team { flex: 1; min-width: 0; border: 1px solid var(--kb-border); border-radius: 8px; padding: 0.75rem; }
        .draw-team h4 { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.35rem; }
        .team-a-name { color: var(--kb-sport-blue); }
        .team-b-name { color: var(--kb-competition-red); }
        .draw-team p { color: var(--kb-fg-muted); font-size: 0.9rem; line-height: 1.4; }
        .draw-actions { display: flex; align-items: center; gap: 0.75rem; flex-wrap: wrap; }
        .redraw-button { background: transparent; color: var(--kb-energetic-yellow); border: 1px solid var(--kb-border); border-radius: 8px; padding: 0.7rem 1.4rem; cursor: pointer; font-weight: 600; }
        .redraw-button:hover { border-color: var(--kb-energetic-yellow); }
        .redraw-hint { color: var(--kb-fg-muted); font-size: 0.85rem; margin-top: 0.75rem; }
      `}</style>
      <div class="card">
        <h2>Detalle del sorteo</h2>
        <p class="draw-meta">
          <span class="draw-modality">{draw.modality}</span>
          {' · '}
          <time datetime={draw.createdAt}>{draw.createdAt}</time>
        </p>
        <div class="draw-teams">
          <div class="draw-team">
            <h4 class="team-a-name">Equipo A</h4>
            <p>
              {teamA.map((participant) => participant.displayName).join(', ')}
            </p>
          </div>
          <div class="draw-team">
            <h4 class="team-b-name">Equipo B</h4>
            <p>
              {teamB.map((participant) => participant.displayName).join(', ')}
            </p>
          </div>
        </div>
        <div class="draw-actions">
          <a class="cta-button" href={`/matches/new?draw=${draw.id}`}>
            Registrar resultado
          </a>
          <form method="post" action={`/draws/${draw.id}/redraw`}>
            <button class="redraw-button" type="submit">
              Volver a sortear
            </button>
          </form>
          <a href="/draws">Ver historial de sorteos</a>
        </div>
        <p class="redraw-hint">
          «Volver a sortear» garantiza una distribución distinta a la de este
          sorteo.
        </p>
      </div>
    </Layout>
  );
}
