-- Per-player eFootball statistics, extracted from the Team Evaluation
-- screenshot (via the OCR API) or entered manually.
--
-- Every column is nullable: a match may record the score without the detailed
-- stats, and the stats can be completed later.
--
-- The values can be negative (e.g. 'passing' penalties), so no CHECK
-- constraint is applied here. 'total_points' reuses match_participants.score,
-- which keeps its CHECK (score >= 0): eFootball ratings are always positive.

ALTER TABLE match_participants ADD COLUMN offensive_positioning INTEGER;
ALTER TABLE match_participants ADD COLUMN shooting INTEGER;
ALTER TABLE match_participants ADD COLUMN dueling INTEGER;
ALTER TABLE match_participants ADD COLUMN defensive_positioning INTEGER;
ALTER TABLE match_participants ADD COLUMN passing INTEGER;
ALTER TABLE match_participants ADD COLUMN dribbling INTEGER;
