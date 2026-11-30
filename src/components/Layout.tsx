import type { PropsWithChildren } from 'hono/jsx';
import { colors } from '../lib/colors';
import { useNonce } from '../lib/nonce';
import type { SessionUser } from '../types';

/** CSS custom properties derived from the palette (single source of truth). */
const paletteVars = Object.entries(colors)
  .map(
    ([key, value]) =>
      `--kb-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}: ${value};`,
  )
  .join(' ');

interface LayoutProps {
  /** Session user, when the request is authenticated. */
  user?: SessionUser;
}

/** Main sections of the site, shown to every authenticated visitor. */
const NAV_LINKS: { href: string; label: string }[] = [
  { href: '/', label: 'Inicio' },
  { href: '/matches', label: 'Partidos' },
  { href: '/matches/new', label: 'Registrar partido' },
  { href: '/draws', label: 'Sorteos' },
  { href: '/draws/new', label: 'Sortear equipos' },
];

/** Sections reserved for administrators. */
const ADMIN_NAV_LINKS: { href: string; label: string }[] = [
  { href: '/users', label: 'Usuarios' },
];

export function Layout({ children, user }: PropsWithChildren<LayoutProps>) {
  const nonce = useNonce();
  return (
    <html lang="es">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <link rel="icon" href="/favicon.ico" />
        <title>Kickabouts</title>
        <style nonce={nonce}>{`
          :root {
            ${paletteVars}
            --kb-border: rgba(255, 255, 255, 0.12);
            --kb-fg-muted: rgba(255, 255, 255, 0.65);
          }
          * { margin: 0; padding: 0; box-sizing: border-box; }
          body { font-family: system-ui, -apple-system, sans-serif; background: var(--kb-dark-background); color: var(--kb-pure-white); min-height: 100vh; }
          .container { max-width: 800px; margin: 0 auto; padding: 2rem; }
          .site-nav { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; padding-bottom: 0.75rem; margin-bottom: 1rem; border-bottom: 1px solid var(--kb-border); }
          .nav-links { display: flex; align-items: center; gap: 1rem; flex-wrap: wrap; list-style: none; margin: 0; padding: 0; font-size: 0.9rem; }
          .nav-links a { color: var(--kb-fg-muted); }
          .nav-links a:hover { color: var(--kb-field-green); text-decoration: none; }
          .nav-admin a { color: var(--kb-energetic-yellow); }
          .user-bar { display: flex; justify-content: flex-end; align-items: center; gap: 0.75rem; font-size: 0.875rem; color: var(--kb-fg-muted); }
          @media (min-width: 720px) {
            .site-nav { flex-wrap: nowrap; }
            .user-bar { margin-left: auto; }
          }
          .user-name { display: inline-flex; align-items: center; gap: 0.5rem; padding: 0.3rem 0.75rem; background: var(--kb-medium-gray); border: 1px solid var(--kb-border); border-radius: 999px; color: var(--kb-pure-white); }
          a.user-name:hover { text-decoration: none; border-color: var(--kb-field-green); }
          .user-role { font-size: 0.7rem; color: var(--kb-energetic-yellow); text-transform: uppercase; letter-spacing: 0.05em; }
          .logout-button { background: transparent; color: var(--kb-fg-muted); border: 1px solid var(--kb-border); border-radius: 999px; padding: 0.3rem 0.9rem; cursor: pointer; font-size: 0.875rem; transition: border-color 0.2s ease, color 0.2s ease; }
          .logout-button:hover { border-color: var(--kb-competition-red); color: var(--kb-competition-red); }
          .header { text-align: center; margin-bottom: 2rem; }
          .header h1 { color: var(--kb-pure-white); font-size: 2.5rem; letter-spacing: -0.02em; }
          .header h1 span { color: var(--kb-field-green); }
          .header p { color: var(--kb-fg-muted); margin-top: 0.25rem; }
          .card { background: var(--kb-medium-gray); border-radius: 12px; padding: 1.5rem; margin-bottom: 1rem; border: 1px solid var(--kb-border); }
          .card h2 { color: var(--kb-pure-white); margin-bottom: 0.75rem; }
          .card h2::after { content: ''; display: block; width: 2.5rem; height: 3px; background: var(--kb-field-green); border-radius: 999px; margin-top: 0.35rem; }
          .card p { color: var(--kb-fg-muted); line-height: 1.6; }
          .card strong { color: var(--kb-pure-white); }
          .footer { text-align: center; margin-top: 2rem; color: var(--kb-fg-muted); font-size: 0.875rem; }
          a { color: var(--kb-field-green); text-decoration: none; }
          a:hover { text-decoration: underline; }
          .cta-button { display: inline-block; background: var(--kb-field-green); color: var(--kb-dark-background); font-weight: 600; border-radius: 8px; padding: 0.7rem 1.4rem; margin-top: 0.5rem; transition: opacity 0.2s ease; }
          .cta-button:hover { text-decoration: none; opacity: 0.9; }
        `}</style>
      </head>
      <body>
        <div class="container">
          <nav class="site-nav" aria-label="Navegación principal">
            {user ? (
              <ul class="nav-links">
                {NAV_LINKS.map((link) => (
                  <li key={link.href}>
                    <a href={link.href}>{link.label}</a>
                  </li>
                ))}
                {user.role === 'admin'
                  ? ADMIN_NAV_LINKS.map((link) => (
                      <li key={link.href} class="nav-admin">
                        <a href={link.href}>{link.label}</a>
                      </li>
                    ))
                  : null}
              </ul>
            ) : (
              <ul class="nav-links">
                <li>
                  <a href="/">Inicio</a>
                </li>
                <li>
                  <a href="/login">Iniciar sesión</a>
                </li>
              </ul>
            )}
            {user ? (
              <div class="user-bar">
                <a class="user-name" href="/perfil">
                  {user.username}
                  {user.role === 'admin' ? (
                    <span class="user-role">admin</span>
                  ) : null}
                </a>
                <form method="post" action="/logout">
                  <button class="logout-button" type="submit">
                    Salir
                  </button>
                </form>
              </div>
            ) : null}
          </nav>
          <header class="header">
            <h1>
              Kick<span>abouts</span>
            </h1>
            <p>Resultados y sorteo de equipos de eFootball</p>
          </header>
          {children}
          <footer class="footer">
            <p>Hecho con Hono + Cloudflare Workers</p>
          </footer>
        </div>
      </body>
    </html>
  );
}
