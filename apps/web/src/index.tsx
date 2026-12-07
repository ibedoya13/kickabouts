import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { PropsWithChildren } from 'hono/jsx';
import { jsxRenderer } from 'hono/jsx-renderer';
import { secureHeaders } from 'hono/secure-headers';
import { readSessionUser } from './auth/session';
import { listUserStatsAggregates } from './db/users';
import { contentSecurityPolicy, cspNonce } from './lib/csp';
import { requestLogger } from './lib/logger';
import { NonceContext } from './lib/nonce';
import { authRoutes } from './routes/auth';
import { drawsRoutes } from './routes/draws';
import { matchesRoutes } from './routes/matches';
import { profileRoutes } from './routes/profile';
import { usersRoutes } from './routes/users';
import type { AppEnv } from './types';
import { Home } from './views/Home';

const app = new Hono<AppEnv>();

// Middleware
// Own logger: Hono's built-in one logs the full URL, which would put the
// OAuth authorization code in the Workers logs.
app.use('*', requestLogger);
app.use(
  '*',
  // referrerPolicy 'same-origin': the secureHeaders default ('no-referrer')
  // makes Chromium send `Origin: null` on form POSTs, which the CSRF guard
  // would reject. 'same-origin' keeps referrers private cross-origin while
  // preserving the Origin header on this app's own form submissions.
  secureHeaders({
    referrerPolicy: 'same-origin',
    contentSecurityPolicy,
  }),
);
app.use(
  '/api/*',
  cors({
    origin: ['https://kickabouts.amarrete.com'],
    allowHeaders: ['Content-Type', 'Authorization'],
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    maxAge: 86400,
  }),
);

// JSX renderer
app.use(
  '*',
  jsxRenderer(({ children }: PropsWithChildren, c) => {
    // The nonce ties the inline styles and scripts to the CSP header.
    return (
      <NonceContext.Provider value={cspNonce(c)}>
        <html lang="es">{children}</html>
      </NonceContext.Provider>
    );
  }),
);

// Views
app.get('/', async (c) => {
  const user = (await readSessionUser(c.env, c)) ?? undefined;
  if (!user) {
    return c.render(<Home user={undefined} />);
  }
  // Signed-in only: the user's own history-averaged radar stats.
  const statsByUser = await listUserStatsAggregates(c.env.DB);
  return c.render(<Home user={user} userStats={statsByUser[user.id]} />);
});

// Auth routes
app.route('/', authRoutes);

// Match routes
app.route('/', matchesRoutes);

// Draw routes
app.route('/', drawsRoutes);

// User management routes (admin)
app.route('/', usersRoutes);

// Profile routes (self-service)
app.route('/', profileRoutes);

// API Routes
app.get('/api/health', (c) => {
  return c.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Error handler
app.onError((err, c) => {
  console.error(err);
  return c.json(
    {
      error: 'Internal Server Error',
      path: c.req.path,
      method: c.req.method,
      timestamp: new Date().toISOString(),
    },
    500,
  );
});

// Not found handler
app.notFound((c) => {
  return c.json(
    {
      error: 'Not Found',
      path: c.req.path,
      method: c.req.method,
      timestamp: new Date().toISOString(),
    },
    404,
  );
});

export default app;
