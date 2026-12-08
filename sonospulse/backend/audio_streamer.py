#!/usr/bin/env python3
"""
SonosPulse audio muxer.

Sonos S1 drops an `x-rincon-mp3radio://` stream the moment the TCP connection
ends and needs seconds to reconnect. So the stream never ends:

  go-librespot ──PCM──> /tmp/fifo_spotify ─┐
                                           ├─> muxer clock (20 ms ticks) ─> ffmpeg (persistent,
  yt-bridge    ──PCM──> /tmp/fifo_youtube ─┘    real data or 0x00 silence     libmp3lame 320k CBR)
                                                                                   │
                                     async HTTP :8090/stream.mp3  <────────────────┘  fan-out to N clients

* PCM format everywhere: s16le, 44100 Hz, 2 channels (4 bytes / frame).
* The clock emits exactly 882 frames every 20 ms. If the active source is paused,
  loading or starved, the tick is filled with silence – the MP3 stream keeps flowing.
* FIFOs are opened O_RDWR|O_NONBLOCK: writers never block on open(), we never see EOF.
  Inactive/paused FIFOs are simply not read – the kernel back-pressures the writer.
* ffmpeg is watched: if it dies, stalls (no output for 3 s) or its stdin blocks,
  it is killed and restarted. HTTP clients stay connected through a restart.
* Control endpoints (localhost only):
    POST /control  {"source": "spotify"|"youtube"|null, "playing": bool}
    POST /flush    {"source": "youtube", "window_ms": 150}
    POST /clicks   {"zone": "default", "seconds": 20}   (2.24: echo test – a tick every second)
    GET  /status
* 2.24: `?delay=<ms>` on a stream URL hands that listener an older start point (up to 8 s back), so it
  plays later than the others – a Google Cast speaker in a Verbund lines up with its Sonos this way.
"""
from __future__ import annotations

import argparse
import array
import asyncio
import collections
import contextlib
import json
import logging
import math
import os
import re
import signal
import stat
import time

SAMPLE_RATE = 44100
CHANNELS = 2
BYTES_PER_FRAME = 2 * CHANNELS
TICK_S = 0.020
FRAMES_PER_TICK = int(SAMPLE_RATE * TICK_S)  # 882
CHUNK_BYTES = FRAMES_PER_TICK * BYTES_PER_FRAME  # 3528
SILENCE = bytes(CHUNK_BYTES)
BITRATE_K = 320
BURST_SECONDS = 1.0
MAX_DELAY_S = 8.0  # 2.24: longest extra delay a listener can ask for (?delay=<ms>)
FRAME_S = 1152 / SAMPLE_RATE  # one MPEG-1 Layer III frame
CLICK_EVERY_TICKS = 50  # 2.24 echo test: a tick every 1.0 s
CLIENT_QUEUE_CHUNKS = 600  # ~60 s of 4 KiB MP3 chunks before a client counts as dead
MAX_HEADER_BYTES = 16384

log = logging.getLogger("sonospulse.muxer")

_MP3_BITRATES = {32: 1, 40: 2, 48: 3, 56: 4, 64: 5, 80: 6, 96: 7, 112: 8, 128: 9, 160: 10,
                 192: 11, 224: 12, 256: 13, 320: 14}


def silent_frame(bitrate_k: int) -> bytes:
    """2.24: one valid MPEG-1 Layer III frame (44.1 kHz, stereo) that decodes to silence.

    All side info zero -> no spectral data -> silence. Pads a delayed listener when the stream
    has not run long enough to hand it the whole delay from history."""
    kbps = bitrate_k if bitrate_k in _MP3_BITRATES else 320
    size = 144000 * kbps // SAMPLE_RATE
    return bytes((0xFF, 0xFB, _MP3_BITRATES[kbps] << 4, 0x00)) + bytes(size - 4)


def _click_samples() -> array.array:
    """10 ms 1 kHz tick, stereo interleaved s16 – short and sharp, easy to hear twice."""
    out = array.array("h")
    n = SAMPLE_RATE // 100
    for i in range(n):
        v = int(22000 * (1.0 - i / n) * math.sin(2 * math.pi * 1000 * i / SAMPLE_RATE))
        out.append(v)
        out.append(v)
    return out


