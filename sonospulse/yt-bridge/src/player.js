// yt-cast-receiver Player implementation: the "screen" the YouTube / YT Music app casts to.
import * as ytcr from 'yt-cast-receiver';
import { log } from './config.js';
import { AudioPipeline } from './pipeline.js';
import { forget, resolveVideo } from './resolver.js';

const { Player } = ytcr;

export function clientKey(video) {
  const c = video?.client;
  const key = typeof c === 'string' ? c : (c?.key ?? c?.name ?? '');
  return String(key).toUpperCase().includes('MUSIC') ? 'YTMUSIC' : 'YT';
}

export class SonosPulsePlayer extends Player {
  constructor(notify, { fifo, zone } = {}) {
    super();
    this.notify = notify;
    this.pipeline = new AudioPipeline({ fifo, zone });
    this.state = 'idle'; // idle | loading | playing | paused | stopped
    this.meta = null;
    this.source = null;
    this.volumeState = { level: 50, muted: false };
    this.playToken = 0;
    this.reResolved = false;
    this.dashboard = false; // true while the dashboard (not a phone) drives playback
    this.pipeline.on('ended', () => this.#onEnded());
    this.pipeline.on('failed', (err) => this.#onFailed(err));
  }

  status() {
    return {
      state: this.state,
      meta: this.meta,
      position: this.pipeline.position(),
      volume: this.volumeState,
      error: this.lastError || null,
    };
  }

  #setState(state, event = state) {
    this.state = state;
    this.notify(event);
  }

  // ---------------------------------------------------------------- Player API
  async doPlay(video, position) {
    const token = ++this.playToken;
    this.reResolved = false;
    this.lastError = null;
    await this.pipeline.stop();
    this.pipeline.paused = false;
    const client = clientKey(video);
    this.source = null;
    this.meta = {
      videoId: video.id, client, title: '', artist: '', album: '',
      cover: `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`, duration: 0,
    };
    this.#setState('loading');
    let info;
    try {
      info = await resolveVideo(video.id, client);
    } catch (err) {
      log.error(err.message);
      this.lastError = err.message.slice(0, 300);
      if (token === this.playToken) this.#setState('stopped', 'error');
      return false;
    }
    // superseded by a newer request: not an error (the newer one reports its own result)
    if (token !== this.playToken) return true;
    this.source = info;
    this.meta = {
      videoId: video.id, client, title: info.title, artist: info.artist, album: info.album,
      cover: info.cover || this.meta.cover, duration: info.duration,
    };
    this.notify('metadata');
    try {
      await this.pipeline.start(info, Number(position) || 0);
    } catch (err) {
      log.error('pipeline start failed:', err.message);
      this.lastError = err.message.slice(0, 300);
      this.#setState('stopped', 'error');
      return false;
    }
    this.#setState('playing');
    return true;
  }

  async doPause() {
    this.pipeline.paused = true;
    this.#setState('paused');
    return true;
  }

  async doResume() {
    this.pipeline.paused = false;
    if (this.source && !this.pipeline.running) {
      await this.pipeline.start(this.source, this.pipeline.position());
    }
    this.#setState('playing');
    return true;
  }

  async doStop() {
    this.playToken += 1;
    await this.pipeline.stop();
    this.pipeline.paused = false;
    this.#setState('stopped');
    return true;
  }

  async doSeek(position) {
    if (!this.source) return false;
    await this.pipeline.start(this.source, Math.max(0, Number(position) || 0));
    this.notify('seek');
    return true;
  }

  async doSetVolume(volume) {
    this.volumeState = { level: Number(volume?.level ?? this.volumeState.level), muted: Boolean(volume?.muted) };
    this.notify('volume');
    return true;
  }

  async doGetVolume() {
    return this.volumeState;
  }

  async doGetPosition() {
    return this.pipeline.position();
  }

  async doGetDuration() {
    return this.meta?.duration || 0;
  }

  // ---------------------------------------------------------------- internals
  async #onEnded() {
    log.info(`finished: ${this.meta?.title ?? '?'}`);
    const token = this.playToken;
    this.notify('ended');
    if (this.dashboard) {
      // started from the dashboard: SonosPulse's own queue decides what comes next.
      // Stop here – never resume the finished song or fall back to the receiver's old queue.
      try {
        if (this.directNext && (await this.directNext())) return;
      } catch (err) {
        log.warn('direct queue advance failed:', err.message);
      }
      if (token === this.playToken) {
        this.source = null;
        this.#setState('stopped');
      }
      return;
    }
    if (this.directNext) {
      try {
        if (await this.directNext()) return;
      } catch (err) {
        log.warn('direct queue advance failed:', err.message);
      }
    }
    try {
      // yt-cast-receiver does not detect the end of a video itself:
      // pause, then advance (queue or autoplay); stop if there is nothing left.
      await this.pause();
      const ok = await this.next();
      if (ok === false) await this.stop();
    } catch (err) {
      log.warn('advance after end failed:', err.message);
    }
  }

  async #onFailed(err) {
    log.error('playback failed:', err.message);
    // most common cause after a long pause: expired googlevideo URL -> resolve once more
    if (this.source && !this.reResolved) {
      this.reResolved = true;
      const pos = this.pipeline.position();
      try {
        forget(this.source.videoId, this.source.client);
        this.source = await resolveVideo(this.source.videoId, this.source.client, { fresh: true });
        await this.pipeline.start(this.source, pos);
        return;
      } catch (e) {
        log.error('re-resolve failed:', e.message);
      }
    }
    this.lastError = err.message.slice(0, 300);
    this.notify('error');
    if (this.dashboard) {
      // skip the broken song: the queue advances on "ended"; never use the receiver's queue
      const token = this.playToken;
      this.notify('ended');
      if (token === this.playToken) {
        this.source = null;
        this.#setState('stopped');
      }
      return;
    }
    try {
      await this.next();
    } catch {
      await this.stop().catch(() => {});
    }
  }
}
