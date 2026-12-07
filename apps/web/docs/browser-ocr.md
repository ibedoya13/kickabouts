# POC: extracción OCR en el navegador (`runonweb/ocr`)

Prueba de concepto en la rama `poc/browser-ocr-runonweb`. La extracción de una
captura de Team Evaluation se hace completa en el navegador del usuario — OCR
con PP-OCRv6 vía [`runonweb/ocr`](https://runonweb.ai/models/ocr) (WebGPU o
WASM) más el port TypeScript de las reglas de `apps/ocr-api` — y el Worker solo
persiste el JSON resultante. No hay fallback del lado del servidor: la
extracción requiere JavaScript.

## Flujo

1. En el detalle del partido, el form de extracción carga
   `/ocr-client.js` (bundle esbuild desde `src/client/browserOcr.ts`).
2. Al enviar, el cliente muestra un overlay con spinner que cubre la interfaz
   durante todo el proceso y crea `new OCR({ size: 'tiny' })` —tier fijo, sin
   selector: sus errores de caracteres conocidos se corrigen al snapping contra
   el roster—, descarga los pesos una vez (~6 MB, quedan en Cache Storage) y
   lee la captura con `ocr.read(file)`.
3. `src/lib/ocrExtraction.ts` convierte las líneas a jugadores con las mismas
   reglas que `app/services/extraction.py` (columnas por cluster de etiquetas,
   roster como fuente de verdad para los usernames).
4. El cliente hace `POST /matches/:id/stats/extract-json` con `{ players }`.
   La ruta valida el payload (`parseExtractedPlayersJson`), matchea por
   username y persiste vía `applyExtractedPlayers`.

## Cómo correrlo

```bash
npm run dev -w kickabouts   # buildea el cliente y levanta wrangler dev
# En el detalle de un partido, formulario "Extraer desde una captura".
```

`npm run build:client` regenera `public/ocr-client.js` (gitignored; `dev` y
`deploy` lo buildean antes). Tipos del cliente:
`npx tsc -p apps/web/tsconfig.client.json`.

## Qué se verificó

- **Paridad del port**: `test/ocr-extraction.test.ts` corre
  `parsePlayers` contra los 14 dumps reales de `apps/ocr-api/output/ocr_raw`
  y compara con `expected_players.json` (salta si los dumps no están, igual que
  en Python).
- **End-to-end en navegador real**: con una captura real y el modelo Tiny, la
  extracción en el navegador reprodujo los 18 stats y los 3 totales del
  golden file. La única diferencia: la columna que muestra el nombre de equipo
  (`Amarrete`) no se resolvió a `ibedoya13`, porque el mapa de aliases vive en
  el entorno de la API (`OCR_TEAM_ALIASES`) y no se versiona; el port acepta
  ese mapa como parámetro pero la POC no lo pasa.
- **CSP**: corrido con la política real de `src/lib/csp.ts`, cero violaciones.
  Necesita: pesos desde `huggingface.co` (+ redirect a `*.hf.co`),
  glue/WASM de ONNX Runtime desde `cdn.jsdelivr.net` en `script-src` (el path
  está hardcodeado en runonweb; `script-src` permite ese host en toda la app —
  es el costo del POC) y `'wasm-unsafe-eval'` (compila el `.wasm`; no habilita
  `eval()` de texto).
- **Tests**: `npm run test:web` (253), `npm run lint`, `tsc` de ambos
  tsconfigs, y `wrangler deploy --dry-run` confirma que el bundle del Worker
  no arrastra runonweb (277 KiB; el cliente va como asset de ~527 KB).

## Limitaciones conocidas

- Sin E2E autenticado en navegador: el endpoint está cubierto por tests de
  flujo; el cliente y el CSP se verificaron con un harness estático.
- El modelo Tiny (~6 MB) se descarga en el primer uso y queda cacheado por
  origen; no hay selector de tamaño.
- Sin aliases de equipo configurados en el navegador (ver arriba): una columna
  que muestra solo el nombre de equipo queda reportada como no coincidente
  hasta resolver ese mapping (dato de despliegue, no del repo).
- Firefox/Safari corren por WASM (más lento); Chromium usa WebGPU si está.
- Sin JavaScript no hay extracción: el form envía al endpoint JSON, que
  rechaza los cuerpos que no son JSON.