CLICK = _click_samples()


def with_click(pcm: bytes, tick: bool) -> bytes:
    """Echo test: the music 12 dB quieter, a tick on top once a second."""
    a = array.array("h")
    a.frombytes(pcm)
    if any(pcm):
        for i in range(len(a)):
            a[i] >>= 2
    if tick:
        for i, v in enumerate(CLICK):
            a[i] = max(-32768, min(32767, a[i] + v))
    return a.tobytes()


# --------------------------------------------------------------------------- FIFO
def ensure_fifo(path: str) -> None:
    try:
        st = os.stat(path)
        if stat.S_ISFIFO(st.st_mode):
            return
        os.remove(path)
    except FileNotFoundError:
        pass
    os.mkfifo(path, 0o666)
    os.chmod(path, 0o666)


class FifoSource:
    def __init__(self, name: str, path: str) -> None:
        self.name = name
        self.path = path
        self.fd: int | None = None
        self.pending = bytearray()
        self.discard_until = 0.0
        self.bytes_read = 0

    def open(self) -> None:
        ensure_fifo(self.path)
        # O_RDWR on a FIFO (Linux): never blocks, never returns EOF when writers go away.
        self.fd = os.open(self.path, os.O_RDWR | os.O_NONBLOCK)
        log.info("FIFO ready: %s", self.path)

    def _read_available(self, max_bytes: int) -> bytes:
        if self.fd is None:
            return b""
        out = bytearray()
        while len(out) < max_bytes:
            try:
                data = os.read(self.fd, max_bytes - len(out))
            except BlockingIOError:
                break
            except OSError as exc:
                log.warning("read %s failed: %s – reopening", self.path, exc)
                self.reopen()
                break
            if not data:
                break
            out += data
        self.bytes_read += len(out)
        return bytes(out)

    def reopen(self) -> None:
        with contextlib.suppress(OSError):
            if self.fd is not None:
                os.close(self.fd)
        self.fd = None
        self.pending.clear()
        try:
            self.open()
        except OSError as exc:
            log.error("cannot reopen %s: %s", self.path, exc)

    def take(self, n: int, now: float) -> bytes:
        """Return up to n bytes, always frame-aligned (multiples of 4)."""
        if now < self.discard_until:
            self.drain()
            return b""
        need = n - len(self.pending)
        if need > 0:
            self.pending += self._read_available(need)
        size = min(n, len(self.pending))
        size -= size % BYTES_PER_FRAME
        out = bytes(self.pending[:size])
        del self.pending[:size]
        return out

    def drain(self) -> int:
        """Discard everything currently buffered in the FIFO."""
        dropped = len(self.pending)
        self.pending.clear()
        for _ in range(64):  # bounded: 64 * 64 KiB
            chunk = self._read_available(65536)
            if not chunk:
                break
            dropped += len(chunk)
        return dropped

    def flush(self, window_s: float) -> int:
        self.discard_until = time.monotonic() + window_s
        return self.drain()


# --------------------------------------------------------------------------- fan-out
class Client:
    __slots__ = ("queue", "peer", "since")

    def __init__(self, peer: str) -> None:
        self.queue: asyncio.Queue[bytes | None] = asyncio.Queue(maxsize=CLIENT_QUEUE_CHUNKS)
        self.peer = peer
        self.since = time.time()


