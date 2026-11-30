-- Optional per-player performance score (eFootball, typically 800-2000).
ALTER TABLE match_participants ADD COLUMN score INTEGER CHECK (score >= 0);
