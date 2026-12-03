// 2.6.2: what really plays in a group.
// While SonosPulse plays Spotify/YouTube, the speakers play our MP3 stream – and keep "playing"
// it (silence) when the music is paused. Sonos then reports PLAYING with the title "SonosPulse".
// For that group the dashboard's own now-playing is the truth: title, cover and play/pause.
//
// 2.7.1: only the group the stream currently runs on (server.streaming_on) is that group. Other
// groups may still carry an old "SonosPulse" title from earlier – they are idle, not "playing".
const STREAM_TITLE = 'SonosPulse';

export function isStreamGroup(g, state) {
  const on = state?.server?.streaming_on;
  return Boolean(on && (g.id === on || g.members?.includes(on)));
}

/** 2.16: order for room lists – playing first, then A–Z. `info(x)` returns {name, playing}. */
export function byPlaying(items, info) {
  const rows = items.map((x) => ({ x, ...info(x) }));
  rows.sort((a, b) => b.playing - a.playing || (a.name ?? '').localeCompare(b.name ?? '', 'de'));
  return rows.map((r) => r.x);
}

/** Groups in that order. */
export function sortGroups(groups, state) {
  return byPlaying(groups, (g) => ({ name: g.name, playing: groupNow(g, state).playing }));
}

/** {playing, paused, title, artist, cover} for a group card / picker / house marker. */
export function groupNow(g, state) {
  if (!g) return { playing: false, paused: false, title: '', artist: '', cover: '' };
  // 2.12: groups fed by SonosPulse (default device or a room's own player) – the server says what plays there
  const view = state?.views?.[g.id];
  if (view?.player && view.now_playing) {
    const np = view.now_playing;
    const title = np.title || '';
    return {
      playing: Boolean(np.playing && title),
      paused: Boolean(!np.playing && title),
      title,
      artist: np.artist || '',
      cover: np.cover || '',
    };
  }
  if (!g.zoneName && isStreamGroup(g, state)) {
    const np = state?.now_playing ?? {};
    const ours = ['spotify', 'youtube'].includes(state?.source) && np.title;
    return {
      playing: Boolean(ours && np.playing),
      paused: Boolean(ours && !np.playing),
      title: ours ? np.title : '',
      artist: ours ? np.artist || '' : '',
      cover: ours ? np.cover || '' : '',
    };
  }
  const t = g.track ?? {};
  const stale = t.title === STREAM_TITLE; // our stream, but not running here any more
  const title = stale ? '' : t.title || '';
  return {
    playing: g.transport === 'PLAYING' && !stale,
    paused: g.transport === 'PAUSED_PLAYBACK' && Boolean(title),
    title,
    artist: stale ? '' : t.artist || '',
    cover: stale ? '' : t.cover || '',
  };
}
