# Inicio de sesión con Google (OAuth 2.0)

Kickabouts usa **Authorization Code + PKCE** contra Google, manejado por el propio Worker:

> **Nota sobre automatización:** el cliente OAuth se crea en el proyecto GCP existente **`amarrete`** (tiene Billing Account configurado — no crear proyectos nuevos). La creación programática de OAuth clients ya **no existe**: las IAP OAuth Admin APIs (`gcloud iap oauth-brands/oauth-clients`) fueron apagadas por Google el 2026-03-19. El cliente se crea desde la consola web (Google Auth Platform → Credentials).

1. `GET /login` genera `state` + `verifier` de PKCE, guarda el par en KV (TTL 10 min) y redirige a Google.
2. `GET /auth/callback` valida el `state`, intercambia el código por tokens en `https://oauth2.googleapis.com/token`, decodifica el ID token y crea la sesión (KV, cookie `session_id` HttpOnly).
3. El `redirect_uri` se construye en runtime desde el origin de la petición (`<origin>/auth/callback`) — no hay variable de configuración para ello; lo que debe estar registrado en GCP son ambos URIs (local y producción).

## Configuración en GCP (una sola vez)

1. En [console.cloud.google.com](https://console.cloud.google.com), crea o selecciona un proyecto (en esta máquina hay `gcloud` configurado, pero los OAuth Clients se gestionan cómodos desde la consola web).
2. **APIs & Services → OAuth consent screen**: tipo _External_, nombre de la app `Kickabouts`, scopes `openid`, `email`, `profile`. En _Test users_ agrega los emails del grupo mientras la app no esté publicada.
3. **APIs & Services → Credentials → Create Credentials → OAuth client ID → Web application**. Authorized redirect URIs:
   - `http://localhost:8787/auth/callback` (desarrollo)
   - `https://kickabouts.amarrete.com/auth/callback` (producción)
4. Copia el **Client ID** y el **Client Secret**.

## Instalación de secretos

Los secretos nunca van en `wrangler.jsonc` (ver `docs/architecture.md`):

```bash
# Producción
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET

# Desarrollo: copia el ejemplo y completa
cp .dev.vars.example .dev.vars
```

`.dev.vars` está en `.gitignore` — jamás se commitea.

## Allowlist de usuarios

Solo pueden iniciar sesión quienes estén configurados en la tabla `users` de D1 (por email). Si el email existe pero es su primer login, se completa su `google_sub`. Si el email no está configurado, se muestra la página "no autorizado" y no se crea sesión. Para dar de alta al primer admin, ver el README (seed con `wrangler d1 execute`); los demás usuarios se administran desde la app (rol admin).
