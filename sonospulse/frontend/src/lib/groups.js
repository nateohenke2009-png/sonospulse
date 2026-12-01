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

/** {playing, paused, title, artist, cover} for a group card / picker / house marker. */
export function groupNow(g, state) {
  if (!g) return { playing: false, paused: false, title: '', artist: '', cover: '' };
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
