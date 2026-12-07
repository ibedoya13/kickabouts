/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';
import expectedJson from '../../ocr-api/tests/expected_players.json';
import type { OcrPlayer } from '../src/lib/ocr';
import { type ExtractionLine, parsePlayers } from '../src/lib/ocrExtraction';

/**
 * Parity with the Python extraction (apps/ocr-api/app/services/extraction.py)
 * against its saved raw OCR dumps. The dumps are gitignored (they carry
 * gamertags), so when they are absent — CI, a fresh clone — the parity cases
 * skip, exactly like tests/test_extraction.py in the Python service. The
 * golden values were read independently from the screenshots.
 */
const expected = expectedJson as Record<string, OcrPlayer[]>;

// The local Python run resolves the "Amarrete" team name through
// OCR_TEAM_ALIASES in its .env; the port takes the same map as a parameter.
const TEAM_ALIASES: Record<string, string> = { Amarrete: 'ibedoya13' };

interface Dump {
  lines: ExtractionLine[];
}

const dumps = import.meta.glob<{ default: Dump }>(
  '../../ocr-api/output/ocr_raw/*.json',
  { eager: true },
);

function dumpFor(stem: string): Dump | undefined {
  for (const [path, mod] of Object.entries(dumps)) {
    if (path.endsWith(`/${stem}.json`)) {
      return mod.default;
    }
  }
  return undefined;
}

describe('parsePlayers (parity with the Python extraction)', () => {
  for (const stem of Object.keys(expected)) {
    it(`extracts ${stem} like the Python service`, () => {
      const dump = dumpFor(stem);
      if (!dump) {
        return; // no dump in this checkout: nothing to be at parity with
      }
      const roster = expected[stem]
        .map((player) => player.username)
        .filter((name): name is string => name !== null);
      expect(parsePlayers(dump.lines, roster, TEAM_ALIASES)).toEqual(
        expected[stem],
      );
    });
  }

  it('keeps the six stats summing to Total Points', () => {
    for (const stem of Object.keys(expected)) {
      const dump = dumpFor(stem);
      if (!dump) {
        return;
      }
      for (const player of parsePlayers(dump.lines)) {
        const sum = Object.values(player.stats).reduce<number>(
          (acc, value) => acc + (value ?? 0),
          0,
        );
        expect(sum).toBe(player.total_points);
      }
    }
  });
});

/** A synthetic OCR line with an axis-aligned box at (x, y). */
function line(
  text: string,
  x: number,
  y: number,
  width = 220,
  height = 30,
  score = 0.99,
): ExtractionLine {
  return {
    text,
    score,
    bbox: [
      [x, y],
      [x + width, y],
      [x + width, y + height],
      [x, y + height],
    ],
  };
}

const EN_LABELS = [
  'Offensive Positioning',
  'Shooting',
  'Dueling',
  'Defensive Positioning',
  'Passing',
  'Dribbling',
];

const ES_LABELS = [
  'Colocación ofensiva',
  'Tiros',
  'Duelo',
  'Colocación defensiva',
  'Pases',
  'Drible',
];

const VALUES = [202, 15, 854, 269, 230, -11];

/** One synthetic player column: profile, total and the six stat rows. */
function column(
  labels: string[],
  username: string,
  totalLabel: string,
): ExtractionLine[] {
  const total = VALUES.reduce((acc, value) => acc + value, 0);
  const lines: ExtractionLine[] = [
    line('Steam', 100, 180, 120),
    line(username, 100, 215, 300),
    line(totalLabel, 100, 300, 260),
    line(String(total), 100, 340, 200, 64),
  ];
  labels.forEach((label, i) => {
    const y = 450 + i * 40;
    lines.push(line(label, 100, y, 340));
    lines.push(line(String(VALUES[i]), 520, y, 90));
  });
  return lines;
}

describe('parsePlayers (synthetic columns)', () => {
  it('snaps a confusable username reading to the roster spelling', () => {
    // The model reads a zero where the roster has a capital O; the roster
    // wins, so the caller can match the column to its own user.
    const players = parsePlayers(
      column(EN_LABELS, 'GreenJ0kerXD', 'Total Points'),
      ['GreenJOkerXD'],
    );
    expect(players).toHaveLength(1);
    expect(players[0].username).toBe('GreenJOkerXD');
    expect(players[0].platform).toBe('Steam');
    expect(players[0].total_points).toBe(1559);
    expect(players[0].stats).toEqual({
      offensive_positioning: 202,
      shooting: 15,
      dueling: 854,
      defensive_positioning: 269,
      passing: 230,
      dribbling: -11,
    });
  });

  it('reads a Spanish UI column', () => {
    const players = parsePlayers(
      column(ES_LABELS, 'ibedoya13', 'Puntos totales'),
      ['ibedoya13'],
    );
    expect(players).toHaveLength(1);
    expect(players[0].username).toBe('ibedoya13');
    expect(players[0].stats.offensive_positioning).toBe(202);
    expect(players[0].stats.dribbling).toBe(-11);
    expect(players[0].total_points).toBe(1559);
  });

  it('keeps the raw reading when no roster name matches', () => {
    const players = parsePlayers(
      column(EN_LABELS, 'SomeOnlineRival', 'Total Points'),
      ['GreenJOkerXD'],
    );
    expect(players[0].username).toBe('SomeOnlineRival');
  });
});
