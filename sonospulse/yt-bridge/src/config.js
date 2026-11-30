export const config = {
  deviceName: process.env.YT_DEVICE_NAME || 'Wohnzimmer Sonos',
  dialPort: Number(process.env.YT_DIAL_PORT || 8099),
  controlPort: Number(process.env.YT_CONTROL_PORT || 8098),
  fifo: process.env.YT_FIFO || '/tmp/fifo_youtube',
  dataDir: process.env.YT_DATA_DIR || '/data/yt-cast',
  cookies: process.env.YT_COOKIES || '',
  backendUrl: process.env.YT_BACKEND_URL || 'http://127.0.0.1:8077/internal/youtube',
  muxerUrl: process.env.YT_MUXER_URL || 'http://127.0.0.1:8090',
  logLevel: (process.env.YT_LOG_LEVEL || 'info').toLowerCase(),
};

// PCM contract with the muxer: s16le, 44.1 kHz, stereo
export const PCM = { rate: 44100, channels: 2, bytesPerSecond: 44100 * 2 * 2 };
// Linux default pipe capacity – data already handed to the kernel but not yet played
export const FIFO_CAPACITY = 65536;

const LEVELS = { debug: 10, info: 20, warning: 30, warn: 30, error: 40 };
const threshold = LEVELS[config.logLevel] ?? 20;

function out(level, args) {
  if ((LEVELS[level] ?? 20) < threshold) return;
  const ts = new Date().toISOString().slice(11, 19);
  console.log(ts, level.toUpperCase().padEnd(7), ...args);
}

export const log = {
  debug: (...a) => out('debug', a),
  info: (...a) => out('info', a),
  warn: (...a) => out('warn', a),
  error: (...a) => out('error', a),
};