class Broadcaster:
    def __init__(self, bitrate_k: int = BITRATE_K) -> None:
        self.clients: set[Client] = set()
        self.bitrate_k = bitrate_k
        self.bytes_per_s = bitrate_k * 1000 / 8
        # 2.24: history longer than the 1 s burst – a delayed listener (?delay=) starts further back
        self.burst: collections.deque[bytes] = collections.deque()
        self.burst_bytes = 0
        self.burst_limit = int(self.bytes_per_s * BURST_SECONDS)
        self.history_limit = int(self.bytes_per_s * (BURST_SECONDS + MAX_DELAY_S))
        self.bytes_out = 0

    def publish(self, chunk: bytes) -> None:
        self.burst.append(chunk)
        self.burst_bytes += len(chunk)
        while self.burst_bytes > self.history_limit and len(self.burst) > 1:
            self.burst_bytes -= len(self.burst.popleft())
        for client in list(self.clients):
            try:
                client.queue.put_nowait(chunk)
            except asyncio.QueueFull:
                log.warning("client %s too slow – disconnecting (it will reconnect)", client.peer)
                self._kick(client)

    def _kick(self, client: Client) -> None:
        self.clients.discard(client)
        while not client.queue.empty():
            client.queue.get_nowait()
        client.queue.put_nowait(None)

    def start_bytes(self, delay_s: float = 0.0) -> bytes:
        """What a new listener gets at once: the last second (+ `delay_s` more for a delayed one),
        starting on an MPEG-1 Layer III frame sync so the decoder locks immediately."""
        delay_s = max(0.0, min(MAX_DELAY_S, delay_s))
        want = self.burst_limit + int(self.bytes_per_s * delay_s)
        data = b"".join(self.burst)
        if len(data) > want:
            data = data[-want:]
        idx = -1
        for sync in (b"\xff\xfb", b"\xff\xfa"):
            pos = data.find(sync)
            if pos != -1 and (idx == -1 or pos < idx):
                idx = pos
        data = data[idx:] if idx >= 0 else b""
        if delay_s > 0:
            # the stream only just started: not enough history -> silence makes up the rest of the delay
            missing = BURST_SECONDS + delay_s - len(data) / self.bytes_per_s
            frames = int(missing / FRAME_S) if missing > FRAME_S else 0
            if frames:
                data = silent_frame(self.bitrate_k) * frames + data
        return data

    def subscribe(self, peer: str, delay_s: float = 0.0) -> Client:
        client = Client(peer)
        burst = self.start_bytes(delay_s)
        for i in range(0, len(burst), 4096):
            client.queue.put_nowait(burst[i:i + 4096])
        self.clients.add(client)
        if delay_s > 0:
            log.info("stream client connected: %s, %.0f ms later (total %d)", peer, delay_s * 1000, len(self.clients))
        else:
            log.info("stream client connected: %s (total %d)", peer, len(self.clients))
        return client

    def unsubscribe(self, client: Client) -> None:
        if client in self.clients:
            self.clients.discard(client)
        log.info("stream client gone: %s (total %d)", client.peer, len(self.clients))


