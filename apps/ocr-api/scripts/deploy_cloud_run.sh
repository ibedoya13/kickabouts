#!/usr/bin/env bash
# deploy_cloud_run.sh — build the OCR API image with Cloud Build and deploy it to Cloud Run.
#
# Usage:
#   ./scripts/deploy_cloud_run.sh            # private service (needs an ID token to call)
#   ./scripts/deploy_cloud_run.sh --public   # allow unauthenticated calls
#
# Environment (all optional):
#   GCP_PROJECT      GCP project id (default: gcloud's configured project)
#   GCP_REGION       Cloud Run / Artifact Registry region (default: us-central1)
#   OCR_SERVICE      Cloud Run service name (default: kickabouts-ocr)
#   OCR_REPO         Artifact Registry docker repository (default: cloud-run)
#   OCR_MODEL_TIER   PP-OCRv6 tier baked into the image (default: small)

set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

PROJECT_ID="${GCP_PROJECT:-$(gcloud config get-value project 2>/dev/null || true)}"
if [ -z "$PROJECT_ID" ] || [ "$PROJECT_ID" = "(unset)" ]; then
  echo "Error: no GCP project. Set GCP_PROJECT or run 'gcloud config set project <id>'." >&2
  exit 1
fi

REGION="${GCP_REGION:-us-central1}"
SERVICE="${OCR_SERVICE:-kickabouts-ocr}"
REPO="${OCR_REPO:-cloud-run}"
TIER="${OCR_MODEL_TIER:-tiny}"
PUBLIC=0

# Sizing. The model runs on CPU and does not parallelise the work across cores
# for a single capture: measured on the same image, 1 vCPU and 2 vCPU both
# answer in 13-16 s, so the second core only doubled the bill. One instance is
# the whole capacity this API needs (one match at a time, a few per evening),
# and it is also the hard ceiling on what an abused key can cost.
CPU="${OCR_CPU:-1}"
MEMORY="${OCR_MEMORY:-1Gi}"
MAX_INSTANCES="${OCR_MAX_INSTANCES:-1}"

# The runtime identity of the service. It only reads its own secret: the
# project's default compute account carries roles/editor, which is far more
# than a service that runs OCR needs.
RUNTIME_SA="${OCR_RUNTIME_SA:-kickabouts-ocr-run@${PROJECT_ID}.iam.gserviceaccount.com}"

# The identity allowed to invoke the service. The Worker proves itself with
# this account (roles/run.invoker); anybody else is refused by IAM.
CALLER_SA="${OCR_CALLER_SA:-kickabouts-ocr-caller@${PROJECT_ID}.iam.gserviceaccount.com}"

# The identity that runs the build. It gets only what a build needs: read the
# source, push the image, write the build log. The project's default compute
# account has no roles on purpose.
BUILD_SA="${OCR_BUILD_SA:-projects/${PROJECT_ID}/serviceAccounts/kickabouts-ocr-build@${PROJECT_ID}.iam.gserviceaccount.com}"

for arg in "$@"; do
  case "$arg" in
    --public) PUBLIC=1 ;;
    -h | --help)
      sed -n '2,13p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      echo "Error: unknown argument '$arg' (use --public or --help)." >&2
      exit 1
      ;;
  esac
done

case "$TIER" in
  tiny | small | medium) ;;
  *)
    echo "Error: OCR_MODEL_TIER must be tiny, small or medium (got '$TIER')." >&2
    exit 1
    ;;
esac

TAG="$(date +%Y%m%d-%H%M%S)"
IMAGE="${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPO}/${SERVICE}:${TAG}"

# A public service without a shared secret means anyone can burn CPU on it.
if [ "$PUBLIC" = "1" ] && [ -z "${OCR_API_KEY:-}" ]; then
  echo "Error: --public requiere OCR_API_KEY (se envía como OCR_API_KEY al servicio" >&2
  echo "       y se exige en la cabecera X-API-Key de /api/v1/*)." >&2
  exit 1
fi

ENV_VARS="OCR_MODEL_TIER=${TIER},OCR_WARMUP_ON_STARTUP=true,OCR_MAX_UPLOAD_MB=8"
# Public services do not advertise /docs and /openapi.json.
[ "$PUBLIC" = "1" ] && ENV_VARS="${ENV_VARS},OCR_ENABLE_DOCS=false"
[ -n "${OCR_KNOWN_USERNAMES:-}" ] && ENV_VARS="${ENV_VARS},OCR_KNOWN_USERNAMES=${OCR_KNOWN_USERNAMES}"
[ -n "${OCR_TEAM_ALIASES:-}" ] && ENV_VARS="${ENV_VARS},OCR_TEAM_ALIASES=${OCR_TEAM_ALIASES}"

