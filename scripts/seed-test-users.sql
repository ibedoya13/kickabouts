-- Local-only seed data for testing the app with a full roster.
-- Applied with: npm run db:seed:local
-- NEVER apply this file against the remote database.

INSERT OR IGNORE INTO users (google_sub, email, username, role) VALUES
  (NULL, 'carlos@amarrete.com', 'carlos', 'player'),
  (NULL, 'jahaziel@amarrete.com', 'jahaziel', 'player'),
  (NULL, 'hugo@amarrete.com', 'hugo', 'player'),
  (NULL, 'marlon@amarrete.com', 'marlon', 'player'),
  (NULL, 'yoniffer@amarrete.com', 'yoniffer', 'player');
