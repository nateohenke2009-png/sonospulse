// ffmpeg (HTTP source -> raw PCM s16le/44.1k/stereo) -> non-blocking FIFO writer.
//
// * The muxer only reads the FIFO while YouTube is the active+playing source, so pausing
//   is pure back-pressure: ffmpeg blocks on stdout, nothing is killed, nothing hangs.
// * Seek / track change: the old ffmpeg is SIGKILLed, the socket destroyed and the muxer
//   told to flush the FIFO, so no stale audio of the previous track leaks through.
// * ffmpeg crashes (network, expired URL) are retried from the current position.
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import { config, FIFO_CAPACITY, log, PCM } from './config.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function openFifo(path) {
  for (let i = 0; i < 40; i += 1) {
    try {
      // O_NONBLOCK: never stalls the event loop; the muxer keeps the read side open (O_RDWR)
      return fs.openSync(path, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
    } catch (err) {
      if (!['ENXIO', 'ENOENT'].includes(err.code)) throw err;
      await sleep(250);
    }
  }
  throw new Error(`FIFO ${path} has no reader (is the muxer running?)`);
}

async function flushMuxer(zone) {
  try {
    await fetch(`${config.muxerUrl}/flush`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ zone, source: 'youtube', window_ms: 200 }),
      signal: AbortSignal.timeout(1500),
    });
  } catch (err) {
    log.warn('muxer flush failed:', err.message);
  }
}

export class AudioPipeline extends EventEmitter {
  constructor({ fifo = config.fifo, zone = 'default' } = {}) {
    super();
    this.fifo = fifo || config.fifo;
    this.zone = zone || 'default';
    this.gen = 0;
    this.cur = null;
    this.src = null;
    this.paused = false;
    this.retries = 0;
    this.lastPosition = 0;
  }

  get running() {
    return Boolean(this.cur && !this.cur.closed);
  }

  position() {
    const cur = this.cur;
    if (!cur) return this.lastPosition;
    const dispatched = Math.max(0, cur.sock.bytesWritten - cur.sock.writableLength - FIFO_CAPACITY);
    let pos = cur.offset + dispatched / PCM.bytesPerSecond;
    if (this.src?.duration) pos = Math.min(pos, this.src.duration);
    this.lastPosition = pos;
    return pos;
  }

  async start(src, offset = 0) {
    await this.stop();
    const gen = ++this.gen;
    this.src = src;
    this.retries = 0;
    this.lastPosition = offset;
    await this.#spawn(gen, offset);
  }

  async stop() {
    this.gen += 1;
    const cur = this.cur;
    this.cur = null;
    if (cur) this.#teardown(cur);
    await flushMuxer(this.zone);
  }

  #teardown(cur) {
    cur.killed = true;
    try { cur.ff.stdout.unpipe(cur.sock); } catch { /* ignore */ }
    try { cur.ff.kill('SIGKILL'); } catch { /* ignore */ }
    try { cur.sock.destroy(); } catch { /* ignore */ }
  }

  async #spawn(gen, offset) {
    const fd = await openFifo(this.fifo);
    if (gen !== this.gen) {
      fs.closeSync(fd);
      return;
    }
    const sock = new net.Socket({ fd, readable: false, writable: true });
    sock.on('error', (err) => {
      if (err.code !== 'EPIPE') log.warn('fifo socket error:', err.message);
    });

    const headers = Object.entries(this.src.headers || {})
      .map(([k, v]) => `${k}: ${v}\r\n`).join('');
    const args = [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      '-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_on_network_error', '1',
      '-reconnect_delay_max', '5', '-rw_timeout', '20000000',
      ...(headers ? ['-headers', headers] : []),
      ...(offset > 0 ? ['-ss', offset.toFixed(2)] : []),
      '-i', this.src.url,
      '-vn', '-acodec', 'pcm_s16le', '-f', 's16le',
      '-ar', String(PCM.rate), '-ac', String(PCM.channels),
      'pipe:1',
    ];
    const ff = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const cur = { gen, ff, sock, offset, killed: false, closed: false, stderr: '' };
    this.cur = cur;

    ff.stdout.pipe(sock, { end: false });
    ff.stderr.on('data', (d) => {
      cur.stderr = (cur.stderr + d.toString()).slice(-2000);
    });
    ff.on('error', (err) => {
      log.error('ffmpeg spawn error:', err.message);
    });
    ff.on('close', (code, signal) => {
      cur.closed = true;
      this.#onClose(cur, code, signal);
    });
    log.debug(`ffmpeg started (pid ${ff.pid}) at ${offset.toFixed(1)} s`);
  }

  #onClose(cur, code, signal) {
    if (cur.killed || cur.gen !== this.gen) return;
    const pos = this.position();
    const dur = this.src?.duration || 0;
    if (code === 0 || (dur && pos >= dur - 4)) {
      this.#waitDrainThenEnd(cur);
      return;
    }
    const why = (cur.stderr.trim().split('\n').pop() || `code ${code} signal ${signal}`).slice(0, 300);
    if (this.retries < 3) {
      this.retries += 1;
      log.warn(`ffmpeg died at ${pos.toFixed(1)} s (${why}) – retry ${this.retries}/3`);
      try { cur.sock.destroy(); } catch { /* ignore */ }
      const gen = cur.gen;
      setTimeout(() => {
        if (gen === this.gen) this.#spawn(gen, pos).catch((err) => this.emit('failed', err));
      }, 800 * this.retries);
      return;
    }
    this.emit('failed', new Error(why));
  }

  #waitDrainThenEnd(cur) {
    const fifoMs = Math.ceil((FIFO_CAPACITY / PCM.bytesPerSecond) * 1000) + 250;
    const check = () => {
      if (cur.gen !== this.gen) return;
      if (this.paused || cur.sock.writableLength > 0) {
        setTimeout(check, 200);
        return;
      }
      setTimeout(() => {
        if (cur.gen !== this.gen) return;
        try { cur.sock.destroy(); } catch { /* ignore */ }
        this.emit('ended');
      }, fifoMs);
    };
    check();
  }
}
