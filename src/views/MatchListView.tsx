import { Layout } from '../components/Layout';
import type { MatchDetail } from '../db/matches';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';
import { MatchScoreboard, matchStyles } from './MatchScoreboard';

interface MatchListViewProps {
  matches: MatchDetail[];
  user?: SessionUser;
}

/** History of recorded matches, newest first (order comes from listMatches). */
export function MatchListView({ matches, user }: MatchListViewProps) {
  const nonce = useNonce();
  return (
    <Layout user={user}>
      <style nonce={nonce}>{matchStyles}</style>
      <div class="card">
        <h2>Historial de partidos</h2>
        <p>
          <a href="/matches/new">Registrar nuevo partido</a>
          {' · '}
          <a href="/draws/new">Sortear equipos</a>
        </p>
        {matches.length === 0 ? (
          <p>Todavía no hay partidos registrados. ¡Sumá el primero!</p>
        ) : (
          matches.map((match) => (
            <MatchScoreboard key={match.id} match={match} />
          ))
        )}
      </div>
    </Layout>
  );
}
