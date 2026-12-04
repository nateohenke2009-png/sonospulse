// 2.19: one search over Spotify, YouTube Music and the Sonos favourites – sorted by WHAT it is
// (songs, artists, albums, playlists), the same song from two services shown once, and a top hit.

/** lower case, no accents, no "(feat. …)" / "- Remastered 2022", no punctuation */
export function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/\s[-–]\s.*$/, '')
    .replace(/[([].*?[)\]]/g, ' ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const KIND_OF = { track: 'song', song: 'song', artist: 'artist', album: 'album', playlist: 'playlist', favorite: 'favorite' };
export const kindOf = (it) => KIND_OF[it?.kind] ?? 'other';

const firstArtist = (it) => norm(String(it.subtitle ?? '').split(/,|&| feat\. | x /i)[0]);

function score(it, qn, words, pos) {
  const t = norm(it.title);
  const all = `${t} ${norm(it.subtitle)}`;
  let s;
  if (t === qn) s = 100;
  else if (t.startsWith(qn)) s = 78;
  else if (t.includes(qn)) s = 60;
  else s = 45 * (words.filter((w) => all.includes(w)).length / Math.max(words.length, 1));
  if (words.length > 1 && words.every((w) => all.includes(w))) s += 18; // "danger dan keine angst"
  const k = kindOf(it);
  if (k === 'artist' && t === qn) s += 30; // asked for a name → the artist first
  if (k === 'favorite') s += 8; // own favourites
  if (it.top) s += 12;
  if (it.video === 'ugc') s -= 45; // someone's upload, not the real song
  else if (it.video === 'music') s -= 6;
  return s - pos * 1.2;
}

/**
 * sources: { spotify: [...]|null, youtube: [...]|null, favorites: [...] } → grouped results.
 * The same song on Spotify and YouTube becomes one row (Spotify plays: no expiring cookie), marked `also`.
 */
export function mergeResults(sources, q) {
  const qn = norm(q);
  const words = qn.split(' ').filter(Boolean);
  const groups = { song: [], artist: [], album: [], playlist: [], favorite: [] };
  const byKey = new Map();
  const order = ['spotify', 'youtube', 'favorites'];
  for (const src of order) {
    (sources[src] ?? []).forEach((it, i) => {
      const k = kindOf(it);
      if (!groups[k]) return;
      const sc = score(it, qn, words, i);
      const key = k === 'favorite' || k === 'playlist' ? `${k}|${it.service}|${it.id}`
        : k === 'artist' ? `artist|${norm(it.title)}`
          : `${k}|${norm(it.title)}|${firstArtist(it)}`;
      const had = byKey.get(key);
      if (had) {
        if (had.service !== it.service && !had.also?.includes(it.service)) had.also = [...(had.also ?? []), it.service];
        had._score = Math.max(had._score, sc);
        if (!had.cover && it.cover) had.cover = it.cover;
        if (!had.duration && it.duration) had.duration = it.duration;
        return;
      }
      const row = { ...it, _score: sc };
      byKey.set(key, row);
      groups[k].push(row);
    });
  }
  for (const k of Object.keys(groups)) groups[k].sort((a, b) => b._score - a._score);
  let top = null;
  for (const k of ['artist', 'song', 'album', 'playlist', 'favorite']) {
    const best = groups[k][0];
    if (best && (!top || best._score > top._score)) top = best;
  }
  if (top && top._score < 50) top = groups.song[0] ?? top; // nothing fits well → the first song
  return { top, ...groups };
}

// ------------------------------------------------------------------ recent searches (per device)
const RECENT = 'sonospulse.recent-searches';

export function recentSearches() {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function rememberSearch(q) {
  const v = String(q ?? '').trim();
  if (v.length < 2) return;
  const list = [v, ...recentSearches().filter((x) => x.toLowerCase() !== v.toLowerCase())].slice(0, 8);
  localStorage.setItem(RECENT, JSON.stringify(list));
}

export function forgetSearch(q) {
  const list = q == null ? [] : recentSearches().filter((x) => x !== q);
  localStorage.setItem(RECENT, JSON.stringify(list));
}

export const fmtDuration = (s) => (s ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : '');
