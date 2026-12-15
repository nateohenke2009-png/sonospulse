// SonosPulse YouTube / YouTube Music cast bridge – one process, one cast receiver per zone.
//
//  phone (YouTube / YT Music app) ──DIAL/SSDP + Lounge──> yt-cast-receiver ──> SonosPulsePlayer
//        yt-dlp (best audio URL) ──> ffmpeg ──PCM──> zone FIFO ──> muxer ──> Sonos
//
//  * "default" zone = the 1.x receiver (device_name, DIAL port 8099, /tmp/fifo_youtube)
//  * extra zones (one per room / Verbund / scene) are added at runtime by the backend:
//      POST /zones {id, name, dialPort, fifo}      POST /zones/<id>/remove
//      GET  /zones/<id>/status                     POST /zones/<id>/control/<action>
//  * events  -> POST <backend>/internal/youtube {zone, event, status}  (fire-and-forget)
//  * legacy routes /status and /control/<action> address the default zone
//  * 2.29.3: a cast receiver that cannot reach YouTube (e.g. YouTube changes its API) no longer takes the
//    zone or the whole bridge down: playback from SonosPulse itself keeps working, status() reports
//    cast:false and the receiver retries in the background (30 s, 1, 2, 5 min, then every 5 min).
import http from 'node:http';
import path from 'node:path';
import YouTubeCastReceiver, * as ytcr from 'yt-cast-receiver';
import { config, log } from './config.js';
import { JsonFileDataStore } from './datastore.js';
import { SonosPulsePlayer } from './player.js';
import { resolveVideo } from './resolver.js';

const zones = new Map();

// ------------------------------------------------------------------ backend notify
let notifyChain = Promise.resolve();
function post(body) {
  // serialised but never awaited by callers -> no deadlock with backend -> bridge commands
  notifyChain = notifyChain
    .then(() => fetch(config.backendUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(3000),
    }))
    .catch((err) => log.debug('backend notify failed:', err.message));
}

function logLevel() {
  const levels = ytcr.Constants?.LOG_LEVELS;
  const want = { debug: 'DEBUG', info: 'INFO', warning: 'WARN', warn: 'WARN', error: 'ERROR' }[config.logLevel] || 'INFO';
  return levels?.[want] ?? want.toLowerCase();
}

function senderName(sender) {
  return sender?.name || sender?.user?.name || sender?.device?.name || 'Gerät';
}

// 2.29.3: pause before the next attempt to start a cast receiver (the last value repeats)
const CAST_RETRY_MS = [30_000, 60_000, 120_000, 300_000];

function shortError(err) {
  // yt-cast-receiver wraps its errors (AppError -> SessionError -> ...): the innermost one says what happened
  let e = err;
  for (let i = 0; i < 10 && e?.cause; i += 1) e = e.cause;
  return String(e?.message ?? e ?? 'unbekannter Fehler').trim().slice(0, 200);
}

