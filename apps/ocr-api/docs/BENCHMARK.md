# Benchmark PP-OCRv6 — tiny vs small vs medium

- Fecha: 2026-11-19 22:19
- Máquina: arm64, Darwin 27.2.0, 10 CPUs lógicas
- Capturas: 6 screenshots 1920×1080 de eFootball Team Evaluation (2–3 columnas)
- Método: un subprocess por tier; 2 pasadas (cold/warm); latencia = pasada warm; calidad = comparación campo a campo (10 campos/jugador) contra `tests/expected_players.json`

## Resumen (pasada warm)

| Tier | Modelos (MB) | Carga (s) | RAM pico (MB) | Latencia media (s) | min–max (s) | CPU medio (s) | Capturas exactas | Precisión campos |
| ---- | ------------ | --------- | ------------- | ------------------ | ----------- | ------------- | ---------------- | ---------------- |
| tiny | 6.3 | 10.2 | 1011.6 | 1.05 | 0.904–1.136 | 1.07 | 4/6 | 158/160 (98.8%) |
| small | 30.1 | 1.22 | 1519.5 | 3.15 | 2.6–3.464 | 3.21 | 6/6 | 160/160 (100.0%) |
| medium | 132.7 | 1.2 | 4302.1 | 9.49 | 8.264–10.217 | 9.72 | 2/6 | 156/160 (97.5%) |

## Latencia por captura (warm, segundos)

| Captura | tiny | small | medium |
| --- | --- | --- | --- |
| eFootball™-2026_07_17-03-20-15.png | 0.904 | 2.6 | 8.264 |
| eFootball™-2026_07_31-04-21-18.png | 0.91 | 2.634 | 8.268 |
| eFootball™-2026_07_31-04-43-19.png | 1.136 | 3.464 | 10.217 |
| eFootball™-2026_08_19-04-21-11.png | 1.121 | 3.375 | 10.07 |
| eFootball™-2026_10_13-18-08-53.png | 1.124 | 3.429 | 10.091 |
| eFootball™-2026_11_17-18-11-55.png | 1.114 | 3.382 | 10.044 |

## Calidad de extracción (warm)

### tiny

- `eFootball™-2026_08_19-04-21-11.png` (29/30 campos):
  - jugador 1, `username`: esperado 'GreenJ0kerXD', obtenido 'GreenJOkerXD'
- `eFootball™-2026_10_13-18-08-53.png` (29/30 campos):
  - jugador 1, `username`: esperado 'GreenJ0kerXD', obtenido 'GreenJOkerXD'

### small

- Sin discrepancias: todas las capturas exactas.

### medium

- `eFootball™-2026_07_31-04-43-19.png` (29/30 campos):
  - jugador 2, `username`: esperado 'GreenJ0kerXD', obtenido 'GreenJOkerXD'
- `eFootball™-2026_08_19-04-21-11.png` (29/30 campos):
  - jugador 1, `username`: esperado 'GreenJ0kerXD', obtenido 'GreenJOkerXD'
- `eFootball™-2026_10_13-18-08-53.png` (29/30 campos):
  - jugador 1, `username`: esperado 'GreenJ0kerXD', obtenido 'GreenJOkerXD'
- `eFootball™-2026_11_17-18-11-55.png` (29/30 campos):
  - jugador 2, `username`: esperado 'GreenJ0kerXD', obtenido 'GreenJOkerXD'

## Notas

- RAM pico = `ru_maxrss` del proceso completo (incluye intérprete + PaddlePaddle + modelos).
- CPU medio = segundos de CPU (todas las threads) por imagen; ≈ latencia wall indica ~1 núcleo efectivo.
- La pasada cold incluye inicialización perezosa del predictor; se reporta en el JSON crudo.
- La carga del primer tier ejecutado incluye la descarga de modelos; los demás usan caché.
- Resultados crudos: `output/benchmark/{tier}.json`.

## Conclusiones

- Extracción 100% exacta: **small**.
- Todas las discrepancias son de username (confusión dígito `0` ↔ letra `O`); los campos numéricos (total + 6 stats) son correctos en los tres tiers.
- Recomendación: **small** — el tier más rápido y liviano con extracción perfecta (3.15 s/captura, 1519.5 MB pico).
