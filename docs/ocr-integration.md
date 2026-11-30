# Integración OCR ↔ app de partidos

Diseño e implementación del uso de la API OCR para registrar las
**estadísticas por jugador** de los partidos (modos coop contra rivales en
línea), sin tocar el resultado del partido.

Estado: implementado y verificado en local (flujo e2e con captura real).

## Qué devuelve la API

`POST /api/v1/extract` → `players[]`, una entrada por columna de la captura:

```json
{
  "username": "Amarrete",
  "platform": "Multiplataforma",
  "team_name": "Amarrete",
  "total_points": 1299,
  "stats": {
    "offensive_positioning": 162,
    "shooting": 140,
    "dueling": 520,
    "defensive_positioning": 305,
    "passing": 13,
    "dribbling": 159
  }
}
```

Observaciones verificadas sobre 14 capturas reales (ver
`apps/ocr-api/samples/README.md`):

- El **orden de las columnas es el de la pantalla**, no del equipo A/B de la
  app. En varias capturas la columna propia (`Amarrete`) va en medio.
  Emparejar por posición sería incorrecto: hay que emparejar por **username**.
- `total_points` = suma de las 6 estadísticas (verificado en las 14).
- Las estadísticas pueden ser **negativas** (`passing` con -481 en una
  captura), por eso las columnas nuevas no llevan `CHECK`.
- Los rivales en línea **no tienen fila en `users`**: sus columnas no se
  pueden asociar a un participante registrado.
- El mapeo de gamertags es lo que hace que `GreenJOkerXD` (lectura del OCR)
  acabe como el username registrado.

## El roster: la app es la fuente de verdad

Los usernames registrados en la app **no coinciden** con los nombres canónicos
que el OCR produciría por su cuenta. En producción, por ejemplo:

| OCR (sin roster) | App (registrado) |
| ---------------- | ---------------- |
| `ibedoya13`      | `Amarrete`       |
| `GreenJ0kerXD`   | `GreenJOkerXD`   |

Por eso `/api/v1/extract` acepta un campo `roster` (JSON list) y el Worker
manda **los participantes del partido**. La API ajusta las lecturas a esa
grafía exacta (folding `o/O/0`, `l/I/1`, y Levenshtein-1) y devuelve usernames
que el Worker puede emparejar sin adivinar.

Sin roster, la API usa `OCR_KNOWN_USERNAMES` y `OCR_TEAM_ALIASES` del entorno
(comportamiento original, útil para pruebas fuera de la app).

## Esquema

`apps/web/migrations/0006_participant_stats.sql` añade seis columnas nullable
a `match_participants`:

```
offensive_positioning, shooting, dueling,
defensive_positioning, passing, dribbling
```

Los puntos totales reutilizan `match_participants.score`, que conserva su
`CHECK (score >= 0)`: las valoraciones de eFootball son siempre positivas.

## Rutas

| Ruta                              | Qué hace                                                            |
| --------------------------------- | ------------------------------------------------------------------- |
| `POST /matches/:id/stats`         | Actualización manual (un campo por estadística y jugador)           |
| `POST /matches/:id/stats/extract` | Sube una captura; la Worker llama a la API OCR y guarda lo extraído |

Permisos: sólo el admin o el creador del partido. Ambas rutas pasan por
`verifyOrigin` (protección CSRF).

La actualización **nunca** toca `score_team_a/b`, `penalties_*` ni
`played_at`: sólo las columnas de estadísticas y los puntos totales del
participante.

### Semántica de fusión

`updateParticipantStats()` fusiona: un stat que llega `null` conserva el valor
guardado. Así una actualización parcial no borra lo anterior, y los puntos
totales sólo se reemplazan si llegan explícitos. Un usuario que no es
participante del partido se rechaza (nunca se inserta una fila nueva).

## Flujo verificado en local

```bash
# 1. La API OCR
cd apps/ocr-api && npm run ocr:dev        # :8000

# 2. El Worker (con OCR_API_URL en .dev.vars)
cd apps/web && npm run dev                 # :8787

# 3. Subir la captura desde /matches/<id>
curl -b "session_id=..." \
  -F "file=@apps/ocr-api/samples/WhatsApp Image 2026-11-27 at 12.56.22 PM.jpeg" \
  http://127.0.0.1:8787/matches/<id>/stats/extract
```

Resultado comprobado: `Se actualizaron las estadísticas de 2 jugadores. Se
ignoraron 1 columna que no corresponde a jugadores del partido.` — la columna
del rival en línea se ignoró y las de `Amarrete` y `crak_kio` se guardaron con
los seis valores, cuya suma coincide con los puntos totales.

## Próxima iteración: rivales registrados (2v2, 2v3, 3v3)

Para los partidos entre jugadores registrados hacen falta **dos capturas**
(una por equipo): la del equipo A muestra las columnas del equipo B y
viceversa. La API devuelve una columna por jugador, así que basta con dos
llamadas y emparejar cada resultado contra el equipo visible en esa captura.

Pendiente de decidir: cómo se marca en la UI qué captura es de qué equipo, y
si las estadísticas de un equipo se guardan al subir la captura del otro o sólo
al recibir ambas.

## Pendientes de seguridad ya revisados

- La API en Cloud Run debería ir **privada (IAM)**; el Worker la llama con un
  ID token de servicio, no con `OCR_API_KEY` en el código.
- `OCR_API_KEY` sirve para el modo público, no para la integración
  servidor-a-servidor.
- `OCR_KNOWN_USERNAMES` / `OCR_TEAM_ALIASES` deben salir de variables del
  servicio; no estar hardcodeados.
- Los usuarios con datos personales (correos, gamertags) están en D1, no en
  el repositorio.
