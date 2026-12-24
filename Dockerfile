# ── Stage 1: Build Frontend ──
FROM node:22-slim AS frontend-build

WORKDIR /frontend

RUN corepack enable && corepack prepare pnpm@10 --activate

COPY frontend/package.json frontend/pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile

COPY frontend/ .
# The web app and the backend read the same list of cities.
COPY cities.json /cities.json

ARG VITE_MAPBOX_ACCESS_TOKEN
ARG VITE_API_BASE_URL=/api
ENV VITE_MAPBOX_ACCESS_TOKEN=$VITE_MAPBOX_ACCESS_TOKEN
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL

RUN pnpm run build

# ── Stage 2: Runtime (Python + Nginx + Supervisor) ──
FROM python:3.12-slim

# PYTHONTZPATH="" makes Python read time zones from the pinned tzdata package
# rather than whatever version the base image carries.
ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONTZPATH="" \
    DATA_DIR=/data

RUN apt-get update && apt-get install -y --no-install-recommends \
    nginx \
    supervisor \
    curl \
    && rm -rf /var/lib/apt/lists/*

# Backend dependencies
WORKDIR /app
COPY backend/requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Backend source
COPY backend/ .
COPY cities.json deploy/start.py /

# Frontend build artifacts → Nginx document root
COPY --from=frontend-build /frontend/dist /var/www/html

# Nginx config
COPY nginx.conf /etc/nginx/conf.d/default.conf
RUN rm -f /etc/nginx/sites-enabled/default

# Supervisor config
COPY supervisord.conf /etc/supervisor/conf.d/supervisord.conf

# Non-root user
RUN useradd --create-home appuser \
    && mkdir -p /data && chown appuser:appuser /data \
    && chown -R appuser:appuser /app \
    && chown -R appuser:appuser /var/www/html \
    && chown -R appuser:appuser /var/log/nginx \
    && chown -R appuser:appuser /var/lib/nginx \
    && chown -R appuser:appuser /run \
    && chown -R appuser:appuser /var/log/supervisor

USER appuser

EXPOSE 8080

CMD ["python", "/start.py"]
