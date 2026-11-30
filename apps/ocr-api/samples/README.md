# Capturas de prueba

Las capturas reales de la pantalla **Team Evaluation** de eFootball no se
incluyen en este paquete por peso (~6 MB).

Para regenerar los volcados OCR que usan los tests de regresión
(`output/ocr_raw/*.json`), coloca aquí las capturas y ejecuta:

```bash
uv run python scripts/ocr_dump.py
```

Nombres esperados por `tests/expected_players.json`:

- `eFootball™-2026_07_17-03-20-15.png`
- `eFootball™-2026_07_31-04-21-18.png`
- `eFootball™-2026_07_31-04-43-19.png`
- `eFootball™-2026_08_19-04-21-11.png`
- `eFootball™-2026_10_13-18-08-53.png`
- `eFootball™-2026_11_17-18-11-55.png`
