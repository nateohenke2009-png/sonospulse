#!/usr/bin/env python3
"""
SonosPulse process supervisor (runs under tini as the container's main process).

Start order:  FIFOs -> audio muxer (:8090) -> go-librespot, yt-bridge, FastAPI (:8077)
Every child is restarted with exponential backoff (1 s .. 30 s, reset after 60 s uptime).
SIGTERM stops all children gracefully (SIGTERM, then SIGKILL after 8 s).
"""
from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import os
import shutil
import signal
import socket
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from app.config import (  # noqa: E402
    BAD_SPOTIFY_LOGIN, FIFO_SPOTIFY, FIFO_YOUTUBE, Settings, forget_librespot_credentials, load_settings, setup_logging,
)

log = logging.getLogger("sonospulse.supervisor")
BACKEND_DIR = Path(__file__).resolve().parent
YT_BRIDGE_DIR = Path(os.environ.get("SONOSPULSE_YT_BRIDGE_DIR", "/app/yt-bridge"))


LOG_FILE = Path("/tmp/sonospulse.log")  # read by the dashboard's "Diagnose" (2.2)
LOG_MAX_BYTES = 600_000


def log_to_file(text: str) -> None:
    """Append one line; when the file grows too big keep only its second half."""
    try:
        with LOG_FILE.open("a", encoding="utf-8") as fh:
            fh.write(f"{time.strftime('%H:%M:%S')} {text}\n")
        if LOG_FILE.stat().st_size > LOG_MAX_BYTES:
            data = LOG_FILE.read_bytes()[-LOG_MAX_BYTES // 2:]
            LOG_FILE.write_bytes(data[data.find(b"\n") + 1:])
    except OSError:
        pass


class Service:
    def __init__(self, name: str, argv: list[str], env: dict | None = None, cwd: str | None = None,
                 watch=None) -> None:
        self.name = name
        self.watch = watch  # 2.21.2: sees every output line (Spotify: drop a login Spotify rejects)
        self.argv = argv
        self.env = {**os.environ, **(env or {})}
        self.cwd = cwd
        self.proc: asyncio.subprocess.Process | None = None
        self.stopping = False

    async def run_forever(self) -> None:
        backoff = 1.0
        while not self.stopping:
            started = time.monotonic()
            try:
                self.proc = await asyncio.create_subprocess_exec(
                    *self.argv,
                    stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.STDOUT,
                    env=self.env,
                    cwd=self.cwd,
                    start_new_session=True,
                )
            except FileNotFoundError as exc:
                log.error("[%s] cannot start: %s", self.name, exc)
                await asyncio.sleep(30)
                continue
            log.info("[%s] started (pid %s)", self.name, self.proc.pid)
            pump = asyncio.create_task(self._pump(self.proc))
            code = await self.proc.wait()
            with contextlib.suppress(Exception):
                await asyncio.wait_for(pump, 2)
            if self.stopping:
                break
            uptime = time.monotonic() - started
            if uptime > 60:
                backoff = 1.0
            log.warning("[%s] exited with %s after %.0fs – restart in %.0fs", self.name, code, uptime, backoff)
            await asyncio.sleep(backoff)
            backoff = min(backoff * 2, 30.0)

    async def _pump(self, proc: asyncio.subprocess.Process) -> None:
        assert proc.stdout
        while True:
            line = await proc.stdout.readline()
            if not line:
                return
            text = f"[{self.name}] {line.decode(errors='replace').rstrip()}"
            if self.watch:
                with contextlib.suppress(Exception):
                    self.watch(text)
            print(text, flush=True)
            log_to_file(text)

    async def stop(self) -> None:
        self.stopping = True
        proc = self.proc
        if not proc or proc.returncode is not None:
            return
        with contextlib.suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGTERM)
        try:
            await asyncio.wait_for(proc.wait(), 8)
        except asyncio.TimeoutError:
            log.warning("[%s] did not stop – SIGKILL", self.name)
            with contextlib.suppress(ProcessLookupError):
                os.killpg(proc.pid, signal.SIGKILL)