// ------------------------------------------------------------------ one cast receiver
class CastZone {
  constructor({ id, name, dialPort, fifo, dataDir, pairing = false }) {
    this.id = id;
    this.name = name;
    this.dialPort = dialPort;
    this.pairing = pairing;
    this.dataDir = dataDir;
    this.senders = new Map();
    this.pairingCode = null;
    this.pairingService = null;
    this.receiver = null;
    // 2.29.3: phone casting can be down while dashboard playback (this.player) keeps working
    this.cast = { ok: false, error: null, attempts: 0 };
    this.castGen = 0; // events of an older receiver are ignored
    this.retryTimer = null;
    this.stopped = false;
    this.player = new SonosPulsePlayer((event) => this.notify(event), { fifo, zone: id });
    this.direct = null; // {list, index, client} when started from the dashboard (2.1)
    this.player.directNext = () => this.directStep(1);
    // 2.2.3: playback started from the dashboard never goes through yt-cast-receiver's Player
    // state machine (built for phones): its status drifted from ours (pause -> 409) and at the
    // end it fell back to its own old queue/autoplay (old song came back, endless replays).
    const p = this.player;
    const dash = () => p.dashboard;
    this.actions = {
      play: async () => (p.state === 'paused' ? (dash() ? p.doResume() : p.resume()) : true),
      resume: async () => (dash() ? (p.state === 'paused' ? p.doResume() : true) : p.resume()),
      pause: async () => {
        if (!dash()) return ['playing', 'loading'].includes(p.state) ? p.pause() : true;
        if (p.state === 'loading') return p.doStop(); // cancel a song that is still being resolved
        return p.state === 'playing' ? p.doPause() : true;
      },
      playpause: async () => (p.state === 'playing' ? this.actions.pause() : this.actions.play()),
      next: async () => (this.direct ? this.directStep(1) : (dash() ? false : p.next())),
      previous: async () => (this.direct ? this.directStep(-1) : (dash() ? false : p.previous())),
      stop: async () => (dash() ? p.doStop() : p.stop()),
      seek: async (body) => (dash() ? p.doSeek(Number(body?.position) || 0) : p.seek(Number(body?.position) || 0)),
      direct: async (body) => this.playDirect(body?.videos, body?.client, body?.position),
      // resolve the next queue song early (yt-dlp takes a few seconds) -> short gap between songs
      prefetch: async (body) => {
        if (/^[\w-]{6,20}$/.test(body?.videoId || '')) {
          // 2.23: normal YouTube videos resolve with the "YT" client (other cache key)
          const c = body.client === 'YT' ? 'YT' : 'YTMUSIC';
          resolveVideo(body.videoId, c).catch((err) => log.debug('prefetch failed:', err.message));
        }
        return true;
      },
    };
  }

  /** Play a list of video ids without a phone (dashboard / tablet). */
  async playDirect(videos, client, position = 0) {
    const list = (Array.isArray(videos) ? videos : []).filter((v) => /^[\w-]{6,20}$/.test(v));
    if (!list.length) throw new Error('no valid video ids');
    const clients = ytcr.Constants?.CLIENTS ?? {};
    this.direct = { list, index: 0, client: (client === 'YT' ? clients.YT : clients.YTMUSIC) ?? client ?? 'YTMUSIC' };
    log.info(`[${this.id}] direct playback: ${list.length} track(s)`);
    this.player.dashboard = true;
    // 2.23: a story continues where it stopped (seconds)
    return this.player.doPlay({ id: list[0], client: this.direct.client }, Math.max(0, Number(position) || 0));
  }

  async directStep(delta) {
    const d = this.direct;
    if (!d) return false;
    const i = d.index + delta;
    if (i < 0 || i >= d.list.length) {
      // end of a dashboard-started list: SonosPulse's own queue decides what comes next
      if (delta > 0) this.direct = null;
      return false;
    }
    d.index = i;
    await this.player.doPlay({ id: d.list[i], client: d.client }, 0);
    return true;
  }

  status() {
    return {
      online: true,
      zone: this.id,
      ...this.player.status(),
      senders: [...this.senders.values()],
      pairingCode: this.pairingCode,
      deviceName: this.name,
      cast: this.cast.ok,
      castError: this.cast.ok ? null : this.cast.error,
    };
  }

  notify(event) {
    post({ zone: this.id, event, status: this.status() });
  }

  /** Start the cast receiver. Never fails because of YouTube: the zone plays from the dashboard either way. */
  async start() {
    await this.startCast();
  }

  /** A fresh receiver for every attempt (like the old whole-bridge restart): no state left over from a failed one. */
  buildReceiver(gen) {
    const receiver = new YouTubeCastReceiver(this.player, {
      device: { name: this.name, screenName: this.name, brand: 'SonosPulse', model: 'Sonos S1 Bridge' },
      dial: { port: this.dialPort },
      dataStore: new JsonFileDataStore(this.dataDir), // keeps screen id + secret: paired phones stay paired
      logLevel: logLevel(),
    });
    const current = () => gen === this.castGen;
    receiver.on('senderConnect', (sender) => {
      if (!current()) return;
      const n = senderName(sender);
      this.senders.set(sender?.id ?? n, n);
      this.direct = null; // a phone takes over – its queue wins
      this.player.dashboard = false;
      log.info(`[${this.id}] sender connected: ${n}`);
      this.notify('senderConnect');
    });
    receiver.on('senderDisconnect', (sender, implicit) => {
      if (!current()) return;
      this.senders.delete(sender?.id ?? senderName(sender));
      log.info(`[${this.id}] sender disconnected: ${senderName(sender)}${implicit ? ' (implicit)' : ''}`);
      this.notify('senderDisconnect');
    });
    receiver.on('error', (err) => log.error(`[${this.id}] receiver error:`, err?.message ?? err));
    receiver.on('terminate', (err) => {
      // 2.29.3: only phone casting is gone (this used to end the whole bridge = no YouTube from
      // SonosPulse either, "All connection attempts failed") – try again later
      if (!current()) return;
      receiver.spTerminated = err ?? new Error('receiver terminated');
      log.error(`[${this.id}] receiver terminated:`, shortError(err));
      if (!this.cast.ok) return; // still starting: startCast() sees the flag and counts it as a failed attempt
      this.castDown(err);
      this.scheduleCastRetry();
    });
    return receiver;
  }

