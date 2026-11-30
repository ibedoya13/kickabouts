"""FastAPI application entrypoint.

Run with: uv run uvicorn app.main:app --reload
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI

from app.api.routes import router
from app.config import get_settings

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    if get_settings().warmup_on_startup:
        from app.services.ocr_engine import get_engine

        get_engine()
    yield


app = FastAPI(
    title="Screenshot OCR API (PP-OCRv6)",
    description="PoC: extract text and structured data from screenshots with PaddleOCR PP-OCRv6.",
    version="0.1.0",
    lifespan=lifespan,
    # OCR_ENABLE_DOCS=false keeps /docs and /openapi.json off public deployments.
    docs_url="/docs" if get_settings().enable_docs else None,
    redoc_url=None,
    openapi_url="/openapi.json" if get_settings().enable_docs else None,
)
app.include_router(router)