def ensure_fifo(path: str) -> None:
    p = Path(path)
    if p.exists() and not p.is_fifo():
        p.unlink()
    if not p.exists():
        os.mkfifo(path, 0o666)
    os.chmod(path, 0o666)


def write_librespot_config(s: Settings) -> Path:
    cfg_dir = Path(s.data_dir) / "go-librespot"
    cfg_dir.mkdir(parents=True, exist_ok=True)
    config = {
        "device_name": s.device_name,
        "device_type": "speaker",
        "audio_backend": "pipe",
        "audio_output_pipe": FIFO_SPOTIFY,
        "audio_output_pipe_format": "s16le",
        "bitrate": s.spotify_bitrate,
        "volume_steps": 100,
        "initial_volume": 100,
        # PCM stays at full scale – the real volume is the Sonos volume
        "external_volume": True,
        "zeroconf_enabled": True,
        "credentials": {"type": "zeroconf", "zeroconf": {"persist_credentials": True}},
        "server": {"enabled": True, "address": "127.0.0.1", "port": s.librespot_api_port},
    }
    # JSON is valid YAML – no extra dependency needed
    (cfg_dir / "config.yml").write_text(json.dumps(config, indent=2), encoding="utf-8")
    return cfg_dir


def prepare_cookies(s: Settings) -> str:
    """yt-dlp rewrites its cookie jar on exit – work on a private copy (source may be read-only)."""
    src = s.youtube_cookies_path.strip()
    if not src:
        return ""
    if not Path(src).is_file():
        log.warning("youtube_cookies_path %s not found – continuing without cookies", src)
        return ""
    dst = "/tmp/yt-cookies.txt"
    shutil.copyfile(src, dst)
    os.chmod(dst, 0o600)
    return dst


HA_CONFIG_DIR = Path(os.environ.get("SONOSPULSE_HA_CONFIG", "/homeassistant"))
INTEGRATION_SRC = Path(os.environ.get("SONOSPULSE_INTEGRATION_SRC", "/app/ha-integration/sonospulse"))


def _manifest_version(path: Path) -> str | None:
    try:
        return json.loads((path / "manifest.json").read_text(encoding="utf-8")).get("version")
    except (OSError, ValueError):
        return None


def install_ha_integration() -> str | None:
    """Copy the bundled integration into Home Assistant's custom_components (HAOS only).

    Returns the installed version if something was installed/updated, else None.
    """
    if not HA_CONFIG_DIR.is_dir() or not INTEGRATION_SRC.is_dir():
        return None  # docker compose / tests: no Home Assistant config mapped
    dst = HA_CONFIG_DIR / "custom_components" / "sonospulse"
    new = _manifest_version(INTEGRATION_SRC)
    if dst.is_dir() and _manifest_version(dst) == new:
        return None
    try:
        dst.parent.mkdir(parents=True, exist_ok=True)
        tmp = dst.with_name("sonospulse.tmp")
        shutil.rmtree(tmp, ignore_errors=True)
        shutil.copytree(INTEGRATION_SRC, tmp, ignore=shutil.ignore_patterns("__pycache__"))
        shutil.rmtree(dst, ignore_errors=True)
        tmp.rename(dst)
    except OSError as exc:
        log.error("could not install the Home Assistant integration: %s", exc)
        return None
    log.info("Home Assistant integration %s installed to %s – restart Home Assistant once", new, dst)
    return new


def notify_ha(title: str, message: str) -> None:
    """Persistent notification in Home Assistant (needs homeassistant_api: true)."""
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        return
    import urllib.request
    req = urllib.request.Request(
        "http://supervisor/core/api/services/persistent_notification/create",
        data=json.dumps({"title": title, "message": message, "notification_id": "sonospulse_integration"}).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        urllib.request.urlopen(req, timeout=5).close()
    except OSError as exc:
        log.debug("notification failed: %s", exc)


def announce_discovery(port: int) -> bool:
    """2.14: tell Home Assistant "SonosPulse is here" (needs `discovery: [sonospulse]` in config.yaml).

    Home Assistant then shows "Discovered: SonosPulse" under Devices & services – one click instead of
    searching for the integration and typing the address. Sending it again on every start is harmless.
    """
    token = os.environ.get("SUPERVISOR_TOKEN")
    if not token:
        return False  # docker compose / tests
    import urllib.request
    req = urllib.request.Request(
        "http://supervisor/discovery",
        data=json.dumps({"service": "sonospulse", "config": {"host": "127.0.0.1", "port": port}}).encode(),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        method="POST",
    )
    try:
        urllib.request.urlopen(req, timeout=5).close()
        return True
    except OSError as exc:
        log.debug("discovery announce failed: %s", exc)
        return False


async def wait_port(port: int, timeout: float = 10.0) -> bool:
    end = time.monotonic() + timeout
    while time.monotonic() < end:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.5):
                return True
        except OSError:
            await asyncio.sleep(0.2)
    return False


