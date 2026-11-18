-- Local-only seed data for testing the app with a full roster.
-- Applied with: npm run db:seed:local
-- NEVER apply this file against the remote database.

INSERT OR IGNORE INTO users (google_sub, email, display_name, role) VALUES
  (NULL, 'carlos@amarre.com', 'Carlos', 'player'),
  (NULL, 'jahaziel@amarre.com', 'Jahaziel', 'player'),
  (NULL, 'hugo@amarre.com', 'Hugo', 'player'),
  (NULL, 'marlon@amarre.com', 'Marlon', 'player'),
  (NULL, 'yoniffer@amarre.com', 'Yoniffer', 'player');
