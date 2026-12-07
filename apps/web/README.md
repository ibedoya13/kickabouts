# Kickabouts — Web

Registro de resultados de partidos de eFootball entre jugadores registrados (1v1, 2v2, 2v3, 3v3) y sorteo de equipos para modalidades coop (2v2, 2v3, 3v3), con inicio de sesión de Google y alojamiento en Cloudflare.

Esta app vive en `apps/web` dentro del monorepo; los comandos de abajo se
ejecutan desde esta carpeta, o desde la raíz como `npm run <script>`.

## Stack

- [Hono](https://hono.dev/) 4 — SSR con JSX sobre Cloudflare Workers
- Cloudflare D1 (datos) + KV (sesiones OAuth)
- Vitest + `@cloudflare/vitest-pool-workers`, Biome, TypeScript

En producción el Worker se sirve en `kickabouts.amarrete.com`.

## Comandos

| Comando                | Qué hace                                                               |
| ---------------------- | ---------------------------------------------------------------------- |
| `npm run dev`          | Buildea el cliente de OCR y levanta wrangler (`http://localhost:8787`) |
| `npm run build:client` | Bundle del cliente de OCR del navegador a `public/ocr-client.js`       |
| `npm run test`         | Suite de tests (runtime de Workers con D1/KV locales)                  |
| `npm run lint`         | `biome check` (lint + formato)                                         |
| `npm run format`       | Formateo con Biome                                                     |
| `npm run types`        | Regenera `worker-configuration.d.ts` a partir de `wrangler.jsonc`      |
| `npm run deploy`       | Deploy a Cloudflare                                                    |

## Setup local

1. `npm ci`
2. Aplica las migraciones a la D1 local:

   ```bash
   npx wrangler d1 migrations apply kickabouts-db --local
   ```
3. Para probar el login de Google en local, crea `.dev.vars` (no se commitea) con `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET` de tu OAuth Client de GCP. El redirect URI local es `http://localhost:8787/auth/callback`.
4. Semilla del primer admin (el `google_sub` se completa en el primer login):

   ```bash
   npx wrangler d1 execute kickabouts-db --local --command \
     "INSERT INTO users (google_sub, email, username, role) VALUES (NULL, 'tu-email@gmail.com', 'tuUsuario', 'admin')"
   ```
5. (Opcional) Carga 5 jugadores de prueba para validar con una plantilla completa:

   ```bash
   npm run db:seed:local
   ```

   Solo aplica en local — nunca ejecutes ese archivo contra la base remota.

## Gestión de usuarios

- **En producción**: script `scripts/add-user.sh` — registra usuarios en la D1 remota sin entrar a la app:

  ```bash
  ./scripts/add-user.sh jugador@amarrete.com jugador            # rol player (default)
  ./scripts/add-user.sh jefe@amarrete.com jefe admin             # rol admin
  ./scripts/add-user.sh list                                   # listar usuarios remotos
  ```

  Con `--local` opera sobre la base de desarrollo. El `google_sub` se enlaza en el primer login de cada usuario.

  El `username` es el nombre de usuario del juego: 3-16 caracteres (letras, números, guiones y guiones bajos), único y sin distinguir mayúsculas. Es el identificador que se ve en la app; el correo solo sirve para el login con Google.

- **Desde la app**: un admin también puede dar de alta, renombrar y dar de baja usuarios en `/users`.
- **Autogestión**: cada jugador cambia su nombre de usuario del juego en `/perfil`.

## Estadísticas por jugador

Cada participante puede tener las seis estadísticas de la pantalla **Team
Evaluation** de eFootball (colocación ofensiva, tiros, duelo, colocación
defensiva, pases y drible) además de sus puntos totales.

- **Manual**: en la página del partido, el admin o el creador del partido
  rellena los números de cada jugador.
- **Desde una captura**: el mismo formulario procesa la captura en el
  navegador (OCR con `runonweb/ocr` más las reglas de extracción de
  `apps/ocr-api`) para completar los valores. Los jugadores se emparejan por
  **username**, nunca por la posición de la columna: en la captura la columna
  propia puede ir en medio.

La actualización sólo toca las estadísticas: nunca modifica el resultado, los
penales ni la fecha del partido. Un valor que llegue vacío conserva el que ya
estaba guardado.

La extracción en el navegador recibe el listado de participantes del partido
como _roster_, para que ajuste las lecturas a la grafía exacta con la que está
registrado cada jugador (el modelo confunde `0`/`O` e `l`/`I`). Ver
[`docs/browser-ocr.md`](docs/browser-ocr.md).

Si un formulario falla validación, se re-renderiza con lo cargado y el error
visible (sin perder lo tipeado) en todos los flujos: partidos, sorteos,
estadísticas manuales y usuarios/perfil.

Si un jugador tiene las seis estadísticas almacenadas, su nombre en la tabla
abre un modal con un gráfico radar hexagonal (colocación ofensiva arriba,
tiros noreste, duelo sureste, colocación defensiva abajo, pases suroeste y
drible noroeste). El mismo radar con el promedio del historial está disponible
para el admin en `/users`, y para cada usuario con sesión —solo sobre sus
propias estadísticas— en la pantalla de inicio («Todo queda en el historial»).

## Estructura

```
src/
  index.tsx          # App Hono: rutas y middleware
  types.ts           # Bindings de Workers y tipos de la app
  components/atoms/  # Componentes base de UI
  views/             # Vistas SSR
  client/            # Bundle OCR del navegador (→ public/ocr-client.js)
  db/matches.ts      # Partidos, participantes y estadísticas
  lib/ocr.ts         # Tipos y validación de la extracción en el navegador
  lib/ocrExtraction.ts # Reglas de extracción (port de apps/ocr-api)
migrations/          # Migraciones D1
test/                # Tests con vitest-pool-workers
```

## Documentación

La documentación por tema (arquitectura, modelo de datos, setup de OAuth, despliegue y algoritmo de sorteo) vive en `docs/` y se incorpora junto a cada fase de desarrollo.
