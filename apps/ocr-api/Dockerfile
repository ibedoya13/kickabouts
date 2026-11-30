# Cloud Run image for the Kickabouts screenshot OCR API (FastAPI + PaddleOCR PP-OCRv6).
#
# Build context is this directory:
#   podman build -t kickabouts-ocr .          (or docker)
# Cloud Run injects PORT (default 8080).

FROM python:3.12-slim

COPY --from=ghcr.io/astral-sh/uv:0.13 /uv /uvx /bin/

ENV UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    UV_PYTHON_DOWNLOADS=0 \
    PYTHONUNBUFFERED=1 \
    # oneDNN inference crashes on some x86_64 builds (PIR attribute conversion);
    # the plain paddle kernel is slower but portable.
    PADDLE_PDX_ENABLE_MKLDNN_BYDEFAULT=False \
    PADDLE_PDX_DISABLE_MODEL_SOURCE_CHECK=True

# PaddlePaddle/OpenCV runtime libraries missing from slim.
RUN apt-get update \
    && apt-get install -y --no-install-recommends libgomp1 libgl1 libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

# Unprivileged runtime user. Created before the model warmup so the PaddleX
# cache lands in a home directory the runtime user can read.
RUN useradd --create-home --uid 10001 appuser

WORKDIR /app

# Dependencies first so the layer is cached across code changes.
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

COPY app ./app

# Bake the OCR models into the image so a cold start does not download them.
# Keep this tier in sync with the OCR_MODEL_TIER set on the Cloud Run service.
ARG OCR_MODEL_TIER=small
ENV OCR_MODEL_TIER=${OCR_MODEL_TIER} \
    HOME=/home/appuser

RUN /app/.venv/bin/python -c "from app.services.ocr_engine import get_engine; get_engine()" \
    && chown -R appuser:appuser /app /home/appuser

ENV PATH="/app/.venv/bin:${PATH}" \
    PORT=8080

EXPOSE 8080

USER appuser

CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --proxy-headers"]
