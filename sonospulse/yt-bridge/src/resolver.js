// yt-dlp wrapper: one call returns metadata AND the direct best-audio URL.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config, log } from './config.js';

const execFileP = promisify(execFile);
const CACHE_TTL_MS = 30 * 60 * 1000; // googlevideo URLs live ~6 h; keep it short and safe
const cache = new Map();

function pickCover(info) {
  const thumbs = Array.isArray(info.thumbnails) ? info.thumbnails : [];
  // YT Music tracks often carry square album art – prefer the largest square one
  const square = thumbs
    .filter((t) => t.width && t.height && Math.abs(t.width - t.height) <= 2)
    .sort((a, b) => b.width - a.width)[0];
  return square?.url || info.thumbnail || thumbs.at(-1)?.url || '';
}

export async function resolveVideo(videoId, client, { fresh = false } = {}) {
  if (!/^[\w-]{6,20}$/.test(videoId)) throw new Error(`invalid video id ${videoId}`);
  const key = `${client}:${videoId}`;
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.info;

  const url = client === 'YTMUSIC'
    ? `https://music.youtube.com/watch?v=${videoId}`
    : `https://www.youtube.com/watch?v=${videoId}`;
  const args = [
    '-J', '--no-playlist', '--no-warnings', '--no-progress',
    '-f', 'bestaudio[acodec=opus]/bestaudio[ext=m4a]/bestaudio/best',
    // YouTube needs a JS runtime for the n/sig challenges; node is already in the image
    '--no-js-runtimes', '--js-runtimes', 'node',
    '--socket-timeout', '15',
  ];
  // 2.23: normal YouTube shows auto-translated (English) titles otherwise – stories keep their German name
  if (client !== 'YTMUSIC') args.push('--extractor-args', 'youtube:lang=de');
  if (config.cookies) args.push('--cookies', config.cookies);
  args.push('--', url);

  const started = Date.now();
  let stdout;
  try {
    ({ stdout } = await execFileP('yt-dlp', args, { maxBuffer: 64 * 1024 * 1024, timeout: 90_000 }));
  } catch (err) {
    const msg = (err.stderr || err.message || '').toString().trim().split('\n').slice(-3).join(' | ');
    throw new Error(`yt-dlp failed: ${msg}`);
  }
  const info = JSON.parse(stdout);
  let fmt = info;
  if (!info.url && Array.isArray(info.requested_formats)) {
    fmt = info.requested_formats.find((f) => f.acodec && f.acodec !== 'none') ?? info.requested_formats[0];
  }
  if (!fmt?.url) throw new Error('yt-dlp returned no stream URL');

  const result = {
    videoId,
    client,
    url: fmt.url,
    headers: fmt.http_headers || info.http_headers || {},
    duration: Number(info.duration) || 0,
    title: info.track || info.title || '',
    artist: info.artist || (Array.isArray(info.artists) ? info.artists.join(', ') : '')
      || info.creator || info.uploader || info.channel || '',
    album: info.album || '',
    cover: pickCover(info),
  };
  log.info(`resolved ${videoId} in ${Date.now() - started} ms: ${result.artist} – ${result.title}`);
  cache.set(key, { at: Date.now(), info: result });
  if (cache.size > 50) cache.delete(cache.keys().next().value);
  return result;
}

export function forget(videoId, client) {
  cache.delete(`${client}:${videoId}`);
}
