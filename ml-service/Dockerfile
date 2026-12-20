FROM python:3.14-slim
COPY --from=ghcr.io/astral-sh/uv:0.12 /uv /bin/uv
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy
# deps first so code changes don't reinstall them
COPY pyproject.toml uv.lock .python-version README.md ./
RUN uv sync --frozen --no-dev --no-install-project
COPY src ./src
RUN uv sync --frozen --no-dev
# Committed models; compose mounts ./artifacts over this for freshly trained ones.
COPY artifacts ./artifacts
ENV ML_ARTIFACTS_DIR=/app/artifacts
USER nobody
EXPOSE 8000
CMD ["/app/.venv/bin/uvicorn", "ml_service.main:app", "--host", "0.0.0.0", "--port", "8000"]
