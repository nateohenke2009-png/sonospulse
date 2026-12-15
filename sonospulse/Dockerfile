# syntax=docker/dockerfile:1
# SonosPulse – one image for the HAOS add-on and for docker compose.
# Debian bookworm: python3 == 3.11, ffmpeg with libmp3lame, glibc for go-librespot.

# NOTE: Home Assistant passes BUILD_FROM=ghcr.io/home-assistant/base (Alpine) and ignores
# build.yaml on current Supervisor versions. The runtime image is therefore pinned below
# instead of using ${BUILD_FROM}.
ARG BUILD_FROM
ARG GO_LIBRESPOT_VERSION=v0.10.7

# ---------------------------------------------------------------- go-librespot
FROM golang:1.25-bookworm AS librespot
ARG GO_LIBRESPOT_VERSION
RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      git libogg-dev libvorbis-dev libflac-dev libmpg123-dev libasound2-dev \
 && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch "${GO_LIBRESPOT_VERSION}" \
      https://github.com/devgianlu/go-librespot.git /src
WORKDIR /src
RUN go build -trimpath -ldflags="-s -w" -o /out/go-librespot ./cmd/daemon

# ---------------------------------------------------------------- frontend
FROM node:22-bookworm-slim AS frontend
# 2.12.1: the page knows its version (reloads itself after an update)
ARG BUILD_VERSION=dev
ENV BUILD_VERSION=${BUILD_VERSION}
WORKDIR /build
COPY frontend/package.json ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------------------------------------------------------------- runtime
FROM node:22-bookworm-slim
# the Supervisor passes the add-on version from config.yaml
ARG BUILD_VERSION=dev
ENV SONOSPULSE_VERSION=${BUILD_VERSION}

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      python3 python3-venv ffmpeg tini ca-certificates \
      libogg0 libvorbis0a libvorbisfile3 libflac12 libmpg123-0 libasound2 \
 && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/venv
ENV PATH=/opt/venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    SONOSPULSE_FRONTEND_DIR=/app/frontend

COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt

COPY yt-bridge/package.json /app/yt-bridge/package.json
RUN cd /app/yt-bridge && npm install --omit=dev --no-audit --no-fund

COPY yt-bridge/ /app/yt-bridge/
# 2.29.2/2.29.3: patch yt-cast-receiver – YouTube's screen id secret (Dec 2026) + no endless loop after a failed
# start (fails the build if the library no longer fits)
RUN node /app/yt-bridge/scripts/patch-yt-cast-receiver.mjs
COPY backend/ /app/backend/
COPY homeassistant/custom_components/sonospulse/ /app/ha-integration/sonospulse/
COPY --from=librespot /out/go-librespot /usr/local/bin/go-librespot
COPY --from=frontend /build/dist /app/frontend

WORKDIR /app/backend
# tini reaps zombies (ffmpeg / yt-dlp children) and forwards SIGTERM.
ENTRYPOINT ["/usr/bin/tini", "-g", "--"]
CMD ["python3", "/app/backend/supervisor.py"]
