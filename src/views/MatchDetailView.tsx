import { Layout } from '../components/Layout';
import type { MatchDetail } from '../db/matches';
import type { UserRow } from '../db/users';
import { MatchScoreboard, matchStyles } from './MatchScoreboard';

interface MatchDetailViewProps {
  match: MatchDetail;
  creator?: UserRow | null;
}

/** Single match page: the shared scoreboard plus who recorded the match. */
export function MatchDetailView({ match, creator }: MatchDetailViewProps) {
  return (
    <Layout>
      <style>{matchStyles}</style>
      <div class="card">
        <h2>Detalle del partido</h2>
        <MatchScoreboard match={match} />
        <p class="created-by">
          Registrado por:{' '}
          {creator
            ? `${creator.displayName} (${creator.email})`
            : `Jugador #${match.createdBy}`}
        </p>
        <a href="/matches">Volver al historial</a>
      </div>
    </Layout>
  );
}
