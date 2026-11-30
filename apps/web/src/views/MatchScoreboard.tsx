import type { MatchDetail, ParticipantUser } from '../db/matches';

/**
 * Shared stylesheet for the match scoreboard. Match views render it once and
 * reuse the class names below. Colors come from the palette CSS variables
 * defined in Layout (:root), which are derived from src/lib/colors.ts.
 */
export const matchStyles = `
  .match-card { border: 1px solid var(--kb-border); border-radius: 8px; padding: 1rem; margin-bottom: 1rem; }
  .match-header { display: flex; justify-content: space-between; align-items: center; gap: 0.5rem; margin-bottom: 0.75rem; }
  .match-modality { background: var(--kb-medium-gray); color: var(--kb-pure-white); border-radius: 999px; padding: 0.15rem 0.6rem; font-size: 0.8rem; font-weight: 600; }
  .online-badge { background: var(--kb-energetic-yellow); color: var(--kb-dark-background); border-radius: 999px; padding: 0.05rem 0.45rem; font-size: 0.65rem; font-weight: 700; text-transform: uppercase; margin-left: 0.4rem; vertical-align: middle; }
  .match-date { color: var(--kb-fg-muted); font-size: 0.85rem; }
  .match-teams { display: flex; align-items: center; justify-content: space-between; gap: 1rem; }
  .match-team { flex: 1; min-width: 0; }
  .match-team h4 { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 0.25rem; }
  .team-a-name { color: var(--kb-sport-blue); }
  .team-b-name { color: var(--kb-competition-red); }
  .match-team p { font-size: 0.9rem; line-height: 1.4; }
  .match-score { font-size: 1.75rem; font-weight: 700; text-align: center; white-space: nowrap; }
  .score-a { color: var(--kb-sport-blue); }
  .score-b { color: var(--kb-competition-red); }
  .match-penalties { text-align: center; color: var(--kb-energetic-yellow); font-size: 0.85rem; margin-top: 0.5rem; }
  .match-detail-link { display: inline-block; margin-top: 0.75rem; font-size: 0.85rem; }
  .created-by { color: var(--kb-fg-muted); margin-bottom: 0.5rem; }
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

/**
 * Formats a participant as 'Name (N pts)' with a Spanish-formatted score, or
 * just the display name when the player has no score.
 */
function formatParticipant(player: ParticipantUser): string {
  if (player.score === null) {
    return player.username;
  }
  return `${player.username} (${player.score.toLocaleString('es-ES')} pts)`;
}

interface MatchScoreboardProps {
  match: MatchDetail;
  /**
   * When set, a "Ver detalle" link points to the match page. The list passes
   * it; the detail page itself does not (it would link to itself).
   */
  detailHref?: string;
}

/**
 * Scoreboard card for one match: modality, date, both teams grouped by side,
 * the score in palette colors and the penalty shootout when present.
 */
export function MatchScoreboard({ match, detailHref }: MatchScoreboardProps) {
  const hasPenalties =
    match.penaltiesTeamA !== null && match.penaltiesTeamB !== null;
  return (
    <article class="match-card">
      <header class="match-header">
        <span class="match-modality">
          {match.modality}
          {match.vsOnline ? <span class="online-badge">online</span> : null}
        </span>
        <time datetime={match.playedAt}>{formatPlayedAt(match.playedAt)}</time>
      </header>
      <div class="match-teams">
        <div class="match-team">
          <h4 class="team-a-name">Equipo A</h4>
          <p>{match.teamA.map(formatParticipant).join(', ')}</p>
        </div>
        <p class="match-score">
          <span class="score-a">{match.scoreTeamA}</span>
          {' - '}
          <span class="score-b">{match.scoreTeamB}</span>
        </p>
        <div class="match-team">
          <h4 class="team-b-name">Equipo B</h4>
          {match.vsOnline ? (
            <p>Rivales en línea</p>
          ) : (
            <p>{match.teamB.map(formatParticipant).join(', ')}</p>
          )}
        </div>
      </div>
      {hasPenalties ? (
        <p class="match-penalties">
          ({match.penaltiesTeamA} - {match.penaltiesTeamB} pen)
        </p>
      ) : null}
      {detailHref ? (
        <a class="match-detail-link" href={detailHref}>
          Ver detalle
        </a>
      ) : null}
    </article>
  );
}