  async startCast() {
    this.retryTimer = null;
    if (this.stopped) return;
    const gen = ++this.castGen;
    const old = this.receiver;
    if (old) {
      try { await old.stop(); } catch { /* not running */ }
    }
    const receiver = this.buildReceiver(gen);
    this.receiver = receiver;
    let failure = null;
    try {
      await receiver.start();
      // yt-cast-receiver can lose its YouTube session while start() is still running and then
      // report "started" anyway – that is a failed attempt, too
      if (receiver.spTerminated) failure = receiver.spTerminated;
    } catch (err) {
      failure = err;
    }
    if (gen !== this.castGen) return; // a newer attempt took over
    if (this.stopped || failure) {
      try { await receiver.stop(); } catch { /* not running */ }
    }
    if (this.stopped) return; // the zone was removed meanwhile
    if (failure) {
      this.cast.attempts += 1;
      this.castDown(failure);
      log.error(`[${this.id}] cast receiver could not start (attempt ${this.cast.attempts}): ${this.cast.error}`
        + ' – playback from SonosPulse still works');
      this.scheduleCastRetry();
      return;
    }
    const again = this.cast.attempts > 0;
    this.cast = { ok: true, error: null, attempts: 0 };
    log.info(`[${this.id}] cast receiver "${this.name}" listening (DIAL port ${this.dialPort})${again ? ' – casting works again' : ''}`);
    if (this.pairing) this.startPairingCodeService();
  }

  // no event to the backend on purpose: its 5 s status poll picks up `cast`, and an extra event
  // would run through the queue logic for nothing
  castDown(err) {
    this.cast.ok = false;
    this.cast.error = shortError(err);
    this.senders.clear();
    this.pairingCode = null;
  }

  scheduleCastRetry() {
    if (this.stopped || this.retryTimer) return;
    const i = Math.max(0, Math.min(this.cast.attempts, CAST_RETRY_MS.length) - 1);
    const wait = CAST_RETRY_MS[i];
    log.info(`[${this.id}] next cast receiver attempt in ${Math.round(wait / 1000)} s`);
    this.retryTimer = setTimeout(() => { void this.startCast(); }, wait);
  }

  startPairingCodeService() {
    if (typeof this.receiver.getPairingCodeRequestService !== 'function') {
      log.warn('this yt-cast-receiver version has no pairing-code service');
      return;
    }
    // 2.29.3: every new receiver has its own TV-code service – the old one is done
    const service = this.receiver.getPairingCodeRequestService();
    if (this.pairingService === service) {
      service.start();
      return;
    }
    try { this.pairingService?.stop(); } catch { /* ignore */ }
    this.pairingService = service;
    service.on('response', (code) => {
      const digits = String(code).replace(/\D/g, '');
      this.pairingCode = digits.length >= 9 ? digits.match(/.{1,3}/g).join(' ') : String(code);
      log.info(`TV code ("Mit TV-Code verknüpfen"): ${this.pairingCode}`);
      this.notify('pairing_code');
    });
    service.on('error', (err) => {
      log.warn('pairing code service error:', err?.message ?? err);
      this.pairingCode = null;
      this.notify('pairing_code');
      setTimeout(() => {
        // a newer receiver brings its own service; while casting is down startCast() takes care of it
        if (this.stopped || !this.cast.ok || this.pairingService !== service) return;
        try { service.start(); } catch (e) { log.warn('pairing code restart failed:', e.message); }
      }, 30_000);
    });
    service.start();
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    try { this.pairingService?.stop(); } catch { /* ignore */ }
    try { await this.player.pipeline.stop(); } catch { /* ignore */ }
    try { await this.receiver?.stop(); } catch { /* ignore */ }
  }
}

