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
    this.receiver = null;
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
    };
  }

  notify(event) {
    post({ zone: this.id, event, status: this.status() });
  }

  async start() {
    this.receiver = new YouTubeCastReceiver(this.player, {
      device: { name: this.name, screenName: this.name, brand: 'SonosPulse', model: 'Sonos S1 Bridge' },
      dial: { port: this.dialPort },
      dataStore: new JsonFileDataStore(this.dataDir),
      logLevel: logLevel(),
    });
    this.receiver.on('senderConnect', (sender) => {
      const n = senderName(sender);
      this.senders.set(sender?.id ?? n, n);
      this.direct = null; // a phone takes over – its queue wins
      this.player.dashboard = false;
      log.info(`[${this.id}] sender connected: ${n}`);
      this.notify('senderConnect');
    });
    this.receiver.on('senderDisconnect', (sender, implicit) => {
      this.senders.delete(sender?.id ?? senderName(sender));
      log.info(`[${this.id}] sender disconnected: ${senderName(sender)}${implicit ? ' (implicit)' : ''}`);
      this.notify('senderDisconnect');
    });
    this.receiver.on('error', (err) => log.error(`[${this.id}] receiver error:`, err?.message ?? err));
    this.receiver.on('terminate', (err) => {
      log.error(`[${this.id}] receiver terminated:`, err?.message ?? err);
      if (this.id === 'default') process.exit(1); // supervisor restarts the whole bridge
      zones.delete(this.id); // the backend re-adds missing zones within seconds
    });
    await this.receiver.start();
    log.info(`[${this.id}] cast receiver "${this.name}" listening (DIAL port ${this.dialPort})`);
    if (this.pairing) this.startPairingCodeService();
  }

  startPairingCodeService() {
    if (typeof this.receiver.getPairingCodeRequestService !== 'function') {
      log.warn('this yt-cast-receiver version has no pairing-code service');
      return;
    }
    const service = this.receiver.getPairingCodeRequestService();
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
        try { service.start(); } catch (e) { log.warn('pairing code restart failed:', e.message); }
      }, 30_000);
    });
    service.start();
  }

  async stop() {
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
  log.error('failed to start receiver:', err?.stack ?? err);
  process.exit(1);
});
setInterval(() => {
  for (const z of zones.values()) if (z.player.state === 'playing') z.notify('position');
}, 15_000);
