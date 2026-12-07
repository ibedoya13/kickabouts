# Despliegue

## Orden de despliegue

```bash
npm run types                                        # regenerar tipos si cambió wrangler.jsonc
npx wrangler d1 migrations apply kickabouts-db --remote  # migraciones de producción
npm run deploy                                       # deploy + adjunta el custom domain
```

`npm run deploy` buildea primero el cliente de OCR del navegador
(`build:client` → `public/ocr-client.js`) y después despliega; el bundle es
un asset más de `public/` y no se versiona. El resto de assets (favicon)
viaja tal cual.

## Secretos

Nunca van en `wrangler.jsonc`. Se instalan una vez y solo se actualizan si rotan:

```bash
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

En local viven en `.dev.vars` (gitignored; ver `.dev.vars.example`).

## Dominio y redirección OAuth

- El custom domain es `kickabouts.amarrete.com` (`routes` con `custom_domain: true` en `wrangler.jsonc`); Cloudflare lo adjunta y crea el DNS al hacer deploy — la zona `amarrete.com` debe seguir activa en la misma cuenta.
- La var `APP_ORIGIN` (`https://kickabouts.amarrete.com`) define el `redirect_uri` que envía `/login`; debe coincidir EXACTAMENTE con un URI registrado en el OAuth Client de GCP (ver `docs/oauth-setup.md`). Si se cambia el dominio: actualizar `APP_ORIGIN`, el `routes` de `wrangler.jsonc` y el URI autorizado en la consola de GCP.

## Alta del administrador (solo la primera vez)

```bash
npx wrangler d1 execute kickabouts-db --remote --command \
  "INSERT OR IGNORE INTO users (google_sub, email, username, role) VALUES (NULL, 'luisbedoya13@gmail.com', 'luis', 'admin')"
```

El `google_sub` se completa en el primer login; los demás usuarios se dan de alta desde `/users` (admin).

## Verificación post-deploy

1. `https://kickabouts.amarrete.com/api/health` → `{"status":"ok",...}`.
2. `https://kickabouts.amarrete.com/favicon.ico` → 200 (`image/vnd.microsoft.icon`, servido por la capa de assets).
3. `curl -sI https://kickabouts.amarrete.com/login` → `Location` hacia `accounts.google.com` con `client_id` real, `redirect_uri=https://kickabouts.amarrete.com/auth/callback` y `code_challenge_method=S256`.
4. `/matches`, `/users`, `/draws` anónimos → 302 a `/login`.
5. Login real en el navegador: debe redirigir de vuelta a `/` con sesión (nombre en la barra superior).
6. En el detalle de un partido, «Extraer desde una captura» procesa una captura en el navegador y actualiza las estadísticas (la primera vez descarga el modelo ~6 MB; ver `docs/browser-ocr.md`).

## Rollback

`npx wrangler rollback` revierte a la versión anterior del Worker; las migraciones D1 no se revierten automáticamente (escribir una migración compensatoria si hiciera falta).
