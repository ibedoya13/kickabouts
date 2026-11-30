-- Matches where team B is anonymous online rivals (no user rows).
ALTER TABLE matches ADD COLUMN vs_online INTEGER NOT NULL DEFAULT 0 CHECK (vs_online IN (0,1));