echo "Proyecto: $PROJECT_ID | región: $REGION | servicio: $SERVICE | tier: $TIER"
echo "Recursos: $CPU vCPU / $MEMORY, concurrencia 1, máx. $MAX_INSTANCES instancia(s)"
echo "Imagen:   $IMAGE"

# The APIs must be on before the secret is created or the repository inspected.
gcloud services enable \
  run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com \
  --project "$PROJECT_ID" --quiet

# The shared secret goes to Secret Manager, not to plain env vars: anyone with
# run.services.get on the project can read the env of a service.
# (A plain string, not an array: bash 3.2 on macOS expands an empty array to
# an unbound variable under `set -u`.)
SECRET_FLAG=""
if [ -n "${OCR_API_KEY:-}" ]; then
  if ! gcloud secrets describe ocr-api-key --project="$PROJECT_ID" >/dev/null 2>&1; then
    printf '%s' "$OCR_API_KEY" | gcloud secrets create ocr-api-key \
      --replication-policy=automatic --data-file=- --project="$PROJECT_ID" \
      --quiet >/dev/null
  else
    printf '%s' "$OCR_API_KEY" | gcloud secrets versions add ocr-api-key \
      --data-file=- --project="$PROJECT_ID" --quiet >/dev/null
  fi

  # The runtime service account of the service must be able to read the secret.
  gcloud secrets add-iam-policy-binding ocr-api-key \
    --member="serviceAccount:${RUNTIME_SA}" \
    --role="roles/secretmanager.secretAccessor" \
    --project="$PROJECT_ID" --quiet >/dev/null 2>&1 || true

  SECRET_FLAG="--set-secrets OCR_API_KEY=ocr-api-key:latest"
fi

if ! gcloud artifacts repositories describe "$REPO" \
  --location "$REGION" --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "Creando repositorio Artifact Registry '$REPO' en $REGION..."
  gcloud artifacts repositories create "$REPO" \
    --repository-format=docker --location "$REGION" --project "$PROJECT_ID" \
    --description "Imágenes de Cloud Run" --quiet
fi

echo "Construyendo la imagen (Cloud Build)..."
gcloud builds submit "$HERE" \
  --config "$HERE/cloudbuild.yaml" \
  --substitutions "_IMAGE=${IMAGE},_OCR_MODEL_TIER=${TIER}" \
  --service-account "$BUILD_SA" \
  --project "$PROJECT_ID" --quiet

AUTH_FLAG="--no-allow-unauthenticated"
[ "$PUBLIC" = "1" ] && AUTH_FLAG="--allow-unauthenticated"

echo "Desplegando en Cloud Run..."
gcloud run deploy "$SERVICE" \
  --image "$IMAGE" \
  --region "$REGION" \
  --project "$PROJECT_ID" \
  --port 8080 \
  --memory "$MEMORY" \
  --cpu "$CPU" \
  --concurrency 1 \
  --timeout 120 \
  --min-instances 0 \
  --max-instances "$MAX_INSTANCES" \
  --cpu-boost \
  --service-account "$RUNTIME_SA" \
  --set-env-vars "$ENV_VARS" \
  $SECRET_FLAG \
  "$AUTH_FLAG" \
  --quiet

if [ "$PUBLIC" != "1" ]; then
  # Only the caller account may invoke the service. The public binding left
  # over from an earlier deployment is removed, so the service stops being
  # reachable by anyone who learns the shared secret.
  gcloud run services add-iam-policy-binding "$SERVICE" \
    --region "$REGION" \
    --project "$PROJECT_ID" \
    --member "serviceAccount:${CALLER_SA}" \
    --role "roles/run.invoker" \
    --quiet >/dev/null
  gcloud run services remove-iam-policy-binding "$SERVICE" \
    --region "$REGION" \
    --project "$PROJECT_ID" \
    --member "allUsers" \
    --role "roles/run.invoker" \
    --quiet >/dev/null 2>&1 || true
fi

URL="$(gcloud run services describe "$SERVICE" \
  --region "$REGION" --project "$PROJECT_ID" \
  --format='value(status.url)')"

echo
echo "Servicio desplegado: $URL"

if [ "$PUBLIC" = "1" ]; then
  echo "Health check:"
  curl -fsS "$URL/health" && echo
else
  echo "Servicio privado: se requiere un ID token para llamarlo, p. ej."
  echo "  curl -H \"Authorization: Bearer \$(gcloud auth print-identity-token)\" $URL/health"
fi
