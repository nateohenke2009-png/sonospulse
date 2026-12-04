"""Configuration: HAOS /data/options.json first, then SONOSPULSE_* environment overrides."""
from __future__ import annotations

import json
import logging
import os
import socket
from dataclasses import dataclass, field, fields
from pathlib import Path

log = logging.getLogger("sonospulse.config")

OPTIONS_PATH = Path(os.environ.get("SONOSPULSE_OPTIONS", "/data/options.json"))

FIFO_SPOTIFY = "/tmp/fifo_spotify"
FIFO_YOUTUBE = "/tmp/fifo_youtube"
FIFOS = {"spotify": FIFO_SPOTIFY, "youtube": FIFO_YOUTUBE}


@dataclass
class Settings:
    device_name: str = "Wohnzimmer Sonos"
    default_coordinator: str = ""
    static_speaker_ips: list[str] = field(default_factory=list)
    spotify_bitrate: int = 320
    youtube_cookies_path: str = ""
    lan_ip: str = ""
    idle_stop_minutes: int = 15
    sync_source_volume: bool = False
    log_level: str = "info"
    # 2.0: one Spotify/YouTube device per room, Verbund and scene
    multiroom: bool = True
    # test-only: extra zones without rooms (CI checks that their devices come up)
    virtual_zones: list[str] = field(default_factory=list)
    # ports / paths (not exposed in the add-on UI)
    http_port: int = 8077
    stream_port: int = 8090
    librespot_api_port: int = 3678
    yt_control_port: int = 8098
    dial_port: int = 8099
    data_dir: str = "/data"
    frontend_dir: str = "/app/frontend"

    @property
    def stream_path(self) -> str:
        return "/stream.mp3"

    def stream_uri(self, lan_ip: str) -> str:
        return f"x-rincon-mp3radio://{lan_ip}:{self.stream_port}{self.stream_path}"


def _coerce(name: str, raw, current):
    if isinstance(current, bool):
        if isinstance(raw, bool):
            return raw
        return str(raw).strip().lower() in ("1", "true", "yes", "on")
    if isinstance(current, int):
        return int(str(raw).strip())
    if isinstance(current, list):
        if isinstance(raw, list):
            return [str(x).strip() for x in raw if str(x).strip()]
        return [x.strip() for x in str(raw).split(",") if x.strip()]
    return "" if raw is None else str(raw).strip()


def load_settings() -> Settings:
    s = Settings()
    if OPTIONS_PATH.is_file():
        try:
            data = json.loads(OPTIONS_PATH.read_text(encoding="utf-8"))
            for f in fields(s):
                if f.name in data and data[f.name] is not None:
                    setattr(s, f.name, _coerce(f.name, data[f.name], getattr(s, f.name)))
        except Exception as exc:  # noqa: BLE001
            log.error("Cannot read %s: %s", OPTIONS_PATH, exc)
    for f in fields(s):
        env = os.environ.get(f"SONOSPULSE_{f.name.upper()}")
        if env is not None and env != "":
            try:
                setattr(s, f.name, _coerce(f.name, env, getattr(s, f.name)))
            except ValueError:
                log.warning("Ignoring invalid value for %s: %r", f.name, env)
    if s.spotify_bitrate not in (96, 160, 320):
        s.spotify_bitrate = 320
    return s


def detect_lan_ip(probe_ip: str | None = None) -> str:
    """Return the local IP used to reach `probe_ip` (a speaker) – no packets are sent."""
    target = probe_ip or "192.168.0.1"
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.connect((target, 1400))
        return sock.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        sock.close()


def setup_logging(level: str) -> None:
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
        datefmt="%H:%M:%S",
    )
    logging.getLogger("soco").setLevel(logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("urllib3").setLevel(logging.WARNING)


# 2.21.2: go-librespot keeps the Spotify login of the last person who connected (persist_credentials) in a JSON
# file next to config.yml. When Spotify no longer accepts it (password changed, access removed …) the daemon exits
# with INVALID_CREDENTIALS at every start – the "Sonos" device vanished from Spotify for good. Then the stored
# login is dropped: the device shows up again and anyone can connect to it from the Spotify app as before.
BAD_SPOTIFY_LOGIN = ("INVALID_CREDENTIALS", "BadCredentials")


def forget_librespot_credentials(cfg_dir) -> bool:
    import json as _json
    from pathlib import Path as _Path

    dropped = False
    for f in _Path(cfg_dir).glob("*.json"):
        try:
            data = _json.loads(f.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if isinstance(data, dict) and data.get("credentials"):
            data.pop("credentials")
            f.write_text(_json.dumps(data), encoding="utf-8")
            dropped = True
    return dropped
