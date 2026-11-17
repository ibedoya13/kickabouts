import type { MatchDetail } from '../db/matches';
import { colors } from '../lib/colors';

/**
 * Shared stylesheet for the match scoreboard. Match views render it once and
 * reuse the class names below.
 */
export const matchStyles = `
  .match-card { border: 1px solid #3b4261; border-radius: 8px; padding: 1rem; margin-bottom: 1rem; }
  .match-header { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; }
  .match-modality { background: ${colors.mediumGray}; color: ${colors.pureWhite}; border-radius: 999px; padding: 0.15rem 0.6rem; font-size: 0.8rem; font-weight: 600; }
  .match-date { color: #565f89; font-size: 0.85rem; }
  .match-teams { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  .match-team { flex: 1; min-width: 0; }
  .match-team h4 { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.25rem; }
  .team-a-name { color: ${colors.sportBlue}; }
  .team-b-name { color: ${colors.competitionRed}; }
  .match-team p { font-size: 0.9rem; line-height: 1.4; }
  .match-score { font-size: 1.75rem; font-weight: 700; text-align: center; white-space: nowrap; }
  .score-a { color: ${colors.sportBlue}; }
  .score-b { color: ${colors.competitionRed}; }
  .match-penalties { text-align: center; color: ${colors.energeticYellow}; font-size: 0.85rem; margin-top: 0.5rem; }
  .created-by { color: #a9b1d6; margin-bottom: 0.5rem; }
`;

/** Formats an ISO timestamp as a medium Spanish date (UTC for determinism). */
function formatPlayedAt(playedAt: string): string {
  const date = new Date(playedAt);
  if (Number.isNaN(date.getTime())) {
    return playedAt;
  }
  return new Intl.DateTimeFormat('es-ES', {
    dateStyle: 'medium',
    timeZone: 'UTC',
  }).format(date);
}

interface MatchScoreboardProps {
  match: MatchDetail;
}

/**
 * Scoreboard card for one match: modality, date, both teams grouped by side,
 * the score in palette colors and the penalty shootout when present.
 */
export function MatchScoreboard({ match }: MatchScoreboardProps) {
  const hasPenalties =
    match.penaltiesTeamA !== null && match.penaltiesTeamB !== null;
  return (
    <article class="match-card">
      <header class="match-header">
        <span class="match-modality">{match.modality}</span>
        <time datetime={match.playedAt}>{formatPlayedAt(match.playedAt)}</time>
      </header>
      <div class="match-teams">
        <div class="match-team">
          <h4 class="team-a-name">Equipo A</h4>
          <p>{match.teamA.map((player) => player.displayName).join(', ')}</p>
        </div>
        <p class="match-score">
          <span class="score-a">{match.scoreTeamA}</span>
          {' - '}
          <span class="score-b">{match.scoreTeamB}</span>
        </p>
        <div class="match-team">
          <h4 class="team-b-name">Equipo B</h4>
          <p>{match.teamB.map((player) => player.displayName).join(', ')}</p>
        </div>
      </div>
      {hasPenalties ? (
        <p class="match-penalties">
          ({match.penaltiesTeamA} - {match.penaltiesTeamB} pen)
        </p>
      ) : null}
    </article>
  );
}
