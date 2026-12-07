import { describe, expect, it } from 'vitest';
import { parseExtractedPlayersJson } from '../src/lib/ocr';

describe('parseExtractedPlayersJson', () => {
  it('normalizes a well-formed browser extraction', () => {
    const players = parseExtractedPlayersJson({
      players: [
        {
          username: 'CreatorUser',
          platform: 'Steam',
          team_name: null,
          total_points: 783,
          stats: {
            offensive_positioning: 79,
            shooting: 71,
            dueling: 505,
            defensive_positioning: 253,
            passing: -56,
            dribbling: -69,
          },
        },
      ],
    });
    expect(players).toEqual([
      {
        username: 'CreatorUser',
        platform: 'Steam',
        team_name: null,
        total_points: 783,
        stats: {
          offensive_positioning: 79,
          shooting: 71,
          dueling: 505,
          defensive_positioning: 253,
          passing: -56,
          dribbling: -69,
        },
      },
    ]);
  });

  it('turns missing or malformed fields into nulls instead of trusting them', () => {
    const players = parseExtractedPlayersJson({
      players: [
        {
          username: 42,
          total_points: '783',
          stats: { shooting: 71.9, passing: Number.NaN },
        },
        'not-a-player',
      ],
    });
    expect(players).toEqual([
      {
        username: null,
        platform: null,
        team_name: null,
        total_points: null,
        stats: {
          offensive_positioning: null,
          shooting: 71,
          dueling: null,
          defensive_positioning: null,
          passing: null,
          dribbling: null,
        },
      },
      {
        username: null,
        platform: null,
        team_name: null,
        total_points: null,
        stats: {
          offensive_positioning: null,
          shooting: null,
          dueling: null,
          defensive_positioning: null,
          passing: null,
          dribbling: null,
        },
      },
    ]);
  });

  it('caps the number of players like the OCR API client does', () => {
    const many = Array.from({ length: 20 }, () => ({ username: 'X' }));
    expect(parseExtractedPlayersJson({ players: many })).toHaveLength(8);
  });

  it('rejects bodies that are not a players payload', () => {
    expect(parseExtractedPlayersJson(null)).toBeNull();
    expect(parseExtractedPlayersJson('players')).toBeNull();
    expect(parseExtractedPlayersJson({})).toBeNull();
    expect(parseExtractedPlayersJson({ players: 'nope' })).toBeNull();
  });
});