async def main() -> None:
    s = load_settings()
    setup_logging(s.log_level)
    Path(s.data_dir).mkdir(parents=True, exist_ok=True)
    for fifo in (FIFO_SPOTIFY, FIFO_YOUTUBE):
        ensure_fifo(fifo)

    installed = install_ha_integration()
    if installed:
        await asyncio.to_thread(
            notify_ha,
            "SonosPulse: Home-Assistant-Integration bereit",
            f"Version {installed} wurde installiert. Bitte **Home Assistant einmal neu starten** "
            "(Einstellungen → System → Neu starten). Danach erscheint unter *Einstellungen → Geräte & Dienste* "
            "**„Neu entdeckt: SonosPulse“** – nur noch auf **Hinzufügen** tippen.",
        )
    await asyncio.to_thread(announce_discovery, s.http_port)

    py = sys.executable
    muxer = Service(
        "muxer",
        [py, str(BACKEND_DIR / "audio_streamer.py"), "--port", str(s.stream_port),
         "--path", s.stream_path, "--log-level", s.log_level],
        cwd=str(BACKEND_DIR),
    )
    cfg_dir = write_librespot_config(s)
    # go-librespot uses spf13/pflag: long flags need TWO dashes. "-config_dir" would be parsed as
    # "-c onfig_dir" (config override) and the daemon exits with "invalid config override format".

    def spotify_watch(text: str) -> None:
        if any(k in text for k in BAD_SPOTIFY_LOGIN) and forget_librespot_credentials(cfg_dir):
            log.warning("[spotify] Spotify rejected the stored login – forgotten, the device waits for a new connection")

    spotify = Service("spotify", ["go-librespot", "--config_dir", str(cfg_dir)], watch=spotify_watch)
    cookies = prepare_cookies(s)
    yt_env = {
        "YT_DEVICE_NAME": s.device_name,
        "YT_DIAL_PORT": str(s.dial_port),
        "YT_CONTROL_PORT": str(s.yt_control_port),
        "YT_FIFO": FIFO_YOUTUBE,
        "YT_DATA_DIR": str(Path(s.data_dir) / "yt-cast"),
        "YT_COOKIES": cookies,
        "YT_BACKEND_URL": f"http://127.0.0.1:{s.http_port}/internal/youtube",
        "YT_MUXER_URL": f"http://127.0.0.1:{s.stream_port}",
        "YT_LOG_LEVEL": s.log_level,
    }
    youtube = Service("youtube", ["node", str(YT_BRIDGE_DIR / "src" / "index.js")], env=yt_env, cwd=str(YT_BRIDGE_DIR))
    api = Service(
        "api",
        [py, "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", str(s.http_port),
         "--log-level", "warning", "--no-access-log", "--ws-ping-interval", "20"],
        cwd=str(BACKEND_DIR),
    )

    tasks =[asyncio.create_task(muxer.run_forever())]
    if not await wait_port(s.stream_port):
        log.error("muxer did not open port %d in time – starting the rest anyway", s.stream_port)
    for svc in (api, spotify, youtube):
        tasks.append(asyncio.create_task(svc.run_forever()))

    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)
    await stop.wait()
    log.info("shutting down …")
    # bridges first, muxer last
    await asyncio.gather(*(svc.stop() for svc in (youtube, spotify, api)))
    await muxer.stop()
    for t in tasks:
        t.cancel()


if __name__ == "__main__":
    asyncio.run(main())
