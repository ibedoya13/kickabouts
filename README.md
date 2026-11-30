# Kickabouts

Registro de resultados de partidos de eFootball entre jugadores registrados (1v1, 2v2, 2v3, 3v3), sorteo de equipos para modalidades coop (2v2, 2v3, 3v3) y OCR de capturas de resultado para cargar los datos del partido.

Monorepo con dos aplicaciones desplegables de forma independiente:

| App     | Ruta           | Qué es                                                                       | Dónde corre                                    |
| ------- | -------------- | ---------------------------------------------------------------------------- | ---------------------------------------------- |
| Web     | `apps/web`     | App Hono (SSR) con login de Google, D1 y KV                                  | Cloudflare Workers (`kickabouts.amarrete.com`) |
| API OCR | `apps/ocr-api` | FastAPI + PaddleOCR PP-OCRv6: extrae jugadores y estadísticas de una captura | Cloud Run (GCP)                                |

## Estructura

```
apps/
  web/            # Worker de Cloudflare (TypeScript/Hono, tests, migraciones D1)
  ocr-api/        # API Python (FastAPI, PaddleOCR, Dockerfile para Cloud Run)
biome.json        # lint/formato de todo el JavaScript/TypeScript del monorepo
package.json      # raíz: workspaces npm + scripts que orquestan ambas apps
```

Cada app tiene su propio README con el detalle de setup, configuración y
despliegue: [`apps/web/README.md`](apps/web/README.md) y
[`apps/ocr-api/README.md`](apps/ocr-api/README.md).

## Comandos (desde la raíz)

| Comando                 | Qué hace                                                    |
| ----------------------- | ----------------------------------------------------------- |
| `npm install`           | Instala dependencias de el/los workspaces Node              |
| `npm run dev`           | Servidor local de wrangler (`http://localhost:8787`)        |
| `npm run test`          | Tests de la web + tests de la API OCR                       |
| `npm run test:web`      | Solo tests de la web (runtime de Workers con D1/KV locales) |
| `npm run test:ocr`      | Solo tests de la API OCR (`uv run pytest`)                  |
| `npm run lint`          | `biome check` sobre el monorepo                             |
| `npm run format`        | `biome format --write`                                      |
| `npm run types`         | Regenera `apps/web/worker-configuration.d.ts`               |
| `npm run deploy`        | Deploy de la web a Cloudflare                               |
| `npm run db:seed:local` | Carga jugadores de prueba en la D1 local                    |
| `npm run ocr:sync`      | `uv sync` del entorno de la API OCR                         |
| `npm run ocr:dev`       | API OCR en local (`http://127.0.0.1:8000/docs`)             |

Los comandos de cada app también funcionan desde su carpeta (`cd apps/web && npm run test`).

## Herramientas

- Node + npm workspaces, [Hono](https://hono.dev/) 4, Cloudflare D1/KV, Biome, Vitest
- Python 3.12 con [uv](https://docs.astral.sh/uv/), FastAPI, [PaddleOCR PP-OCRv6](https://huggingface.co/collections/PaddlePaddle/pp-ocrv6)

## Documentación

- `docs/ocr-integration.md` — diseño para registrar estadísticas por jugador
  desde la API OCR (emparejamiento por username, migración de esquema, idempotencia).
- `apps/web/docs/` — despliegue en Cloudflare, setup de OAuth.
- `apps/ocr-api/docs/` — despliegue en Cloud Run, benchmark de tiers del modelo.
