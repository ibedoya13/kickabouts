# Despliegue en Cloud Run

> **Retirado (2026-12):** el servicio ya no está desplegado. La instancia de
> Cloud Run, el repositorio de Artifact Registry, el secreto y las cuentas de
> servicio de este servicio fueron eliminados del proyecto GCP. Este documento
> queda como registro histórico del despliegue.

La API OCR se despliega como servicio independiente del Worker de Cloudflare
que sirve la app. Se construye con Cloud Build y corre en Cloud Run dentro del
proyecto de GCP (por defecto, el proyecto configurado en `gcloud`).

## Roster: la app es la fuente de verdad

El endpoint `POST /api/v1/extract` acepta un campo de formulario opcional
`roster` con un JSON de usernames:

```bash
curl -F "file=@captura.png" -F 'roster=["Amarrete","crak_kio"]' \
  http://127.0.0.1:8000/api/v1/extract
```

Con roster, las lecturas del OCR se ajustan a esa grafía exacta (el modelo
confunde `0`/`O`, `l`/`I`/`1`), así que el llamador puede emparejar el
resultado contra sus propios usuarios sin adivinar. Sin roster se usan las
variables `OCR_KNOWN_USERNAMES` y `OCR_TEAM_ALIASES` del entorno.

Es lo que hace la app web: manda los participantes del partido como roster.

## Despliegue actual

| Dato              | Valor |
| ----------------- | ----- |
| Proyecto          | `amarrete` |
| Región            | `us-central1` |
| Servicio          | `kickabouts-ocr` |
| URL               | `https://kickabouts-ocr-akeen4rlgq-uc.a.run.app` |
| Imagen            | `us-central1-docker.pkg.dev/amarrete/cloud-run/kickabouts-ocr:<tag>` |
| Acceso            | **privado**: IAM exige un token de Google (`roles/run.invoker`) |
| Credencial extra  | `X-API-Key` (el secreto vive en Secret Manager) |
| Secreto           | `ocr-api-key` |
| Runtime           | `kickabouts-ocr-run@amarrete.iam.gserviceaccount.com` |
| Invocable por     | `kickabouts-ocr-caller@amarrete.iam.gserviceaccount.com` |

El servicio **no** acepta llamadas anónimas: la política IAM sólo tiene un
binding, `roles/run.invoker` para la cuenta que usa el Worker. Quien tenga la
API key sin un token de Google recibe un 403 antes de llegar a la aplicación.

El Worker se autentica con un token firmado por la cuenta de servicio
(`apps/web/src/lib/gcpToken.ts`), que se guarda como secreto del Worker:

```bash
cd apps/web
npx wrangler secret put OCR_GCP_SERVICE_ACCOUNT < llave.json
```

La API key se conserva como **segunda capa** independiente: aunque el token se
filtrara, la API exige además `X-API-Key`:

```bash
cd apps/web
printf '%s' "$OCR_API_KEY" | npx wrangler secret put OCR_API_KEY
```

y apunta a la URL en `vars.OCR_API_URL` de `apps/web/wrangler.jsonc`.

Latencia medida en el servicio desplegado (tier `tiny`, 1 vCPU / 1 GiB):
**~15 s por captura**. En local sobre arm64 la misma captura tarda ~1 s. El
cliente del Worker corta a los 120 s (`OCR_REQUEST_TIMEOUT_MS` en
`apps/web/src/lib/ocr.ts`), igual que el `--timeout` del servicio.

## Requisitos

- `gcloud` autenticado con permisos sobre el proyecto (`run`, `cloudbuild`,
  `artifactregistry`).
- Docker **no** hace falta en local: la imagen se construye en Cloud Build.

## Despliegue

```bash
cd apps/ocr-api
./scripts/deploy_cloud_run.sh            # servicio privado (requiere ID token)
./scripts/deploy_cloud_run.sh --public   # permite llamadas sin autenticar
```

Variables de entorno opcionales del script:

| Variable         | Default          |
| ---------------- | ---------------- |
| `GCP_PROJECT`    | proyecto de `gcloud` |
| `GCP_REGION`     | `us-central1`    |
| `OCR_SERVICE`    | `kickabouts-ocr` |
| `OCR_REPO`       | `cloud-run` (repositorio de Artifact Registry) |
| `OCR_MODEL_TIER` | `tiny`           |

El script habilita las APIs necesarias, crea el repositorio de Artifact
Registry si no existe, construye la imagen con `cloudbuild.yaml`, despliega el
servicio y verifica `/health` (solo en modo `--public`).

