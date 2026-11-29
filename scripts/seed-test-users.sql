-- Local-only seed data for testing the app with a full roster.
-- Applied with: npm run db:seed:local
-- NEVER apply this file against the remote database.

INSERT OR IGNORE INTO users (google_sub, email, display_name, role) VALUES
  (NULL, 'carlos@amarrete.com', 'Carlos', 'player'),
  (NULL, 'jahaziel@amarrete.com', 'Jahaziel', 'player'),
  (NULL, 'hugo@amarrete.com', 'Hugo', 'player'),
  (NULL, 'marlon@amarrete.com', 'Marlon', 'player'),
  (NULL, 'yoniffer@amarrete.com', 'Yoniffer', 'player');
