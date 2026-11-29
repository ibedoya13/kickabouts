-- Game username: the in-game name identifies a player inside the app.
--
-- The previous `display_name` column held the name shown in the pickers and
-- the scoreboards. It is renamed (not recreated) so the NOT NULL constraint
-- and the existing values survive: the name of each player becomes their
-- game username.
--
-- Uniqueness is enforced case-insensitively, so "Luis" and "luis" cannot
-- both exist. Duplicates that already exist are disambiguated with the user
-- id before the index is created.
ALTER TABLE users RENAME COLUMN display_name TO username;

UPDATE users
SET username = username || '-' || id
WHERE id IN (
  SELECT id FROM (
    SELECT id,
           ROW_NUMBER() OVER (PARTITION BY lower(username) ORDER BY id) AS rn
    FROM users
  )
  WHERE rn > 1
);

CREATE UNIQUE INDEX idx_users_username ON users(username COLLATE NOCASE);