# --------------------------------------------------------------------------- encoder
class Encoder:
    """Persistent ffmpeg PCM->MP3 encoder with watchdog and transparent restart."""

    def __init__(self, broadcaster: Broadcaster, bitrate_k: int) -> None:
        self.broadcaster = broadcaster
        self.bitrate_k = bitrate_k
        self.proc: asyncio.subprocess.Process | None = None
        self.tasks: list[asyncio.Task] = []
        self.restarts = 0
        self.last_output = time.monotonic()
        self.started_at = 0.0
        self._lock = asyncio.Lock()

    def cmd(self) -> list[str]:
        return [
            "ffmpeg", "-hide_banner", "-loglevel", "warning",
            "-fflags", "+nobuffer",
            "-f", "s16le", "-ar", str(SAMPLE_RATE), "-ac", str(CHANNELS), "-i", "pipe:0",
            # libmp3lame with -b:a (and no -q:a / abr) is strict CBR
            "-c:a", "libmp3lame", "-b:a", f"{self.bitrate_k}k",
            "-write_xing", "0", "-id3v2_version", "0",
            "-flush_packets", "1",
            "-f", "mp3", "pipe:1",
        ]

    async def start(self) -> None:
        async with self._lock:
            await self._kill()
            self.proc = await asyncio.create_subprocess_exec(
                *self.cmd(),
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
            )
            self.started_at = self.last_output = time.monotonic()
            proc = self.proc
            self.tasks = [
                asyncio.create_task(self._pump_stdout(proc)),
                asyncio.create_task(self._pump_stderr(proc)),
            ]
            log.info("ffmpeg encoder started (pid %s, %dk CBR)", proc.pid, self.bitrate_k)

    async def restart(self, reason: str) -> None:
        self.restarts += 1
        log.warning("restarting ffmpeg encoder: %s", reason)
        await self.start()

    async def _kill(self) -> None:
        for t in self.tasks:
            t.cancel()
        self.tasks = []
        proc, self.proc = self.proc, None
        if proc and proc.returncode is None:
            with contextlib.suppress(ProcessLookupError):
                proc.kill()
            with contextlib.suppress(asyncio.TimeoutError):
                await asyncio.wait_for(proc.wait(), 2.0)

    async def _pump_stdout(self, proc: asyncio.subprocess.Process) -> None:
        assert proc.stdout
        while True:
            chunk = await proc.stdout.read(4096)
            if not chunk:
                return
            self.last_output = time.monotonic()
            self.broadcaster.bytes_out += len(chunk)
            self.broadcaster.publish(chunk)

    async def _pump_stderr(self, proc: asyncio.subprocess.Process) -> None:
        assert proc.stderr
        while True:
            line = await proc.stderr.readline()
            if not line:
                return
            log.warning("ffmpeg: %s", line.decode(errors="replace").rstrip())

    async def write(self, pcm: bytes) -> None:
        proc = self.proc
        if proc is None or proc.returncode is not None or proc.stdin is None:
            await self.restart("encoder not running")
            return
        try:
            proc.stdin.write(pcm)
            await asyncio.wait_for(proc.stdin.drain(), timeout=0.5)
        except (BrokenPipeError, ConnectionResetError):
            await self.restart("stdin closed")
            return
        except asyncio.TimeoutError:
            await self.restart("stdin blocked > 500 ms")
            return
        now = time.monotonic()
        if now - self.last_output > 3.0 and now - self.started_at > 3.0:
            await self.restart("no MP3 output for 3 s")

    async def stop(self) -> None:
        async with self._lock:
            await self._kill()




# --------------------------------------------------------------------------- zones
ZONE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,39}$")
ZONE_IDLE_STOP_S = 60.0
ZONE_DIR = "/tmp/zones"


def zone_fifos(zone_id: str) -> dict[str, str]:
    if zone_id == "default":
        return {"spotify": "/tmp/fifo_spotify", "youtube": "/tmp/fifo_youtube"}
    return {"spotify": f"{ZONE_DIR}/{zone_id}/spotify.fifo", "youtube": f"{ZONE_DIR}/{zone_id}/youtube.fifo"}