## Qué configura el despliegue

| Ajuste          | Valor              | Motivo |
| --------------- | ------------------ | ------ |
| `--memory 1Gi`  | 1 GiB              | El tier `tiny` pico ~1.0 GB de RAM; medido: 1 GiB responde igual que 2 GiB |
| `--cpu 1`       | 1 vCPU             | La inferencia no paraleliza entre núcleos: 1 vCPU mide lo mismo que 2 (13-16 s) y cuesta la mitad |
| `--concurrency 1` | 1 petición por instancia | PaddlePaddle no es thread-safe y cada request satura la CPU; más concurrencia solo encola |
| `--timeout 120` | 120 s              | Cubre cold start (carga del modelo) + inferencia |
| `--min-instances 0` | escala a cero   | Coste mínimo; el primer request tras inactividad paga cold start |
| `--max-instances 1` | 1 instancia       | Techo duro de gasto: nunca hay más de una instancia corriendo |
| `--cpu-boost`   | activo            | Acorta el arranque mientras se calienta el motor |
| `--service-account` | `kickabouts-ocr-run` | Identidad propia: la cuenta compute del proyecto tiene `roles/editor`, mucho más de lo necesario |

Variables de runtime del servicio: `OCR_MODEL_TIER`, `OCR_WARMUP_ON_STARTUP=true`,
`OCR_MAX_UPLOAD_MB=8` y, si están definidas en tu shell al desplegar,
`OCR_KNOWN_USERNAMES` y `OCR_TEAM_ALIASES`.

`OCR_API_KEY` **no** va como variable de entorno: el script la guarda en Secret
Manager (secreto `ocr-api-key`) y la monta con `--set-secrets`, además de dar
`roles/secretmanager.secretAccessor` a la cuenta de servicio del servicio.
Cualquiera con `run.services.get` puede leer las variables de entorno de un
servicio, así que un secreto en texto plano no sirve.

Los modelos PP-OCRv6 se descargan **durante el build** (ver `Dockerfile`), así
que el contenedor arranca con los pesos ya presentes. Si se cambia el tier hay
que volver a construir: el tier del build (`OCR_MODEL_TIER` del script) y el del
runtime deben coincidir.

## Llamar al servicio

El servicio es privado: hace falta un token de Google emitido para la URL del
servicio.

```bash
URL=$(gcloud run services describe kickabouts-ocr --region us-central1 --format='value(status.url)')
TOKEN=$(gcloud auth print-identity-token --audiences="$URL")
curl -H "Authorization: Bearer $TOKEN" "$URL/health"

curl -H "Authorization: Bearer $TOKEN" -H "X-API-Key: $OCR_API_KEY" \
  -F "file=@samples/captura.png" "$URL/api/v1/extract"
```

Sin token la respuesta es **403** (IAM). Con token pero sin API key, **401** (la
aplicación). Con ambos, la extracción.

En modo `--public` (`--allow-unauthenticated`) el servicio vuelve a ser
alcanzable por cualquiera y el script **exige** `OCR_API_KEY`; es sólo para
pruebas locales de la imagen, no para producción.

## Límites de gasto

La API es la única parte de la app que cuesta dinero por petición, así que
tiene tres capas de límites, de la más externa a la más interna:

| Capa | Límite | Dónde |
| ---- | ------ | ----- |
| Cloud Run | `--max-instances 1` | Techo duro: nunca más de una instancia |
| API | 10 req/min y 200 req/día por cliente | `app/rate_limit.py` (memoria del proceso) |
| Worker | 8 extracciones por usuario cada 10 min, 100/día para la app | `apps/web/src/lib/rateLimit.ts` (KV) |

El límite de la API cubre el escenario "la API key se filtró": aunque alguien
la use directo, el servicio lo frena. El del Worker cubre el uso legítimo.

Además hay un **presupuesto de GCP** de $5/mes con avisos al 50 %, 90 % y
100 % del gasto real y del gasto proyectado.

## Notas

- El tier `small` es el recomendado: es el único con extracción 100% exacta.
  Ver `docs/BENCHMARK.md`.
- `GET /health` informa `engine_loaded`; tras el arranque con
  `OCR_WARMUP_ON_STARTUP=true` debe ser `true`.
- Un cambio de imagen crea una revisión nueva; `gcloud run services
  update-traffic` gestiona el reparto y el rollback.
