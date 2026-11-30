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
    GET  /status
"""
from __future__ import annotations

import argparse
import asyncio
import collections
import contextlib
import json
import logging
import os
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
CLIENT_QUEUE_CHUNKS = 600  # ~60 s of 4 KiB MP3 chunks before a client counts as dead
MAX_HEADER_BYTES = 16384

log = logging.getLogger("sonospulse.muxer")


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
    def __init__(self) -> None:
        self.clients: set[Client] = set()
        self.burst: collections.deque[bytes] = collections.deque()
        self.burst_bytes = 0
        self.burst_limit = int(BITRATE_K * 1000 / 8 * BURST_SECONDS)
        self.bytes_out = 0

    def publish(self, chunk: bytes) -> None:
        self.burst.append(chunk)
        self.burst_bytes += len(chunk)
        while self.burst_bytes > self.burst_limit and len(self.burst) > 1:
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

    def subscribe(self, peer: str) -> Client:
        client = Client(peer)
        burst = b"".join(self.burst)
        # start the burst on an MPEG-1 Layer III frame sync so the decoder locks immediately
        idx = -1
        for sync in (b"\xff\xfb", b"\xff\xfa"):
            pos = burst.find(sync)
            if pos != -1 and (idx == -1 or pos < idx):
                idx = pos
        if idx >= 0:
            burst = burst[idx:]
            for i in range(0, len(burst), 4096):
                client.queue.put_nowait(burst[i:i + 4096])
        self.clients.add(client)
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


# --------------------------------------------------------------------------- muxer
class Muxer:
    def __init__(self, bitrate_k: int, fifos: dict[str, str]) -> None:
        self.sources = {name: FifoSource(name, path) for name, path in fifos.items()}
        self.broadcaster = Broadcaster()
        self.encoder = Encoder(self.broadcaster, bitrate_k)
        self.active: str | None = None
        self.playing = False
        self.underruns = 0
        self.ticks = 0
        self.started = time.time()
        self.late_resyncs = 0

    def set_state(self, source: str | None, playing: bool) -> None:
        if source is not None and source not in self.sources:
            raise ValueError(f"unknown source {source}")
        if (source, playing) != (self.active, self.playing):
            log.info("muxer state: source=%s playing=%s", source, playing)
        self.active, self.playing = source, playing

    def produce(self, now: float) -> bytes:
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
            "active": self.active,
            "playing": self.playing,
            "clients": [{"peer": c.peer, "since": c.since} for c in self.broadcaster.clients],
            "encoder_running": bool(self.encoder.proc and self.encoder.proc.returncode is None),
            "encoder_restarts": self.encoder.restarts,
            "underruns": self.underruns,
            "late_resyncs": self.late_resyncs,
            "bytes_out": self.broadcaster.bytes_out,
            "uptime": round(time.time() - self.started, 1),
            "bitrate_k": self.encoder.bitrate_k,
        }


# --------------------------------------------------------------------------- HTTP
class HttpServer:
    def __init__(self, muxer: Muxer, stream_path: str) -> None:
        self.muxer = muxer
        self.stream_path = stream_path

    @staticmethod
    def _is_local(peer: str) -> bool:
        return peer in ("127.0.0.1", "::1", "::ffff:127.0.0.1")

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
        path = target.split("?", 1)[0]

        if path in (self.stream_path, "/stream", "/spotify.mp3", "/youtube.mp3") and method in ("GET", "HEAD"):
            await self._stream(writer, peer, method == "HEAD")
            return
        if path == "/status" and method == "GET":
            await self._json(writer, 200, self.muxer.status())
            return
        if path in ("/control", "/flush") and method == "POST":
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
                    self.muxer.set_state(payload.get("source"), bool(payload.get("playing")))
                    await self._json(writer, 200, self.muxer.status())
                else:
                    src = self.muxer.sources[payload["source"]]
                    dropped = src.flush(float(payload.get("window_ms", 150)) / 1000.0)
                    await self._json(writer, 200, {"dropped": dropped})
            except (KeyError, ValueError, TypeError) as exc:
                await self._json(writer, 400, {"error": str(exc)})
            return
        await self._respond(writer, 404, b"not found")

    async def _stream(self, writer: asyncio.StreamWriter, peer: str, head_only: bool) -> None:
        hdr = (
            "HTTP/1.0 200 OK\r\n"
            "Content-Type: audio/mpeg\r\n"
            "Cache-Control: no-cache, no-store\r\n"
            "Pragma: no-cache\r\n"
            "Connection: close\r\n"
            "Accept-Ranges: none\r\n"
            "icy-name: SonosPulse\r\n"
            f"icy-br: {self.muxer.encoder.bitrate_k}\r\n"
            "icy-pub: 0\r\n"
            "icy-metaint: 0\r\n"
            "\r\n"
        )
        writer.write(hdr.encode("latin-1"))
        if head_only:
            await self._close(writer)
            return
        sock = writer.get_extra_info("socket")
        if sock is not None:
            import socket as _s
            with contextlib.suppress(OSError):
                sock.setsockopt(_s.IPPROTO_TCP, _s.TCP_NODELAY, 1)
        client = self.muxer.broadcaster.subscribe(peer)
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
            self.muxer.broadcaster.unsubscribe(client)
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
    fifos = {"spotify": args.fifo_spotify, "youtube": args.fifo_youtube}
    muxer = Muxer(args.bitrate, fifos)
    for src in muxer.sources.values():
        src.open()
    await muxer.encoder.start()
    server = HttpServer(muxer, args.path)
    srv = await asyncio.start_server(server.handle, host=args.host, port=args.port, reuse_address=True)
    log.info("streaming on http://%s:%d%s", args.host, args.port, args.path)

    stop = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGTERM, signal.SIGINT):
        loop.add_signal_handler(sig, stop.set)

    clock = asyncio.create_task(muxer.clock())
    async with srv:
        await stop.wait()
    clock.cancel()
    await muxer.encoder.stop()
    log.info("muxer stopped")


def main() -> None:
    p = argparse.ArgumentParser(description="SonosPulse PCM->MP3 muxer")
    p.add_argument("--host", default="0.0.0.0")
    p.add_argument("--port", type=int, default=8090)
    p.add_argument("--path", default="/stream.mp3")
    p.add_argument("--bitrate", type=int, default=BITRATE_K)
    p.add_argument("--fifo-spotify", default="/tmp/fifo_spotify")
    p.add_argument("--fifo-youtube", default="/tmp/fifo_youtube")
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
