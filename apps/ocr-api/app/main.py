"""FastAPI application entrypoint.

Run with: uv run uvicorn app.main:app --reload
"""

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse

from app.api.routes import router
from app.config import get_settings
from app.rate_limit import client_key, limiter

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


@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next):
    """Caps how much OCR work one client can ask for.

    The service is reachable from the internet with a shared secret, so the
    secret alone is not a budget. Every OCR call costs CPU time on Cloud Run,
    and this is the last gate before that cost happens: it applies to any
    caller, including one that found the key somewhere.

    Only the endpoints that run the model are counted; /health stays open so
    the platform can probe it.
    """
    if not request.url.path.startswith("/api/v1/"):
        return await call_next(request)

    allowed, retry_after = limiter.check(
        client_key(dict(request.headers), request.client.host if request.client else None)
    )
    if not allowed:
        logging.warning("Rate limit hit for %s", request.url.path)
        return JSONResponse(
            status_code=429,
            content={"detail": "Too many requests. Try again later."},
            headers={"Retry-After": str(retry_after)},
        )

    return await call_next(request)
