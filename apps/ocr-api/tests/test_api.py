"""API-level tests: input validation, auth and the decompression-bomb guard.

These exercise the HTTP layer only; the OCR engine is never loaded.
"""

import io
import sys
from collections.abc import Iterator
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import get_settings  # noqa: E402
from app.main import app  # noqa: E402


def _png(width: int = 32, height: int = 32) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (width, height), (10, 10, 10)).save(buf, format="PNG")
    return buf.getvalue()


@pytest.fixture(autouse=True)
def _reset_settings(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    """Rebuild Settings from a clean environment for every test."""
    get_settings.cache_clear()
    for var in ("OCR_API_KEY", "OCR_MAX_IMAGE_PIXELS", "OCR_MAX_UPLOAD_MB", "OCR_KNOWN_USERNAMES"):
        monkeypatch.delenv(var, raising=False)
    yield
    get_settings.cache_clear()


@pytest.fixture
def client() -> TestClient:
    return TestClient(app)


def test_health_is_public(client: TestClient) -> None:
    resp = client.get("/health")
    assert resp.status_code == 200
    assert resp.json()["status"] == "ok"


def test_docs_can_be_disabled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCR_ENABLE_DOCS", "false")
    get_settings.cache_clear()
    import importlib

    from app import main as main_module

    main_module = importlib.reload(main_module)
    try:
        hidden = TestClient(main_module.app)
        assert hidden.get("/docs").status_code == 404
        assert hidden.get("/openapi.json").status_code == 404
    finally:
        monkeypatch.delenv("OCR_ENABLE_DOCS", raising=False)
        get_settings.cache_clear()
        importlib.reload(main_module)


def test_rejects_unsupported_extension(client: TestClient) -> None:
    resp = client.post("/api/v1/ocr", files={"file": ("note.txt", b"hola", "text/plain")})
    assert resp.status_code == 415


def test_rejects_empty_file(client: TestClient) -> None:
    resp = client.post("/api/v1/ocr", files={"file": ("empty.png", b"", "image/png")})
    assert resp.status_code == 400


def test_rejects_non_image_payload(client: TestClient) -> None:
    resp = client.post("/api/v1/ocr", files={"file": ("fake.png", b"not an image", "image/png")})
    assert resp.status_code == 400


def test_rejects_image_above_pixel_limit(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCR_MAX_IMAGE_PIXELS", "100")
    get_settings.cache_clear()
    resp = client.post("/api/v1/ocr", files={"file": ("shot.png", _png(64, 64), "image/png")})
    assert resp.status_code == 413
    assert "px limit" in resp.json()["detail"]


def test_rejects_upload_above_size_limit(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCR_MAX_UPLOAD_MB", "0")
    get_settings.cache_clear()
    resp = client.post("/api/v1/ocr", files={"file": ("shot.png", _png(), "image/png")})
    assert resp.status_code == 413
    assert "MB limit" in resp.json()["detail"]


def test_requires_api_key_when_configured(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("OCR_API_KEY", "s3cret")
    get_settings.cache_clear()
    payload = {"file": ("shot.png", _png(), "image/png")}

    assert client.post("/api/v1/ocr", files=payload).status_code == 401
    assert client.post("/api/v1/ocr", files=payload, headers={"X-API-Key": "wrong"}).status_code == 401
    # A valid key clears auth: the request now fails validation (415) instead of 401.
    ok = client.post("/api/v1/ocr", files={"file": ("note.txt", b"x", "text/plain")}, headers={"X-API-Key": "s3cret"})
    assert ok.status_code == 415
