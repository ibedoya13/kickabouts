# Screenshot OCR API — PoC con PaddleOCR PP-OCRv6

> **Retirado (2026-12):** este servicio ya no se despliega ni es usado por la
> app web. La extracción de estadísticas ahora ocurre en el navegador
> (`runonweb/ocr`, ver `apps/web/docs/browser-ocr.md`); las reglas de
> extracción viven en `apps/web/src/lib/ocrExtraction.ts`. El código se
> conserva como referencia y sus tests siguen corriendo en local
> (`npm run test:ocr` desde la raíz). En GCP ya no queda ningún recurso de
> este servicio (Cloud Run, Artifact Registry, secreto y cuentas eliminados).

API en Python (FastAPI) para extraer los resultados por jugador de las
capturas de la pantalla **Team Evaluation** de eFootball (co-op en línea),
usando [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) con los modelos
[PP-OCRv6](https://huggingface.co/collections/PaddlePaddle/pp-ocrv6)
(tiers `medium` / `small` / `tiny`, 50 idiomas en un solo modelo).

Por cada columna de jugador (2 o 3 por captura) extrae:

- **username** del juego (debajo de la etiqueta de plataforma, p. ej.
  "Cross Network"; en cuentas con solo icono, como Xbox, es la línea superior),
- **platform** y **team_name** cuando aparecen,
- **total_points** (el número grande bajo "Total Points"),
- las **6 estadísticas**: Offensive Positioning, Shooting, Dueling,
  Defensive Positioning, Passing y Dribbling (admite negativos).

La sección "Details" (desglose incompleto/cortado) y los botones de
navegación se ignoran. Las columnas se detectan agrupando las etiquetas de
estadísticas por posición X, sin coordenadas hardcodeadas.

## Requisitos

- [uv](https://docs.astral.sh/uv/) (gestiona Python 3.12 y el entorno virtual;
  PaddlePaddle no publica wheels para Python 3.14).
- macOS arm64 o Linux x86_64 con CPU (configurable a GPU vía `OCR_DEVICE`).

## Setup

```bash
cd apps/ocr-api        # desde la raíz del monorepo
uv sync                # crea .venv con Python 3.12 e instala dependencias
cp .env.example .env   # opcional: ajustar tier/dispositivo/límites
```

Los modelos PP-OCRv6 se descargan automáticamente en el primer request
(cache de PaddleX en `~/.paddlex`). Tier por defecto: `tiny` (~6 MB).

## Ejecutar

```bash
uv run uvicorn app.main:app --reload --port 8000
```

Docs interactivos: <http://127.0.0.1:8000/docs>

## Despliegue (Cloud Run)

La API se despliega como servicio independiente de la app web, en Cloud Run:

```bash
./scripts/deploy_cloud_run.sh            # servicio privado (requiere ID token)
./scripts/deploy_cloud_run.sh --public   # permite llamadas sin autenticar
```

Construye la imagen con Cloud Build (`Dockerfile` + `cloudbuild.yaml`) y la
despliega. Detalle de región, memoria, concurrencia e IAM: `docs/cloud-run.md`.

## Endpoints

| Método | Ruta              | Descripción                                                          |
| ------ | ----------------- | -------------------------------------------------------------------- |
| GET    | `/health`         | Estado del servicio y si el motor OCR está cargado                   |
| POST   | `/api/v1/ocr`     | OCR crudo (multipart `file`): líneas, confianza, polígonos           |
| POST   | `/api/v1/extract` | OCR + lista de jugadores con username, puntos totales y 6 estadísticas |

`/api/v1/extract` acepta un campo de formulario opcional `roster` con un
JSON de usernames (ej. `["Amarrete","crak_kio"]`). Con roster, las lecturas
del OCR se ajustan a esa grafía exacta: el modelo confunde `0`/`O` e `l`/`I`,
y el roster es la fuente de verdad. Sin roster se usan `OCR_KNOWN_USERNAMES` y
`OCR_TEAM_ALIASES` del entorno.

Ejemplo:

```bash
curl -F "file=@samples/eFootball™-2026_07_17-03-20-15.png" \
  -F 'roster=["Amarrete","crak_kio"]' \
  http://127.0.0.1:8000/api/v1/extract
```

Respuesta de `/api/v1/extract` (recortada):

```json
{
  "ocr": {"filename": "...", "model": "PP-OCRv6_small_det + PP-OCRv6_small_rec", "lines": [], "full_text": "...", "elapsed_ms": 2793.1},
  "players": [
    {
      "username": "ibedoya13",
      "platform": null,
      "team_name": "Amarrete",
      "total_points": 1313,
      "stats": {"offensive_positioning": 117, "shooting": 117, "dueling": 675, "defensive_positioning": 233, "passing": 56, "dribbling": 115}
    },
    {
      "username": "crak_kio",
      "platform": "Cross Network",
      "team_name": null,
      "total_points": 904,
      "stats": {"offensive_positioning": 119, "shooting": 12, "dueling": 440, "defensive_positioning": 230, "passing": -8, "dribbling": 111}
    }
  ]
}
```

## Tests y scripts

```bash
uv run pytest tests/ -q                  # regresión de extracción sobre volcados OCR guardados
uv run python scripts/ocr_dump.py        # regenera output/ocr_raw/*.json (tier small)
uv run python scripts/merge_expected.py  # cruza el golden con el extractor (falla si difieren)
uv run python scripts/smoke_test.py      # end-to-end con imagen sintética (API corriendo)
```

`tests/expected_players.json` contiene los valores esperados de las 14
capturas de `samples/`, leídos **a mano de las capturas** (no del OCR);
`merge_expected.py` los verifica contra lo que produce el extractor.

Cobertura actual: 14 capturas, 35 columnas de jugador, en interfaz inglesa y
española, con 2 y 3 columnas por pantalla. Los nombres de archivo de las
capturas están en `samples/README.md`.

## Configuración (variables `OCR_*` o `.env`)

| Variable                 | Default | Descripción                                                  |
| ------------------------ | ------- | ------------------------------------------------------------ |
| `OCR_MODEL_TIER`         | `tiny`  | `medium` / `small` / `tiny`                                  |
| `OCR_DEVICE`             | `cpu`   | `cpu`, `gpu`, `gpu:0`, ...                                   |
| `OCR_KNOWN_USERNAMES`    | `[]`    | JSON list; los usernames OCR se ajustan a esta lista          |
| `OCR_TEAM_ALIASES`       | `{}`    | JSON map `nombre_equipo -> username`                          |
| `OCR_MAX_UPLOAD_MB`      | `15`    | Límite de tamaño de subida                                   |
| `OCR_MAX_IMAGE_PIXELS`   | `40000000` | Límite de píxeles decodificados (anti decompression bomb) |
| `OCR_API_KEY`            | vacío   | Si se define, `/api/v1/*` exige la cabecera `X-API-Key`       |
| `OCR_ENABLE_DOCS`        | `true`  | Sirve `/docs` y `/openapi.json`; `false` en despliegues públicos |
| `OCR_WARMUP_ON_STARTUP`  | `false` | Cargar modelos al arrancar                                   |

`OCR_KNOWN_USERNAMES` y `OCR_TEAM_ALIASES` son datos del despliegue: van en
tu `.env` local (ignorado por git) o en variables del servicio, nunca en el
repositorio.

## Autenticación

Con `OCR_API_KEY` definida, los endpoints de OCR exigen esa clave en la
cabecera `X-API-Key` (comparación en tiempo constante); `/health` queda
abierto para las sondas de Cloud Run. Si la clave está vacía no se valida
nada: aceptable solo mientras el servicio de Cloud Run sea privado (IAM) o
escuche únicamente en localhost.

## Estructura

```
app/
  main.py               # FastAPI app + lifespan
  config.py             # Settings (pydantic-settings, prefijo OCR_)
  schemas.py            # Modelos de respuesta (OCR, PlayerResult, ...)
  api/routes.py         # /health, /api/v1/ocr, /api/v1/extract
  services/
    ocr_engine.py       # Wrapper PaddleOCR PP-OCRv6 (singleton, thread-safe)
    extraction.py       # Reglas de extracción por columna (eFootball)
Dockerfile              # Imagen para Cloud Run (modelos horneados en el build)
cloudbuild.yaml         # Build de la imagen en Cloud Build
scripts/
  deploy_cloud_run.sh   # Build + deploy a Cloud Run
  smoke_test.py         # Prueba end-to-end con imagen sintética
  ocr_dump.py           # Volcado OCR crudo de samples/ para depurar reglas
  merge_expected.py     # Cruza el golden de tests/ con lo que produce el extractor
  benchmark_tiers.py    # Benchmark tiny/small/medium + reporte
  validate_tier.py      # Valida un tier contra el golden, con y sin roster
tests/                  # Regresión de extracción + valores esperados
  test_api.py           # Validación de entradas, auth y límites del endpoint
docs/BENCHMARK.md       # Resultados del benchmark de tiers
docs/cloud-run.md       # Despliegue en Cloud Run
samples/                # Capturas reales de Team Evaluation (no versionadas)
```

## Nota sobre este paquete

Este paquete contiene únicamente el código, la configuración y la
documentación de la API. **No** se incluyen las capturas de `samples/` ni
los volcados OCR de `output/`: son datos de prueba pesados y se regeneran
con `scripts/ocr_dump.py`. Los tests de regresión se saltan (`pytest.skip`)
si no encuentra los volcados en `output/ocr_raw/`.

## Benchmark de tiers (tiny / small / medium)

```bash
uv run python scripts/benchmark_tiers.py   # corre los 3 tiers y genera el reporte
```

Resultados en esta máquina (arm64, 10 CPUs lógicas, 6 capturas 1080p, pasada
warm, calidad contra `tests/expected_players.json`):

| Tier   | Modelos (MB) | RAM pico (MB) | Latencia media (s) | Capturas exactas | Precisión campos |
| ------ | ------------ | ------------- | ------------------ | ---------------- | ---------------- |
| tiny   | 6.3          | 1012          | 1.05               | 4/6              | 98.8%            |
| small  | 30.1         | 1520          | 3.15               | **6/6**          | **100%**         |
| medium | 132.7        | 4302          | 9.49               | 2/6              | 97.5%            |

Hallazgos:

- `small` es el punto óptimo: único con extracción perfecta, 3× más rápido
  que `medium` y con ~1/3 de su RAM.
- Todos los errores de `tiny` y `medium` son la misma confusión `0`→`O` en
  el username `GreenJ0kerXD`; los campos numéricos (total + 6 stats) son
  correctos en los tres tiers.
- Reporte completo: `docs/BENCHMARK.md` (datos crudos por tier se regeneran en
  `output/benchmark/{tier}.json` al correr el script).
