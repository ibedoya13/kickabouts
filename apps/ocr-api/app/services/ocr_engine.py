"""Lazy, process-wide PaddleOCR (PP-OCRv6) engine wrapper.

Models are downloaded on first use to the PaddleX cache (~/.paddlex) and
reused afterwards. PaddlePaddle inference is not thread-safe, so predict()
calls are serialized with a lock; FastAPI runs the sync endpoints in its
threadpool.
"""

import logging
import threading
import time
from pathlib import Path

from app.config import get_settings
from app.schemas import OCRLine, OCRResponse

logger = logging.getLogger(__name__)

_lock = threading.Lock()
_engine = None


def get_engine():
    """Return the singleton PaddleOCR pipeline, creating it on first call."""
    global _engine
    if _engine is None:
        with _lock:
            if _engine is None:
                from paddleocr import PaddleOCR

                settings = get_settings()
                logger.info(
                    "Loading PP-OCRv6 (%s) on %s",
                    settings.model_tier,
                    settings.device,
                )
                _engine = PaddleOCR(
                    # Explicit model names pin PP-OCRv6 (ocr_version/lang are
                    # ignored by PaddleOCR when model names are given).
                    text_detection_model_name=settings.detection_model_name,
                    text_recognition_model_name=settings.recognition_model_name,
                    device=settings.device,
                    # Screenshots are upright captures: skip the optional
                    # orientation/unwarping modules to save latency.
                    use_doc_orientation_classify=False,
                    use_doc_unwarping=False,
                    use_textline_orientation=False,
                )
    return _engine


def is_loaded() -> bool:
    return _engine is not None


def _to_points(poly) -> list[list[float]]:
    """Normalize a detection polygon (numpy array or nested list) to points."""
    if hasattr(poly, "tolist"):
        poly = poly.tolist()
    return [[float(x), float(y)] for x, y in poly]


def run_ocr(image_path: str | Path, filename: str) -> OCRResponse:
    """Run detection + recognition on an image file and normalize the result."""
    settings = get_settings()
    engine = get_engine()

    start = time.perf_counter()
    with _lock:
        results = engine.predict(str(image_path))
    elapsed_ms = (time.perf_counter() - start) * 1000

    lines: list[OCRLine] = []
    for res in results:
        payload = res.json.get("res", {}) if hasattr(res, "json") else {}
        texts = payload.get("rec_texts", [])
        scores = payload.get("rec_scores", [])
        polys = payload.get("rec_polys")
        if polys is None:
            polys = payload.get("dt_polys", payload.get("rec_boxes", []))
        for i, text in enumerate(texts):
            lines.append(
                OCRLine(
                    text=text,
                    score=float(scores[i]) if i < len(scores) else 0.0,
                    bbox=_to_points(polys[i]) if i < len(polys) else [],
                )
            )

    return OCRResponse(
        filename=filename,
        model=f"{settings.detection_model_name} + {settings.recognition_model_name}",
        lines=lines,
        full_text="\n".join(line.text for line in lines),
        elapsed_ms=round(elapsed_ms, 1),
    )