class Zone:
    """One independent audio pipeline: 2 FIFOs -> clock -> ffmpeg -> HTTP listeners.

    The default zone runs forever (Sonos S1 must never see the stream end). Extra zones
    start on demand (playing or a listener connects) and stop after 60 s of silence
    without listeners, so idle rooms cost no CPU.
    """

    def __init__(self, zone_id: str, bitrate_k: int, fifos: dict[str, str], always_on: bool = False) -> None:
        self.id = zone_id
        self.always_on = always_on
        self.sources = {name: FifoSource(name, path) for name, path in fifos.items()}
        self.broadcaster = Broadcaster(bitrate_k)
        self.encoder = Encoder(self.broadcaster, bitrate_k)
        self.clicks_until = 0.0  # 2.24: echo test runs until (monotonic)
        self.active: str | None = None
        self.playing = False
        self.underruns = 0
        self.ticks = 0
        self.started = time.time()
        self.late_resyncs = 0
        self.clock_task: asyncio.Task | None = None
        self.last_activity = time.monotonic()

    def open(self) -> None:
        for src in self.sources.values():
            os.makedirs(os.path.dirname(src.path) or "/", exist_ok=True)
            src.open()

    @property
    def running(self) -> bool:
        return bool(self.clock_task and not self.clock_task.done())

    async def ensure_running(self) -> None:
        self.last_activity = time.monotonic()
        if self.running:
            return
        await self.encoder.start()
        self.clock_task = asyncio.create_task(self.clock())
        log.info("zone %s: pipeline started", self.id)

    async def stop_pipeline(self) -> None:
        if self.clock_task:
            self.clock_task.cancel()
            self.clock_task = None
        await self.encoder.stop()
        log.info("zone %s: pipeline stopped (idle)", self.id)

    async def close(self) -> None:
        await self.stop_pipeline()
        for client in list(self.broadcaster.clients):
            self.broadcaster._kick(client)
        for src in self.sources.values():
            with contextlib.suppress(OSError):
                if src.fd is not None:
                    os.close(src.fd)

    def idle(self) -> bool:
        return (not self.always_on and not self.playing and not self.broadcaster.clients
                and time.monotonic() - self.last_activity > ZONE_IDLE_STOP_S)

    def set_state(self, source: str | None, playing: bool) -> None:
        if source is not None and source not in self.sources:
            raise ValueError(f"unknown source {source}")
        if (source, playing) != (self.active, self.playing):
            log.info("zone %s: source=%s playing=%s", self.id, source, playing)
        self.active, self.playing = source, playing
        if playing:
            self.last_activity = time.monotonic()

    def produce(self, now: float) -> bytes:
        pcm = self._produce(now)
        if now < self.clicks_until:
            return with_click(pcm, self.ticks % CLICK_EVERY_TICKS == 0)
        return pcm

    def _produce(self, now: float) -> bytes:
        if self.active and self.playing:
            data = self.sources[self.active].take(CHUNK_BYTES, now)
            if len(data) < CHUNK_BYTES:
                if data:
                    self.underruns += 1
                return data + SILENCE[: CHUNK_BYTES - len(data)]
            return data
        # keep flushed-but-inactive sources clean while the flush window is open
        for src in self.sources.values():
            if now < src.discard_until:
                src.drain()
        return SILENCE

    async def clock(self) -> None:
        loop = asyncio.get_running_loop()
        deadline = loop.time()
        while True:
            pcm = self.produce(time.monotonic())
            await self.encoder.write(pcm)
            self.ticks += 1
            deadline += TICK_S
            delay = deadline - loop.time()
            if delay > 0:
                await asyncio.sleep(delay)
            elif delay < -0.25:
                # fell far behind (host hiccup) – resync instead of bursting
                self.late_resyncs += 1
                deadline = loop.time()

    def status(self) -> dict:
        return {
            "zone": self.id,
            "active": self.active,
            "playing": self.playing,
            "running": self.running,
            "clients": [{"peer": c.peer, "since": c.since} for c in self.broadcaster.clients],
            "encoder_running": bool(self.encoder.proc and self.encoder.proc.returncode is None),
            "encoder_restarts": self.encoder.restarts,
            "underruns": self.underruns,
            "late_resyncs": self.late_resyncs,
            "bytes_out": self.broadcaster.bytes_out,
            "uptime": round(time.time() - self.started, 1),
            "bitrate_k": self.encoder.bitrate_k,
            "clicks": max(0.0, round(self.clicks_until - time.monotonic(), 1)),
        }


class Muxer:
    """All zones. Kept as one class so the default zone keeps its 1.x behaviour and API."""

    def __init__(self, bitrate_k: int) -> None:
        self.bitrate_k = bitrate_k
        self.zones: dict[str, Zone] = {}

    async def add_zone(self, zone_id: str) -> Zone:
        if zone_id in self.zones:
            return self.zones[zone_id]
        if zone_id != "default" and not ZONE_ID_RE.match(zone_id):
            raise ValueError(f"invalid zone id {zone_id!r}")
        zone = Zone(zone_id, self.bitrate_k, zone_fifos(zone_id), always_on=zone_id == "default")
        zone.open()
        self.zones[zone_id] = zone
        if zone.always_on:
            await zone.ensure_running()
        log.info("zone %s added", zone_id)
        return zone

    async def remove_zone(self, zone_id: str) -> bool:
        if zone_id == "default":
            raise ValueError("the default zone cannot be removed")
        zone = self.zones.pop(zone_id, None)
        if not zone:
            return False
        await zone.close()
        log.info("zone %s removed", zone_id)
        return True

    def zone(self, zone_id: str | None) -> Zone:
        z = self.zones.get(zone_id or "default")
        if not z:
            raise KeyError(f"unknown zone {zone_id}")
        return z

    async def janitor(self) -> None:
        while True:
            await asyncio.sleep(10)
            for zone in list(self.zones.values()):
                if zone.running and zone.idle():
                    await zone.stop_pipeline()

    def status(self) -> dict:
        data = self.zone("default").status()  # 1.x compatible top level
        data["zones"] = {zid: z.status() for zid, z in self.zones.items() if zid != "default"}
        return data


