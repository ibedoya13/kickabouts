import type { PropsWithChildren } from 'hono/jsx';
import { colors } from '../lib/colors';

/** CSS custom properties derived from the palette (single source of truth). */
const paletteVars = Object.entries(colors)
  .map(
    ([key, value]) =>
      `--kb-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}: ${value};`,
  )
  .join(' ');

export function Layout({ children }: PropsWithChildren) {
  return (
    <html lang="es">
      <head>
        <meta charset="UTF-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1.0" />
        <title>Kickabouts</title>
        <style>{`
          :root {
            ${paletteVars}
            --kb-border: rgba(255, 255, 255, 0.12);
            --kb-fg-muted: rgba(255, 255, 255, 0.65);
          }
          * { margin: 0; padding: 0; box-sizing: border-box; }
          body { font-family: system-ui, -apple-system, sans-serif; background: var(--kb-dark-background); color: var(--kb-pure-white); min-height: 100vh; }
          .container { max-width: 800px; margin: 0 auto; padding: 2rem; }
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
          .nav { display: flex; gap: 0.75rem; justify-content: center; margin-bottom: 2rem; flex-wrap: wrap; }
          .nav a { padding: 0.5rem 1.1rem; background: var(--kb-medium-gray); border-radius: 999px; border: 1px solid var(--kb-border); color: var(--kb-pure-white); font-weight: 500; transition: border-color 0.2s ease, color 0.2s ease; }
          .nav a:hover { border-color: var(--kb-field-green); color: var(--kb-field-green); text-decoration: none; }
        `}</style>
      </head>
      <body>
        <div class="container">
          <header class="header">
            <h1>
              Kick<span>abouts</span>
            </h1>
            <p>Resultados y sorteo de equipos de eFootball</p>
          </header>
          <nav class="nav">
            <a href="/">Inicio</a>
            <a href="/matches">Partidos</a>
            <a href="/login">Iniciar sesión</a>
          </nav>
          {children}
          <footer class="footer">
            <p>Hecho con Hono + Cloudflare Workers</p>
          </footer>
        </div>
      </body>
    </html>
  );
}
