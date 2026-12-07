/**
 * Browser-side screenshot extraction (POC): runs PP-OCRv6 locally with
 * runonweb/ocr (WebGPU when available, WASM otherwise), parses the Team
 * Evaluation columns with the same rules as the Python OCR service
 * (lib/ocrExtraction.ts), and posts the extracted players as JSON to the
 * match route, which only persists them. No image leaves the browser and no
 * OCR API is involved. JavaScript is required: without it the form posts to
 * the JSON route, which rejects non-JSON submissions.
 *
 * The model tier is fixed to `tiny` (~6 MB): its known character-level
 * misreadings (0/O, l/1) are corrected by snapping the readings to the match
 * roster in the extraction step, which is the same mechanism that makes the
 * cheap tier exact on the server.
 *
 * Bundled with esbuild into public/ocr-client.js (npm run build:client);
 * the Worker never imports this file, so runonweb and its ONNX runtime stay
 * out of the server bundle.
 */

import { OCR } from 'runonweb/ocr';
import { type ExtractionLine, parsePlayers } from '../lib/ocrExtraction';

const FORM_ID = 'stats-extract-form';
const FILE_INPUT_ID = 'stats-file';
const STATUS_ID = 'stats-ocr-status';
const OVERLAY_ID = 'stats-ocr-overlay';
const OVERLAY_TEXT_ID = 'stats-ocr-overlay-text';

let ocr: OCR | null = null;
let busy = false;

/** The shared OCR instance (tiny tier), loaded on first use. */
async function engineFor(onProgress: (message: string) => void): Promise<OCR> {
  if (ocr) {
    return ocr;
  }
  const created = new OCR({
    size: 'tiny',
    onProgress: (info) => {
      if (info.status === 'progress' && typeof info.progress === 'number') {
        onProgress(
          `Descargando el modelo de OCR… ${Math.round(info.progress)}%`,
        );
      } else if (info.status === 'recognizing') {
        onProgress('Leyendo la captura…');
      }
    },
  });
  await created.load();
  ocr = created;
  return created;
}

/** Converts a runonweb line (axis box) to the extraction polygon form. */
function toExtractionLine(line: {
  text: string;
  score: number;
  box: { xmin: number; ymin: number; xmax: number; ymax: number };
}): ExtractionLine {
  const { xmin, ymin, xmax, ymax } = line.box;
  return {
    text: line.text,
    score: line.score,
    bbox: [
      [xmin, ymin],
      [xmax, ymin],
      [xmax, ymax],
      [xmin, ymax],
    ],
  };
}

function rosterFrom(dataset: DOMStringMap): string[] {
  try {
    const parsed: unknown = JSON.parse(dataset.roster ?? '[]');
    return Array.isArray(parsed)
      ? parsed.filter((name): name is string => typeof name === 'string')
      : [];
  } catch {
    return [];
  }
}

function wire(form: HTMLFormElement): void {
  const fileInput = document.getElementById(
    FILE_INPUT_ID,
  ) as HTMLInputElement | null;
  const status = document.getElementById(STATUS_ID);
  const overlay = document.getElementById(OVERLAY_ID);
  const overlayText = document.getElementById(OVERLAY_TEXT_ID);
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  const say = (message: string) => {
    if (status) {
      status.textContent = message;
    }
    if (overlayText) {
      overlayText.textContent = message;
    }
  };
  const setBusyUi = (active: boolean) => {
    if (overlay) {
      overlay.hidden = !active;
    }
    form.setAttribute('aria-busy', String(active));
    if (submit) {
      submit.disabled = active;
    }
  };

  form.addEventListener('submit', (event) => {
    // The browser flow replaces the multipart POST; without JS (or if this
    // script failed to load) the form still submits to the OCR API route.
    event.preventDefault();
    if (busy) {
      return;
    }
    const file = fileInput?.files?.[0];
    if (!file) {
      say('Sube una captura de pantalla para extraer las estadísticas.');
      return;
    }
    const extractUrl = form.dataset.extractUrl;
    if (!extractUrl) {
      say('Falta la dirección de guardado de la extracción.');
      return;
    }
    const roster = rosterFrom(form.dataset);

    busy = true;
    // The overlay covers the UI from the start of the process (model
    // download, OCR and parsing) until the result or the error is shown.
    setBusyUi(true);
    say('Cargando el modelo de OCR en el navegador…');

    void (async () => {
      try {
        const engine = await engineFor(say);
        say('Leyendo la captura…');
        const result = await engine.read(file);
        const players = parsePlayers(
          result.lines.map(toExtractionLine),
          roster,
        );
        if (players.length === 0) {
          say('La captura no contiene columnas de jugadores legibles.');
          return;
        }
        say('Guardando las estadísticas…');
        const response = await fetch(extractUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ players }),
        });
        if (!response.ok) {
          const detail = await response.text().catch(() => '');
          throw new Error(detail.trim() || `HTTP ${response.status}`);
        }
        const saved = (await response.json()) as {
          updated?: number;
          unmatched?: string[];
        };
        const updated = saved.updated ?? 0;
        let message = `Se actualizaron las estadísticas de ${updated} jugador${updated === 1 ? '' : 'es'}.`;
        if (saved.unmatched && saved.unmatched.length > 0) {
          message += ` Se ignoraron ${saved.unmatched.length} columna${saved.unmatched.length === 1 ? '' : 's'} (${saved.unmatched.join(', ')}).`;
        }
        say(message);
        // Reload so the table shows the saved values.
        window.setTimeout(() => window.location.reload(), 1500);
      } catch (error) {
        console.error('Browser OCR extraction failed:', error);
        say(
          error instanceof Error
            ? `La extracción en el navegador falló: ${error.message}`
            : 'La extracción en el navegador falló.',
        );
      } finally {
        busy = false;
        setBusyUi(false);
      }
    })();
  });
}

const form = document.getElementById(FORM_ID);
if (form instanceof HTMLFormElement) {
  wire(form);
  form.dataset.ocrWired = '1';
}
