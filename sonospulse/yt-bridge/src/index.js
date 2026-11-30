// SonosPulse YouTube / YouTube Music cast bridge.
//
//  phone (YouTube / YT Music app) ──DIAL/SSDP + Lounge──> yt-cast-receiver ──> SonosPulsePlayer
//        yt-dlp (best audio URL) ──> ffmpeg ──PCM──> /tmp/fifo_youtube ──> muxer ──> Sonos
//
//  * events  -> POST http://127.0.0.1:8077/internal/youtube  (fire-and-forget)
//  * control <- http://127.0.0.1:8098/control/{play|pause|next|previous|seek|stop}
import http from 'node:http';
import YouTubeCastReceiver, * as ytcr from 'yt-cast-receiver';
import { config, log } from './config.js';
import { JsonFileDataStore } from './datastore.js';
import { SonosPulsePlayer } from './player.js';

const senders = new Map();
let pairingCode = null;
let receiver = null;

// ------------------------------------------------------------------ backend notify
let notifyChain = Promise.resolve();
function notify(event) {
  const body = JSON.stringify({ event, status: status() });
  // serialised but never awaited by callers -> no deadlock with backend -> bridge commands
  notifyChain = notifyChain
    .then(() => fetch(config.backendUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      signal: AbortSignal.timeout(3000),
    }))
    .catch((err) => log.debug('backend notify failed:', err.message));
}

const player = new SonosPulsePlayer(notify);

function status() {
  return {
    online: true,
    ...player.status(),
    senders: [...senders.values()],
    pairingCode,
    deviceName: config.deviceName,
  };
}

// ------------------------------------------------------------------ receiver
function logLevel() {
  const levels = ytcr.Constants?.LOG_LEVELS;
  const want = { debug: 'DEBUG', info: 'INFO', warning: 'WARN', warn: 'WARN', error: 'ERROR' }[config.logLevel] || 'INFO';
  return levels?.[want] ?? want.toLowerCase();
}

function senderName(sender) {
  return sender?.name || sender?.user?.name || sender?.device?.name || 'Gerät';
}

function startPairingCodeService() {
  if (typeof receiver.getPairingCodeRequestService !== 'function') {
    log.warn('this yt-cast-receiver version has no pairing-code service');
    return;
  }
  const service = receiver.getPairingCodeRequestService();
  service.on('response', (code) => {
    const digits = String(code).replace(/\D/g, '');
    pairingCode = digits.length >= 9 ? digits.match(/.{1,3}/g).join(' ') : String(code);
    log.info(`TV code ("Mit TV-Code verknüpfen"): ${pairingCode}`);
    notify('pairing_code');
  });
  service.on('error', (err) => {
    log.warn('pairing code service error:', err?.message ?? err);
    pairingCode = null;
    notify('pairing_code');
    setTimeout(() => {
      try { service.start(); } catch (e) { log.warn('pairing code restart failed:', e.message); }
    }, 30_000);
  });
  service.start();
}

async function startReceiver() {
  receiver = new YouTubeCastReceiver(player, {
    device: {
      name: config.deviceName,
      screenName: config.deviceName,
      brand: 'SonosPulse',
      model: 'Sonos S1 Bridge',
    },
    dial: { port: config.dialPort },
    dataStore: new JsonFileDataStore(config.dataDir),
    logLevel: logLevel(),
  });

  receiver.on('senderConnect', (sender) => {
    const name = senderName(sender);
    senders.set(sender?.id ?? name, name);
    log.info(`sender connected: ${name}`);
    notify('senderConnect');
  });
  receiver.on('senderDisconnect', (sender, implicit) => {
    senders.delete(sender?.id ?? senderName(sender));
    log.info(`sender disconnected: ${senderName(sender)}${implicit ? ' (implicit)' : ''}`);
    notify('senderDisconnect');
  });
  receiver.on('error', (err) => log.error('receiver error:', err?.message ?? err));
  receiver.on('terminate', (err) => {
    log.error('receiver terminated:', err?.message ?? err, '– exiting for supervisor restart');
    process.exit(1);
  });

  await receiver.start();
  log.info(`cast receiver "${config.deviceName}" listening (DIAL port ${config.dialPort})`);
  startPairingCodeService();
}

// ------------------------------------------------------------------ control API (localhost)
const actions = {
  play: async () => (player.state === 'paused' ? player.resume() : true),
  resume: async () => player.resume(),
  pause: async () => (player.state === 'playing' || player.state === 'loading' ? player.pause() : true),
  playpause: async () => (player.state === 'playing' ? player.pause() : player.resume()),
  next: async () => player.next(),
  previous: async () => player.previous(),
  stop: async () => player.stop(),
  seek: async (body) => player.seek(Number(body?.position) || 0),
};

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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'GET' && url.pathname === '/status') {
    send(res, 200, status());
    return;
  }
  const m = url.pathname.match(/^\/control\/([a-z]+)$/);
  if (req.method === 'POST' && m && actions[m[1]]) {
    const body = await readJson(req);
    try {
      const ok = await actions[m[1]](body);
      send(res, ok === false ? 409 : 200, { ok: ok !== false, status: status() });
    } catch (err) {
      send(res, 500, { ok: false, error: err.message });
    }
    return;
  }
  send(res, 404, { error: 'not found' });
});

// ------------------------------------------------------------------ lifecycle
async function shutdown(sig) {
  log.info(`${sig} – shutting down`);
  try { await player.pipeline.stop(); } catch { /* ignore */ }
  try { await receiver?.stop(); } catch { /* ignore */ }
  server.close();
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (err) => log.error('unhandled rejection:', err?.stack ?? err));

server.listen(config.controlPort, '127.0.0.1', () => {
  log.info(`control API on 127.0.0.1:${config.controlPort}`);
});
startReceiver().catch((err) => {
  log.error('failed to start receiver:', err?.stack ?? err);
  process.exit(1);
});
setInterval(() => { if (player.state === 'playing') notify('position'); }, 15_000);