# --------------------------------------------------------------------------- HTTP
class HttpServer:
    def __init__(self, muxer: Muxer, stream_path: str) -> None:
        self.muxer = muxer
        self.stream_path = stream_path

    @staticmethod
    def _is_local(peer: str) -> bool:
        return peer in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

    def _zone_for_path(self, path: str) -> str | None:
        if path in (self.stream_path, "/stream", "/spotify.mp3", "/youtube.mp3"):
            return "default"
        m = re.match(r"^/zone/([a-z0-9_-]+)\.mp3$", path)
        return m.group(1) if m else None

    async def handle(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        peername = writer.get_extra_info("peername") or ("?", 0)
        peer = str(peername[0])
        try:
            head = await asyncio.wait_for(reader.readuntil(b"\r\n\r\n"), timeout=10)
        except (asyncio.IncompleteReadError, asyncio.LimitOverrunError, asyncio.TimeoutError, ConnectionError):
            writer.close()
            return
        if len(head) > MAX_HEADER_BYTES:
            await self._respond(writer, 431, b"")
            return
        lines = head.decode("latin-1").split("\r\n")
        try:
            method, target, _ = lines[0].split(" ", 2)
        except ValueError:
            await self._respond(writer, 400, b"")
            return
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()
        path, _, query = target.partition("?")

        zone_id = self._zone_for_path(path)
        if zone_id and method in ("GET", "HEAD"):
            zone = self.muxer.zones.get(zone_id)
            if not zone:
                await self._respond(writer, 404, b"unknown zone")
                return
            await self._stream(writer, peer, zone, method == "HEAD", self.delay_of(query))
            return
        if path == "/status" and method == "GET":
            await self._json(writer, 200, self.muxer.status())
            return
        if path in ("/control", "/flush", "/zones", "/zones/remove", "/clicks") and method == "POST":
            if not self._is_local(peer):
                await self._json(writer, 403, {"error": "control is localhost-only"})
                return
            body = b""
            length = int(headers.get("content-length", "0") or 0)
            if 0 < length <= 65536:
                body = await asyncio.wait_for(reader.readexactly(length), timeout=5)
            try:
                payload = json.loads(body or b"{}")
                if path == "/control":
                    zone = self.muxer.zone(payload.get("zone"))
                    zone.set_state(payload.get("source"), bool(payload.get("playing")))
                    if zone.playing:
                        await zone.ensure_running()
                    await self._json(writer, 200, zone.status())
                elif path == "/flush":
                    zone = self.muxer.zone(payload.get("zone"))
                    dropped = zone.sources[payload["source"]].flush(float(payload.get("window_ms", 150)) / 1000.0)
                    await self._json(writer, 200, {"dropped": dropped})
                elif path == "/clicks":
                    zone = self.muxer.zone(payload.get("zone"))
                    seconds = max(0.0, min(120.0, float(payload.get("seconds", 20))))
                    zone.clicks_until = time.monotonic() + seconds
                    if seconds:
                        await zone.ensure_running()
                    await self._json(writer, 200, zone.status())
                elif path == "/zones":
                    zone = await self.muxer.add_zone(str(payload["id"]))
                    await self._json(writer, 200, {"id": zone.id, "fifos": zone_fifos(zone.id)})
                else:
                    await self._json(writer, 200, {"removed": await self.muxer.remove_zone(str(payload["id"]))})
            except (KeyError, ValueError, TypeError) as exc:
                await self._json(writer, 400, {"error": str(exc)})
            return
        await self._respond(writer, 404, b"not found")

    @staticmethod
    def delay_of(query: str) -> float:
        """2.24: ?delay=<ms> -> seconds (0 … MAX_DELAY_S); anything odd -> 0."""
        for part in query.split("&"):
            key, _, value = part.partition("=")
            if key == "delay":
                try:
                    return max(0.0, min(MAX_DELAY_S, float(value) / 1000.0))
                except ValueError:
                    return 0.0
        return 0.0

    async def _stream(self, writer: asyncio.StreamWriter, peer: str, zone: Zone, head_only: bool,
                      delay_s: float = 0.0) -> None:
        hdr = (
            "HTTP/1.0 200 OK\r\n"
            "Content-Type: audio/mpeg\r\n"
            "Cache-Control: no-cache, no-store\r\n"
            "Pragma: no-cache\r\n"
            "Connection: close\r\n"
            "Accept-Ranges: none\r\n"
            "icy-name: SonosPulse\r\n"
            f"icy-br: {zone.encoder.bitrate_k}\r\n"
            "icy-pub: 0\r\n"
            "icy-metaint: 0\r\n"
            "\r\n"
        )
        writer.write(hdr.encode("latin-1"))
        if head_only:
            await self._close(writer)
            return
        await zone.ensure_running()
        sock = writer.get_extra_info("socket")
        if sock is not None:
            import socket as _s
            with contextlib.suppress(OSError):
                sock.setsockopt(_s.IPPROTO_TCP, _s.TCP_NODELAY, 1)
        client = zone.broadcaster.subscribe(peer, delay_s)
        try:
            await writer.drain()
            while True:
                try:
                    chunk = await asyncio.wait_for(client.queue.get(), timeout=10)
                except asyncio.TimeoutError:
                    continue  # encoder restarting – keep the socket open
                if chunk is None:
                    break
                writer.write(chunk)
                await asyncio.wait_for(writer.drain(), timeout=15)
        except (ConnectionError, asyncio.TimeoutError, OSError):
            pass
        finally:
            zone.broadcaster.unsubscribe(client)
            zone.last_activity = time.monotonic()
            await self._close(writer)

    async def _json(self, writer, code: int, obj) -> None:
        await self._respond(writer, code, json.dumps(obj).encode(), "application/json")

    async def _respond(self, writer, code: int, body: bytes, ctype: str = "text/plain") -> None:
        reason = {200: "OK", 400: "Bad Request", 403: "Forbidden", 404: "Not Found", 431: "Too Large"}.get(code, "")
        writer.write(
            f"HTTP/1.1 {code} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\n"
            "Connection: close\r\n\r\n".encode() + body
        )
        await self._close(writer)

    @staticmethod
    async def _close(writer) -> None:
        with contextlib.suppress(Exception):
            await asyncio.wait_for(writer.drain(), 2)
        writer.close()
        with contextlib.suppress(Exception):
            await asyncio.wait_for(writer.wait_closed(), 2)


async def amain(args) -> None:
    muxer = Muxer(args.bitrate)
    await muxer.add_zone("default")
    server = HttpServer(muxer, args.path)
    srv = await asyncio.start_server(server.handle, host=args.host, port=args.port, reuse_address=True)
    log.info("streaming on http://%s:%d%s (+ /zone/<id>.mp3)", args.host, args.port, args.path)

    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)

    janitor = asyncio.create_task(muxer.janitor())
    async with srv:
        await stop.wait()
    janitor.cancel()
    for zone in list(muxer.zones.values()):
        await zone.close()
    log.info("muxer stopped")


def main() -> None:
    p = argparse.ArgumentParser(description="SonosPulse PCM->MP3 muxer")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=8090)
    p.add_argument("--path", default="/stream.mp3")
    p.add_argument("--bitrate", type=int, default=BITRATE_K)
    p.add_argument("--log-level", default="info")
    args = p.parse_args()
    logging.basicConfig(
        level=getattr(logging, args.log_level.upper(), logging.INFO),
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
        datefmt="%H:%M:%S",
    )
    asyncio.run(amain(args))


if __name__ == "__main__":
    main()
