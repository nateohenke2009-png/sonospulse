// Preview server: serves the built page (or sits behind `vite dev`) with a pretend house behind it.
//   node mock/server.mjs --data C:/pfad/aufnahme --dist dist --port 8078 [--host 127.0.0.1,100.x.y.z]
// No request ever leaves this computer, no speaker is touched. No npm packages needed.
//   /ansehen     the same page in a phone, a tablet or the full window, with a switch for the scenes
//   /mock/<name>   musik · still · gruppe · lang · leer · laden · fehler · offline · party · sleep · suche-lautsprecher
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { World } from './world.mjs';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const DATA = arg('data', process.env.MOCK_DATA ?? 'mock-data');
const DIST = arg('dist', 'dist');
const PORT = Number(arg('port', 8078));
const HOSTS = arg('host', '127.0.0.1').split(',');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.woff2': 'font/woff2', '.json': 'application/json' };

const data = JSON.parse(readFileSync(join(DATA, 'api.json'), 'utf8'));
const HERE = import.meta.dirname;
const VERSION = readFileSync(join(HERE, '../../config.yaml'), 'utf8').match(/^version: "(.+)"/m)?.[1];
if (data.state) data.state.version = VERSION;
if (data['update-check']) Object.assign(data['update-check'], { current: VERSION, latest: VERSION, update: null });
const sockets = new Set();
let queued = null;
const world = new World(data, () => { clearTimeout(queued); queued = setTimeout(() => push(), 15); });
world.origin = `http://localhost:${PORT}`;
const push = () => { const text = JSON.stringify({ type: 'state', data: world.snapshot() }); for (const ws of sockets) ws.send(text); };
setInterval(() => { if (sockets.size && Object.values(world.players).some((p) => p.playing)) push(); }, 5000);

const sniff = (b) => (b[0] === 0x89 ? 'image/png' : b[0] === 0xff ? 'image/jpeg' : b.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : b.subarray(0, 3).toString() === 'GIF' ? 'image/gif' : 'image/svg+xml');
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function handle(req, res) {
  const url = new URL(req.url, 'http://x');
  const send = (code, body, type = 'application/json', extra = {}) => { res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', ...extra }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
  if (url.pathname.startsWith('/mock/')) {
    const name = url.pathname.slice(6);
    if (name === 'flags') Object.assign(world.flags, Object.fromEntries([...url.searchParams].map(([k, v]) => [k, Number(v) || v === 'true'])));
    else {
      world.reset(name);
      if (url.searchParams.has('spotify')) world.spotify = true;
      if (world.flags.offline) for (const ws of [...sockets]) ws.close();
    }
    push();
    return send(200, { ok: true, scene: world.name });
  }
  if (url.pathname.startsWith('/api/')) {
    const path = url.pathname.slice(5);
    if (path === 'art') {
      const f = join(DATA, 'art', createHash('md5').update(url.searchParams.get('url') ?? '').digest('hex'));
      if (world.flags.delay) await wait(world.flags.delay);
      if (!existsSync(f)) return send(404, { error: 'kein Bild' });
      const b = readFileSync(f);
      return send(200, b, sniff(b), { 'cache-control': 'max-age=3600' });
    }
    if (path.startsWith('house/img/')) {
      const f = join(DATA, `house-${path.slice(10).replace(/[^\w.-]/g, '')}`);
      if (!existsSync(f)) return send(404, { error: 'kein Bild' });
      return send(200, readFileSync(f), 'image/png');
    }
    let raw = '';
    for await (const c of req) raw += c;
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch { /* a picture upload */ }
    if (world.flags.offline) return send(503, { error: 'Server startet neu' });
    if (world.flags.delay && path !== 'state') await wait(world.flags.delay);
    try {
      const [code, out] = world.rest(req.method, decodeURI(path), url.search.slice(1), body);
      return send(code, out);
    } catch (e) { return send(400, { error: e.message }); }
  }
  if (url.pathname === '/ansehen') return send(200, readFileSync(join(HERE, 'ansehen.html')), TYPES['.html']);
  if (url.pathname === '/mock-font.woff2') return send(200, readFileSync(join(HERE, '../src/fonts/schibsted-grotesk-latin-wght-normal.woff2')), TYPES['.woff2']);
  let file = normalize(join(DIST, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!file.startsWith(normalize(DIST)) || !existsSync(file) || !statSync(file).isFile()) file = join(DIST, 'index.html');
  return send(200, readFileSync(file), TYPES[extname(file)] ?? 'application/octet-stream');
}

// ---------------------------------------------------------------- a tiny WebSocket (text frames only)
function upgrade(req, sock) {
  if (!req.url.startsWith('/ws') || world.flags.offline) { sock.destroy(); return; }
  const key = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  sock.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
  const ws = {
    send(text) {
      const p = Buffer.from(text);
      const h = p.length < 126 ? Buffer.from([0x81, p.length])
        : p.length < 65536 ? Buffer.from([0x81, 126, p.length >> 8, p.length & 255])
          : (() => { const b = Buffer.alloc(10); b[0] = 0x81; b[1] = 127; b.writeBigUInt64BE(BigInt(p.length), 2); return b; })();
      if (!sock.destroyed) sock.write(Buffer.concat([h, p]));
    },
    close() { sockets.delete(ws); sock.destroy(); },
  };
  sockets.add(ws);
  let buf = Buffer.alloc(0);
  sock.on('data', (d) => {
    buf = Buffer.concat([buf, d]);
    while (buf.length >= 6) {
      let len = buf[1] & 127;
      let o = 2;
      if (len === 126) { len = buf.readUInt16BE(2); o = 4; } else if (len === 127) { len = Number(buf.readBigUInt64BE(2)); o = 10; }
      if (buf.length < o + 4 + len) return;
      const mask = buf.subarray(o, o + 4);
      const p = Buffer.from(buf.subarray(o + 4, o + 4 + len)).map((b, i) => b ^ mask[i % 4]);
      const op = buf[0] & 15;
      buf = buf.subarray(o + 4 + len);
      if (op === 8) { ws.close(); return; }
      if (op !== 1) continue;
      const m = JSON.parse(p.toString());
      if (m.type !== 'command') continue;
      try { ws.send(JSON.stringify({ type: 'ack', id: m.id, ok: true, result: world.command(m.action, m.args) })); } catch (e) { ws.send(JSON.stringify({ type: 'ack', id: m.id, ok: false, error: e.message })); }
    }
  });
  sock.on('close', () => sockets.delete(ws));
  sock.on('error', () => sockets.delete(ws));
  ws.send(JSON.stringify({ type: 'state', data: world.snapshot() }));
}

for (const host of HOSTS) {
  const srv = createServer((q, r) => { handle(q, r).catch((e) => { r.writeHead(500); r.end(String(e)); }); });
  srv.on('upgrade', upgrade);
  srv.on('error', (e) => console.log(`${host}: ${e.message}`));
  srv.listen(PORT, host, () => console.log(`Vorschau: http://${host}:${PORT}`));
}
