CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  google_sub TEXT UNIQUE, -- NULL until first login; filled then
  email TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'player' CHECK (role IN ('admin','player')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE matches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  modality TEXT NOT NULL CHECK (modality IN ('1v1','2v2','2v3','3v3')),
  score_team_a INTEGER NOT NULL CHECK (score_team_a >= 0),
  score_team_b INTEGER NOT NULL CHECK (score_team_b >= 0),
  penalties_team_a INTEGER CHECK (penalties_team_a >= 0),
  penalties_team_b INTEGER CHECK (penalties_team_b >= 0),
  played_at TEXT NOT NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One row per player on each side of a match (team: 'a' | 'b')
CREATE TABLE match_participants (
  match_id INTEGER NOT NULL REFERENCES matches(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  team TEXT NOT NULL CHECK (team IN ('a','b')),
  PRIMARY KEY (match_id, user_id)
);

CREATE TABLE draws (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  modality TEXT NOT NULL CHECK (modality IN ('2v2','2v3','3v3')),
  players_signature TEXT NOT NULL, -- sorted selected user ids: '1,2,3,4'
  distribution_signature TEXT NOT NULL, -- canonical distribution signature
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_draws_lookup ON draws(players_signature, modality);

CREATE TABLE draw_teams (
  draw_id INTEGER NOT NULL REFERENCES draws(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  team TEXT NOT NULL CHECK (team IN ('a','b')),
  PRIMARY KEY (draw_id, user_id)
);
