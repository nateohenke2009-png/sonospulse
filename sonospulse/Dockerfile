# syntax=docker/dockerfile:1
# SonosPulse – one image for the HAOS add-on and for docker compose.
# Debian bookworm: python3 == 3.11, ffmpeg with libmp3lame, glibc for go-librespot.

ARG BUILD_FROM=node:22-bookworm-slim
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
WORKDIR /build
COPY frontend/package.json ./
RUN npm install --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---------------------------------------------------------------- runtime
FROM ${BUILD_FROM}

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
COPY backend/ /app/backend/
COPY --from=librespot /out/go-librespot /usr/local/bin/go-librespot
COPY --from=frontend /build/dist /app/frontend

WORKDIR /app/backend
# tini reaps zombies (ffmpeg / yt-dlp children) and forwards SIGTERM.
ENTRYPOINT ["/usr/bin/tini", "-g", "--"]
CMD ["python3", "/app/backend/supervisor.py"]
