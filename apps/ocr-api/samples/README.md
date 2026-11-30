# Capturas de prueba

Capturas reales de la pantalla **Team Evaluation** de eFootball. **No se
versionan** (ver `.gitignore`): son pesadas (~16 MB) y contienen gamertags.
El `.dockerignore` y `.gcloudignore` también las excluyen, así que nunca
viajan en la imagen.

## Regenerar los volcados OCR

Los tests de regresión (`tests/expected_players.json`) se comparan contra los
volcados crudos en `output/ocr_raw/`:

```bash
uv run python scripts/ocr_dump.py        # tier small (el de referencia)
```

El golden file contiene los valores leídos **de las capturas a mano**, no del
OCR; `scripts/merge_expected.py` los cruza con lo que produce el extractor y
falla si discrepan.

## Nombres esperados por `tests/expected_players.json`

Originales (interfaz inglesa, `eFootball™`):

- `eFootball™-2026_07_17-03-20-15.png`
- `eFootball™-2026_07_31-04-21-18.png`
- `eFootball™-2026_07_31-04-43-19.png`
- `eFootball™-2026_08_19-04-21-11.png`
- `eFootball™-2026_10_13-18-08-53.png`
- `eFootball™-2026_11_17-18-11-55.png`
- `eFootball™-2026_11_30-05-30-29.png`
- `eFootball™-2026_11_30-05-52-26.png`

Nuevas (interfaz española, WhatsApp):

- `WhatsApp Image 2026-11-26 at 1.13.03 PM.jpeg` — 3 columnas
- `WhatsApp Image 2026-11-27 at 12.56.22 PM.jpeg` — 3 columnas
- `WhatsApp Image 2026-11-27 at 5.48.51 PM.jpeg` — 3 columnas
- `WhatsApp Image 2026-11-29 at 11.24.00 PM.jpeg` — 2 columnas
- `WhatsApp Image 2026-11-29 at 11.48.12 PM.jpeg` — 2 columnas
- `WhatsApp Image 2026-11-30 at 12.30.34 AM.jpeg` — 2 columnas

Cobertura actual: **14 capturas, 35 columnas de jugador**, en inglés y
español, con 2 y 3 columnas, y con la columna propia mostrada como nombre de
equipo (`Amarrete`) en lugar de gamertag.