async function addZone(opts) {
  const existing = zones.get(opts.id);
  if (existing) {
    if (existing.name === opts.name && existing.dialPort === opts.dialPort) return existing;
    await existing.stop();
    zones.delete(opts.id);
  }
  const zone = new CastZone(opts);
  zones.set(opts.id, zone);
  try {
    await zone.start();
  } catch (err) {
    zones.delete(opts.id);
    throw err;
  }
  return zone;
}

// ------------------------------------------------------------------ control API (localhost)
function readJson(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 65536) req.destroy();
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); } catch { resolve({}); }
    });
  });
}

function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

async function runAction(res, zone, action, body) {
  if (!zone) return send(res, 404, { error: 'unknown zone' });
  if (!zone.actions[action]) return send(res, 404, { error: 'unknown action' });
  try {
    const ok = await zone.actions[action](body);
    return send(res, ok === false ? 409 : 200, { ok: ok !== false, status: zone.status() });
  } catch (err) {
    return send(res, 500, { ok: false, error: err.message });
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  let m;
  if (req.method === 'GET' && p === '/status') return send(res, 200, zones.get('default')?.status() ?? { online: false });
  if (req.method === 'GET' && p === '/zones') return send(res, 200, [...zones.values()].map((z) => z.status()));
  if (req.method === 'POST' && (m = p.match(/^\/control\/([a-z]+)$/))) {
    return runAction(res, zones.get('default'), m[1], await readJson(req));
  }
  if (req.method === 'POST' && p === '/zones') {
    const b = await readJson(req);
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(b.id || '') || !b.name || !b.dialPort || !b.fifo) {
      return send(res, 400, { error: 'id, name, dialPort, fifo required' });
    }
    try {
      const zone = await addZone({
        id: b.id, name: String(b.name).slice(0, 60), dialPort: Number(b.dialPort), fifo: b.fifo,
        dataDir: path.join(config.dataDir, 'zones', b.id),
      });
      return send(res, 200, zone.status());
    } catch (err) {
      return send(res, 500, { error: err.message });
    }
  }
  if (req.method === 'GET' && (m = p.match(/^\/zones\/([a-z0-9_-]+)\/status$/))) {
    const z = zones.get(m[1]);
    return z ? send(res, 200, z.status()) : send(res, 404, { error: 'unknown zone' });
  }
  if (req.method === 'POST' && (m = p.match(/^\/zones\/([a-z0-9_-]+)\/remove$/))) {
    const z = zones.get(m[1]);
    if (z && m[1] !== 'default') {
      zones.delete(m[1]);
      await z.stop();
    }
    return send(res, 200, { removed: Boolean(z) });
  }
  if (req.method === 'POST' && (m = p.match(/^\/zones\/([a-z0-9_-]+)\/control\/([a-z]+)$/))) {
    return runAction(res, zones.get(m[1]), m[2], await readJson(req));
  }
  return send(res, 404, { error: 'not found' });
});

// ------------------------------------------------------------------ lifecycle
async function shutdown(sig) {
  log.info(`${sig} – shutting down`);
  await Promise.allSettled([...zones.values()].map((z) => z.stop()));
  server.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => log.error('unhandled rejection:', err?.stack ?? err));

server.listen(config.controlPort, '127.0.0.1', () => {
  log.info(`control API on 127.0.0.1:${config.controlPort}`);
});
addZone({
  id: 'default', name: config.deviceName, dialPort: config.dialPort, fifo: config.fifo,
  dataDir: config.dataDir, pairing: true,
}).catch((err) => {
  // 2.29.3: YouTube problems no longer get here (the zone retries itself) – only a broken setup does
  log.error('failed to set up the default zone:', err?.stack ?? err);
  process.exit(1);
});
setInterval(() => {
  for (const z of zones.values()) if (z.player.state === 'playing') z.notify('position');
}, 15_000);
