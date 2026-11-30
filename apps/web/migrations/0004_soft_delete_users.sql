-- Soft delete: users are deactivated instead of deleted.
--
-- matches, match_participants, draws and draw_teams reference users(id), so
-- a hard DELETE fails with a FOREIGN KEY constraint as soon as the user has
-- any history. Deactivating keeps the history intact and still revokes the
-- access at once: the session is revalidated against this table on every
-- request, and the login flow ignores inactive users.
ALTER TABLE users ADD COLUMN active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1));
