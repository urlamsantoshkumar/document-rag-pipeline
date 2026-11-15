FROM node:22-bookworm-slim AS frontend
WORKDIR /build
COPY web/package*.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM python:3.13-slim AS runtime
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 LUMEN_DATA_DIR=/app/data
WORKDIR /app
COPY requirements.txt requirements-web.txt ./
RUN pip install --no-cache-dir -r requirements-web.txt \
    && groupadd --gid 10001 lumen \
    && useradd --uid 10001 --gid lumen --create-home lumen \
    && mkdir /app/data && chown lumen:lumen /app/data
COPY RAG_Pipeline.py ./
COPY webapp/ ./webapp/
COPY web/public/favicon.svg ./web/public/favicon.svg
COPY --from=frontend /build/dist ./web/dist/
USER lumen
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/api/health',timeout=3)"
CMD ["uvicorn", "webapp.app:create_app", "--factory", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
