"""HTTP endpoints."""

import io
import json
import tempfile
from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, UploadFile
from PIL import Image

from app.config import get_settings
from app.schemas import ExtractResponse, HealthResponse, OCRResponse
from app.services import ocr_engine
from app.services.extraction import parse_players

router = APIRouter()

ALLOWED_SUFFIXES = {".png", ".jpg", ".jpeg", ".bmp", ".webp", ".tif", ".tiff"}

# The app registers at most six players per match (3v3). A cap here keeps the
# fuzzy matching bounded no matter who calls the API.
MAX_ROSTER_SIZE = 32
MAX_USERNAME_LENGTH = 64


def require_api_key(x_api_key: str = Header(default="")) -> None:
    """Enforce the shared secret when OCR_API_KEY is configured."""
    expected = get_settings().api_key
    if not expected:
        return
    if not x_api_key or not _constant_time_equals(x_api_key, expected):
        raise HTTPException(401, "Missing or invalid X-API-Key")


def _constant_time_equals(given: str, expected: str) -> bool:
    import hmac

    return hmac.compare_digest(given.encode(), expected.encode())


@router.get("/health", response_model=HealthResponse, tags=["health"])
def health() -> HealthResponse:
    settings = get_settings()
    return HealthResponse(
        status="ok",
        engine_loaded=ocr_engine.is_loaded(),
        model_tier=settings.model_tier,
        device=settings.device,
    )


async def _read_image(file: UploadFile) -> tuple[Path, str]:
    """Validate an uploaded image and spill it to a temp file for the engine."""
    settings = get_settings()
    filename = file.filename or "upload"
    suffix = Path(filename).suffix.lower()
    if suffix not in ALLOWED_SUFFIXES:
        raise HTTPException(415, f"Unsupported image type '{suffix}'. Allowed: {sorted(ALLOWED_SUFFIXES)}")

    max_bytes = settings.max_upload_mb * 1024 * 1024
    # Starlette has already spooled the body to disk; rejecting on the known
    # size keeps the whole payload out of memory.
    if file.size is not None and file.size > max_bytes:
        raise HTTPException(413, f"File exceeds {settings.max_upload_mb} MB limit")

    data = await file.read()
    if not data:
        raise HTTPException(400, "Empty file")
    if len(data) > max_bytes:
        raise HTTPException(413, f"File exceeds {settings.max_upload_mb} MB limit")

    # Reject non-image payloads early with a clear error. Image.open() only
    # reads the header, so the pixel check runs before any decoding happens.
    try:
        with Image.open(io.BytesIO(data)) as img:
            pixels = img.size[0] * img.size[1]
            if pixels > settings.max_image_pixels:
                raise HTTPException(
                    413,
                    f"Image is {img.size[0]}x{img.size[1]} ({pixels} px), above the "
                    f"{settings.max_image_pixels} px limit",
                )
            img.verify()
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(400, "File is not a valid image") from exc

    tmp = tempfile.NamedTemporaryFile(suffix=suffix, delete=False)
    tmp.write(data)
    tmp.close()
    return Path(tmp.name), filename


def _read_roster(raw: str | None) -> list[str] | None:
    """Parses the optional 'roster' field: a JSON list of usernames.

    The roster is the caller's list of registered players. When present, the
    OCR readings are snapped to those exact spellings, so the caller can
    match the result against its own users without guessing.
    """
    if raw is None or raw.strip() == "":
        return None
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError as exc:
        raise HTTPException(400, "The roster must be a JSON list of usernames.") from exc
    if not isinstance(parsed, list) or not all(isinstance(item, str) for item in parsed):
        raise HTTPException(400, "The roster must be a JSON list of usernames.")
    # A match has at most six participants; a longer list is not a roster but
    # an attempt to make the fuzzy matching walk a huge candidate set on every
    # column.
    if len(parsed) > MAX_ROSTER_SIZE:
        raise HTTPException(400, f"The roster accepts at most {MAX_ROSTER_SIZE} usernames.")
    if any(len(item) > MAX_USERNAME_LENGTH for item in parsed):
        raise HTTPException(400, f"Each username must be at most {MAX_USERNAME_LENGTH} characters.")
    return parsed


@router.post("/api/v1/ocr", response_model=OCRResponse, tags=["ocr"], dependencies=[Depends(require_api_key)])
async def ocr(file: UploadFile) -> OCRResponse:
    """Run PP-OCRv6 on an uploaded screenshot: text lines, scores and boxes."""
    path, filename = await _read_image(file)
    try:
        return ocr_engine.run_ocr(path, filename)
    finally:
        path.unlink(missing_ok=True)


@router.post("/api/v1/extract", response_model=ExtractResponse, tags=["ocr"], dependencies=[Depends(require_api_key)])
async def extract(
    file: UploadFile,
    roster: str | None = Form(default=None),
) -> ExtractResponse:
    """OCR + per-player results (username, platform, total points, six stats).

    The optional 'roster' form field carries a JSON list of usernames: the
    OCR readings are snapped to those spellings.
    """
    # The roster is validated before the engine runs: a malformed or oversized
    # list is the caller's mistake and must not cost a full OCR pass.
    usernames = _read_roster(roster)
    path, filename = await _read_image(file)
    try:
        result = ocr_engine.run_ocr(path, filename)
    finally:
        path.unlink(missing_ok=True)
    return ExtractResponse(ocr=result, players=parse_players(result, usernames))
