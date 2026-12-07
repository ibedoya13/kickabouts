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
      <style nonce={nonce}>{`
        .list-actions { margin-bottom: 1.25rem; }
      `}</style>
      <div class="card">
        <h2>Historial de partidos</h2>
        <p class="list-actions">
          <a href="/matches/new">Registrar nuevo partido</a>
          {' · '}
          <a href="/draws/new">Sortear equipos</a>
        </p>
        {matches.length === 0 ? (
          <p>Todavía no hay partidos registrados. ¡Suma el primero!</p>
        ) : (
          matches.map((match) => (
            <MatchScoreboard
              key={match.id}
              match={match}
              detailHref={`/matches/${match.id}`}
            />
          ))
        )}
      </div>
    </Layout>
  );
}
