// 2.6.2: what really plays in a group.
// While SonosPulse plays Spotify/YouTube, the speakers play our MP3 stream – and keep "playing"
// it (silence) when the music is paused. Sonos then reports PLAYING with the title "SonosPulse".
// For that group the dashboard's own now-playing is the truth: title, cover and play/pause.
export function isStreamGroup(g, state) {
  const on = state?.server?.streaming_on;
  if (on && (g.id === on || g.members?.includes(on))) return true;
  return g.track?.title === 'SonosPulse' || /stream\.mp3|\/zone\//.test(g.uri || '');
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
  return {
    playing: g.transport === 'PLAYING',
    paused: g.transport === 'PAUSED_PLAYBACK' && Boolean(t.title),
    title: t.title || '',
    artist: t.artist || '',
    cover: t.cover || '',
  };
}
