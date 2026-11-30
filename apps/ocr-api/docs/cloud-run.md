# Despliegue en Cloud Run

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
| Acceso            | público + `X-API-Key` (el secreto vive en Secret Manager) |
| Secreto           | `ocr-api-key` |

El Worker guarda la misma clave como secreto de Cloudflare:

```bash
cd apps/web
printf '%s' "$OCR_API_KEY" | npx wrangler secret put OCR_API_KEY
```

y apunta a la URL en `vars.OCR_API_URL` de `apps/web/wrangler.jsonc`.

Latencia medida en el servicio desplegado (tier `tiny`, 2 vCPU): **~10-12 s por
captura** con el modelo caliente. En local sobre arm64 la misma captura tarda
~1 s. El cliente del Worker corta a los 120 s (`OCR_REQUEST_TIMEOUT_MS` en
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
| `--memory 2Gi`  | 2 GiB              | El tier `tiny` pico ~1.0 GB de RAM; 2 GiB cubre el arranque |
| `--cpu 2`       | 2 vCPU             | Inferencia CPU-bound de ~1 núcleo efectivo: 2 vCPU bastan |
| `--concurrency 1` | 1 petición por instancia | PaddlePaddle no es thread-safe y cada request satura la CPU; más concurrencia solo encola |
| `--timeout 120` | 120 s              | Cubre cold start (carga del modelo) + inferencia |
| `--min-instances 0` | escala a cero   | Coste mínimo; el primer request tras inactividad paga cold start |
| `--cpu-boost`   | activo            | Acorta el arranque mientras se calienta el motor |

Variables de runtime del servicio: `OCR_MODEL_TIER`, `OCR_WARMUP_ON_STARTUP=true`,
`OCR_MAX_UPLOAD_MB=15` y, si están definidas en tu shell al desplegar,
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

Privado (por defecto):

```bash
URL=$(gcloud run services describe kickabouts-ocr --region us-central1 --format='value(status.url)')
curl -H "Authorization: Bearer $(gcloud auth print-identity-token)" "$URL/health"

curl -H "Authorization: Bearer $(gcloud auth print-identity-token)" \
  -F "file=@samples/captura.png" "$URL/api/v1/extract"
```

Público (`--public`): se puede llamar sin token de IAM, así que el script
**exige** `OCR_API_KEY` en ese modo. El servicio valida la cabecera `X-API-Key`
en `/api/v1/*`; sin clave, cualquiera podría consumir CPU y facturación.

## Notas

- El tier `small` es el recomendado: es el único con extracción 100% exacta.
  Ver `docs/BENCHMARK.md`.
- `GET /health` informa `engine_loaded`; tras el arranque con
  `OCR_WARMUP_ON_STARTUP=true` debe ser `true`.
- Un cambio de imagen crea una revisión nueva; `gcloud run services
  update-traffic` gestiona el reparto y el rollback.
