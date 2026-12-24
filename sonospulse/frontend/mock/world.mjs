// A pretend SonosPulse: keeps the whole state in memory and answers every call of the frontend.
// Nothing here talks to a speaker. The recorded answers (`data`) live outside the repo, because they
// contain room names, listening history and profiles of a real household (see mock/server.mjs).

const EMPTY_NP = {
  source: null, source_label: '', title: '', artist: '', album: '', cover: '', duration: null,
  position: 0, position_ts: 0, playing: false, loading: false, can_seek: false, can_skip: false,
};
const LABEL = { youtube: 'YouTube Music', spotify: 'Spotify', sonos: 'Sonos', video: 'YouTube' };
const copy = (v) => JSON.parse(JSON.stringify(v));
const clamp = (v) => Math.max(0, Math.min(100, Math.round(v)));
let seq = 0;
const qid = () => `q${(seq += 1).toString(36)}`;

export class World {
  constructor(data, onChange = () => {}) {
    this.data = data;
    this.onChange = onChange;
    this.flags = { delay: 0, fail: false, offline: false };
    this.reset('musik');
  }

  // ------------------------------------------------------------------ scenarios
  reset(name) {
    const s = copy(this.data.state);
    this.s = s;
    this.name = name;
    this.sleep = [];
    this.players = {}; // coordinator uid -> { items, index, playing, pos, ts, repeat, shuffle }
    this.house = copy(this.data.house ?? { floors: [] });
    this.history = copy(this.data.history ?? []);
    this.party = { active: false };
    this.spotify = false;
    this.recentVideos = copy(this.data['video/me?user=nate'] ?? { user: 'nate', resume: [], saved: [], now: [] });
    this.links = [];
    this.tv = null; // a room whose TV plays
    s.party = { active: false };
    this.flags = { delay: 0, fail: false, offline: false };
    const uid = (n) => s.speakers.find((x) => x.name === n)?.uid;
    const vb = (n) => s.scenes.find((x) => x.name === n);
    // every room on its own, a Verbund joined
    const verbuende = s.scenes.filter((v) => v.verbund);
    const used = new Set(verbuende.flatMap((v) => v.members));
    this.groups = [
      ...verbuende.map((v) => ({ id: v.coordinator, members: [v.coordinator, ...v.members.filter((m) => m !== v.coordinator)] })),
      ...s.speakers.filter((x) => !used.has(x.uid)).map((x) => ({ id: x.uid, members: [x.uid] })),
    ];
    s.speakers.forEach((x, i) => { x.volume = [18, 12, 22, 20, 24, 24, 24, 28, 26, 28, 26, 25, 32][i] ?? 20; x.muted = false; });
    s.scenes.forEach((v) => { v.volume = this.avg(v.members); });
    const lib = this.library();
    const start = (coord, at, playing = true, pos = 0.36, n = 24) => {
      if (!coord || !lib.length) return;
      const items = Array.from({ length: Math.min(n, lib.length) }, (_, i) => ({ ...lib[(at + i) % lib.length], qid: qid() }));
      this.players[coord] = { items, index: 3, playing, pos: 0, ts: Date.now(), repeat: 'off', shuffle: false, source: 'youtube' };
      this.players[coord].pos = (items[3]?.duration ?? 200) * pos;
    };
    this.my = vb('Wohnzimmer')?.coordinator ?? this.groups[0]?.id;
    if (name === 'musik' || name === 'party' || name === 'sleep' || name === 'cast' || name === 'abbruch') {
      start(vb('Wohnzimmer')?.coordinator, 0);
      start(uid('Bad'), 40, true, 0.62);
      start(uid('Bedroom Dad'), 21, false, 0.2);
    }
    if (name === 'gruppe') {
      const g = this.groups.find((x) => x.id === this.my);
      for (const other of [vb('Küche')?.coordinator, uid('Dining Room'), uid('Living Room Blue')]) {
        const o = this.groups.find((x) => x.id === other);
        if (o && o !== g) { g.members.push(...o.members); this.groups = this.groups.filter((x) => x !== o); }
      }
      start(this.my, 6);
      start(uid('Bad'), 40, false, 0.5);
      const tv = uid('Media Room');
      if (tv) this.links = [{ guest: tv, host: this.my, group: this.my, rooms: [tv], status: 'playing', offset_ms: 100, ratio: 0.8 }];
    }
    if (name === 'fernseher' || name === 'fernseher-gruppe') {
      start(this.my, 6);
      this.tv = uid('Media Room');
      if (name === 'fernseher-gruppe') this.links = [{ guest: this.tv, host: this.my, group: this.my, rooms: [this.tv], status: 'tv', offset_ms: 0, ratio: 1 }];
    }
    if (name === 'lang') {
      start(this.my, 0);
      const it = this.players[this.my].items[3];
      it.title = 'Symphony No. 9 in D Minor, Op. 125 “Choral”: IV. Finale. Presto – Allegro assai (Remastered 2015)';
      it.subtitle = 'Berliner Philharmoniker, Herbert von Karajan, Wiener Singverein & Gundula Janowitz';
      it.cover = 'https://example.invalid/kaputt.jpg';
      it.duration = 1471;
      s.scenes[0].name = 'Wohnzimmer mit Essbereich und Wintergarten';
    }
    if (name === 'leer') {
      this.history = [];
      s.favorites = [];
      s.scenes = s.scenes.filter((v) => !v.verbund);
      this.groups = s.speakers.map((x) => ({ id: x.uid, members: [x.uid] }));
      this.house = { floors: [] };
    }
    if (name === 'suche-lautsprecher') { s.speakers = []; this.groups = []; }
    if (name === 'laden') this.flags.delay = 60000;
    if (name === 'fehler') { start(this.my, 0); this.flags.fail = true; }
    if (name === 'offline') { start(this.my, 0); this.flags.offline = true; }
    if (name === 'party') this.startParty({ uid: this.my, approve: true, max_wishes: 3 });
    this.problem = name === 'abbruch' ? { id: 'p1', text: '„Mein Heroin“ lässt sich nicht abspielen: bei YouTube nur für Music-Premium freigegeben' } : null;
    if (name === 'sleep') this.sleep = [{ group: this.my, ends_at: Date.now() + 24 * 60000, fade_minutes: 3, phase: 'waiting' }];
    if (name === 'cast') s.scenes[2] && s.casts.devices.forEach((d) => { d.status = 'playing'; });
    this.changed();
  }

  /** songs with cover and length, one per cover colour, from everything that was recorded */
  library() {
    const out = [];
    const seen = new Set();
    const add = (t, extra = {}) => {
      if (!t?.title || !t.cover || seen.has(t.title)) return;
      seen.add(t.title);
      out.push({ source: 'youtube', ref: t.ref ?? t.id, title: t.title, subtitle: (t.subtitle ?? '').split(' · ')[0], cover: t.cover, duration: t.duration || 150 + ((out.length * 37) % 120), ...extra });
    };
    const home = this.data['music/youtube/home?profile=nate'];
    for (const sh of home?.shelves ?? []) sh.items.filter((i) => i.kind === 'song').forEach((i) => add(i));
    return out;
  }

  avg(uids) {
    const v = uids.map((u) => this.s.speakers.find((x) => x.uid === u)?.volume).filter((x) => x != null);
    return v.length ? clamp(v.reduce((a, b) => a + b, 0) / v.length) : 0;
  }

  sp(uid) { return this.s.speakers.find((x) => x.uid === uid); }

  groupOf(uid) { return this.groups.find((g) => g.members.includes(uid)); }

  playerOf(uid) { const g = this.groupOf(uid); return g ? this.players[g.id] : null; }

  position(p) {
    const dur = p.items[p.index]?.duration ?? 0;
    let pos = p.pos + (p.playing ? (Date.now() - p.ts) / 1000 : 0);
    if (dur && pos >= dur && p.playing) { this.step(p, 1); pos = 0; }
    return pos;
  }

  step(p, d) {
    const n = p.items.length;
    let i = p.index + d;
    if (i >= n) i = p.repeat === 'all' ? 0 : n - 1;
    p.index = Math.max(0, i);
    p.pos = 0;
    p.ts = Date.now();
  }

  np(p) {
    const it = p?.items[p.index];
    if (!it) return { ...EMPTY_NP };
    const pos = this.position(p);
    const cur = p.items[p.index];
    const src = cur.service === 'video' ? 'youtube' : cur.source;
    return {
      source: src, source_label: LABEL[cur.source] ?? 'YouTube Music', title: cur.title, artist: cur.subtitle ?? '', album: cur.album ?? '',
      cover: cur.cover, duration: cur.duration ?? null, position: Math.round(pos * 10) / 10, position_ts: Date.now(),
      playing: p.playing, loading: false, can_seek: Boolean(cur.duration), can_skip: p.items.length > 1,
    };
  }

  queueOf(p) {
    if (!p) return null;
    return { active: true, index: p.index, repeat: p.repeat, shuffle: p.shuffle, items: p.items, waiting: null, problem: this.problem ?? null };
  }

  snapshot() {
    const s = this.s;
    const views = {};
    const groups = this.groups.map((g) => {
      const p = this.players[g.id];
      const np = this.np(p);
      const lead = this.sp(g.id);
      g.members.forEach((u) => { const x = this.sp(u); if (x) { x.group = g.id; x.is_coordinator = u === g.id; } });
      views[g.id] = { player: p ? g.id : null, now_playing: np, queue: this.queueOf(p) };
      return {
        id: g.id, name: g.members.length > 1 ? `${lead?.name} + ${g.members.length - 1}` : lead?.name, members: [...g.members],
        volume: this.avg(g.members), muted: g.members.every((u) => this.sp(u)?.muted), uri: '', play_mode: '',
        transport: np.playing || g.id === this.tv ? 'PLAYING' : np.title ? 'PAUSED_PLAYBACK' : 'STOPPED',
        track: g.id === this.tv ? { title: 'Fernseher', artist: '', album: '', cover: '', position: 0, duration: 0, station: '', tv: true } : { title: np.title, artist: np.artist, album: np.album, cover: np.cover, position: 0, duration: 0, station: '' },
        linked: this.links.filter((l) => l.group === g.id).flatMap((l) => l.rooms),
      };
    });
    s.scenes.forEach((v) => { v.volume = this.avg(v.members); });
    const mine = views[this.groupOf(this.my)?.id] ?? { now_playing: { ...EMPTY_NP }, queue: null };
    const on = Object.entries(this.players).find(([, p]) => p.playing)?.[0] ?? null;
    return {
      ...s, groups, views, links: this.links, sleep_timers: this.sleep,
      active_group: this.groupOf(this.my)?.id ?? null, active_speaker: this.my,
      now_playing: mine.now_playing, source: mine.now_playing.source,
      queue: mine.queue ?? { active: false, index: -1, repeat: 'off', shuffle: false, items: [], waiting: null },
      server: { ...s.server, streaming_on: on },
      zones: (s.zones ?? []).map((z) => ({ ...z, active: false, now_playing: null })),
      server_time: Date.now(),
    };
  }

  changed() { this.onChange(); }

  // ------------------------------------------------------------------ WebSocket commands
  command(action, a = {}) {
    const s = this.s;
    if (this.flags.fail && action !== 'activate_group') throw new Error('Der Lautsprecher antwortet nicht. Ist er am Strom?');
    const setVol = (uids, v) => {
      const now = Math.max(1, this.avg(uids));
      uids.forEach((u) => { const x = this.sp(u); if (x) x.volume = uids.length === 1 ? clamp(v) : clamp(x.volume + (v - now)); });
    };
    const g = a.uid ? this.groupOf(a.uid) : this.groupOf(this.my);
    const leave = (uid) => {
      const from = this.groupOf(uid);
      if (!from || from.members.length < 2) return;
      from.members = from.members.filter((u) => u !== uid);
      if (from.id === uid) {
        const next = from.members[0];
        if (this.players[uid]) { this.players[next] = this.players[uid]; delete this.players[uid]; }
        from.id = next;
      }
      this.groups.push({ id: uid, members: [uid] });
    };
    const join = (uid, to) => {
      if (this.groupOf(uid) === to) return;
      leave(uid);
      const own = this.groupOf(uid);
      if (own?.members.length === 1) { this.groups = this.groups.filter((x) => x !== own); delete this.players[own.id]; }
      to.members.push(uid);
    };
    switch (action) {
      case 'transport': {
        const p = g && this.players[g.id];
        if (!p) { if (a.action === 'play') throw new Error('Hier ist noch nichts, das weiterspielen könnte.'); return null; }
        const pos = this.position(p);
        if (a.action === 'pause' || a.action === 'stop') { p.pos = pos; p.playing = false; }
        if (a.action === 'play') { p.playing = true; p.ts = Date.now(); }
        if (a.action === 'next') this.step(p, 1);
        if (a.action === 'previous') { if (pos > 5) { p.pos = 0; p.ts = Date.now(); } else this.step(p, -1); }
        if (a.action === 'seek') { p.pos = a.position; p.ts = Date.now(); }
        break;
      }
      case 'group_volume': setVol(this.groupOf(a.coordinator)?.members ?? [], a.volume); break;
      case 'speaker_volume': setVol([a.uid], a.volume); break;
      case 'scene_volume': setVol(s.scenes.find((v) => v.id === a.id)?.members ?? [], a.volume); break;
      case 'speaker_mute': this.sp(a.uid).muted = a.mute; break;
      case 'group_mute': this.groupOf(a.coordinator)?.members.forEach((u) => { this.sp(u).muted = a.mute; }); break;
      case 'set_member': {
        if (a.member && a.uid === this.tv) throw new Error('In „Media Room“ läuft gerade der Fernseher – SonosPulse schickt dort nichts hin, solange er an ist.');
        if (this.sp(a.uid)?.separate !== this.sp(a.coordinator)?.separate) {
          this.links = this.links.filter((l) => l.guest !== a.uid);
          if (a.member) this.links.push({ guest: a.uid, host: a.coordinator, group: a.coordinator, rooms: [a.uid], status: 'playing', offset_ms: 0, ratio: 1 });
        } else if (a.member) join(a.uid, this.groupOf(a.coordinator)); else leave(a.uid);
        break;
      }
      case 'leave_group': { // like detach_unit: a Verbund leaves as a whole and stays together
        const v = this.s.scenes.find((x) => x.verbund && x.members.includes(a.uid));
        const from = this.groupOf(a.uid);
        const out = v ? v.members.filter((u) => from.members.includes(u)) : [a.uid];
        out.forEach(leave);
        out.slice(1).forEach((u) => join(u, this.groupOf(out[0])));
        break;
      }
      case 'make_chef': {
        const from = g.id;
        g.id = a.uid;
        if (this.players[from]) { this.players[a.uid] = this.players[from]; delete this.players[from]; }
        break;
      }
      case 'group_all': s.speakers.filter((x) => !x.separate).forEach((x) => join(x.uid, this.groupOf(this.my))); break;
      case 'ungroup_all': [...(g?.members ?? [])].filter((u) => u !== g.id).forEach(leave); this.links = []; break;
      case 'attach_scene': s.scenes.find((v) => v.id === a.id)?.members.forEach((u) => join(u, this.groupOf(a.uid ?? this.my))); break;
      case 'detach_scene': {
        const v = s.scenes.find((x) => x.id === a.id);
        v?.members.forEach(leave);
        const home = v && this.groupOf(v.coordinator);
        v?.members.filter((u) => u !== v.coordinator).forEach((u) => join(u, home));
        break;
      }
      case 'apply_scene': {
        const v = s.scenes.find((x) => x.id === a.id);
        const home = v && this.groupOf(v.coordinator);
        v?.members.forEach((u) => join(u, home));
        break;
      }
      case 'link_offset': this.links.forEach((l) => { if (l.guest === a.uid) l.offset_ms = a.offset_ms; }); break;
      case 'save_scene': s.scenes.push({ id: qid(), casts: [], volumes: {}, volume: this.avg(a.data?.members ?? []), ...a.data }); break;
      case 'update_scene': Object.assign(s.scenes.find((v) => v.id === a.id) ?? {}, a.data); break;
      case 'delete_scene': s.scenes = s.scenes.filter((v) => v.id !== a.id); break;
      case 'sleep_start': this.sleep = [{ group: g.id, ends_at: Date.now() + a.minutes * 60000, fade_minutes: a.fade_minutes, phase: 'waiting' }]; break;
      case 'sleep_cancel': this.sleep = []; break;
      case 'rename_speaker': this.sp(a.uid).name = a.name; break;
      case 'speaker_settings': return { bass: 0, treble: 2, loudness: true, balance: 0 };
      case 'set_zone_enabled': s.zones.forEach((z) => { if (z.id === a.id) z.enabled = a.enabled; }); break;
      case 'cast_volume': case 'cast_offset': case 'cast_test':
        s.casts?.devices?.forEach((d) => { if (d.entity === a.entity) Object.assign(d, a.offset_ms != null ? { offset_ms: a.offset_ms } : {}, a.volume != null ? { volume: a.volume } : {}); });
        break;
      case 'play_favorite': {
        const f = s.favorites.find((x) => x.id === a.id);
        this.playItems([{ source: 'sonos', title: f.title, subtitle: 'Sonos-Favorit', cover: f.cover, duration: null }], a.uid);
        break;
      }
      default: break;
    }
    this.changed();
    return null;
  }

  playItems(items, uid, shuffle = false) {
    const g = this.groupOf(uid ?? this.my);
    if (!g || !items.length) return;
    this.players[g.id] = { items: items.map((i) => ({ ...i, qid: qid() })), index: 0, playing: true, pos: 0, ts: Date.now(), repeat: 'off', shuffle };
    this.changed();
  }

  expand(item) {
    const rec = this.data[`music/open|${item.service}|${item.kind}|${item.id}`]?.tracks;
    if (rec) return rec;
    if (item.kind === 'song' || item.kind === 'track' || item.service === 'video') return [{ source: 'youtube', ref: item.id, title: item.title, subtitle: item.subtitle, cover: item.cover, duration: item.duration || 214, service: item.service }, ...this.library().slice(5, 20)];
    const at = [...(item.id ?? '')].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 60, 7);
    return this.library().slice(at, at + 14);
  }

  startParty(b) {
    const lib = this.library();
    const wish = (i, name, status) => ({ id: `w${i}`, guest: `g${i}`, name, status, at: Date.now() / 1000 - i * 60, item: { ...lib[i + 9], service: 'youtube', kind: 'song', id: lib[i + 9]?.ref }, title: lib[i + 9]?.title, subtitle: lib[i + 9]?.subtitle, cover: lib[i + 9]?.cover });
    this.party = { active: true, uid: b.uid ?? this.my, approve: Boolean(b.approve), max_wishes: b.max_wishes ?? 3, pending: 2, token: 'demo', link: `${this.origin ?? ''}/?party=demo`, room: 'Wohnzimmer', wishes: [wish(1, 'Lena', 'pending'), wish(2, 'Max', 'pending'), wish(3, 'Sofia', 'approved')] };
    this.s.party = { active: true, uid: this.party.uid, approve: this.party.approve, max_wishes: 3, pending: 2, room: 'Wohnzimmer' };
  }

  // ------------------------------------------------------------------ REST
  /** -> [status, body] */
  rest(method, path, query, body) {
    const s = this.s;
    const rec = this.data;
    const key = query ? `${path}?${query}` : path;
    const ok = (b) => [200, b];
    const okr = (r = null) => [200, { ok: true, result: r }];
    const q = new URLSearchParams(query);
    if (path === 'state') return ok(this.snapshot());
    if (this.flags.fail && path !== 'house' && path !== 'features' && path !== 'history') return [502, { error: 'Keine Verbindung zum Dienst. Versuch es gleich nochmal.' }];
    if (method === 'GET') {
      if (path === 'history') return ok(this.history);
      if (path === 'house') return ok(this.house);
      if (path === 'party') return ok(this.party);
      if (path === 'party/guest') { const p = this.np(this.playerOf(this.party.uid ?? this.my)); return ok({ ...this.party, active: true, mine: (this.party.wishes ?? []).slice(1), room: 'Wohnzimmer', now: p, next: (this.playerOf(this.party.uid ?? this.my)?.items ?? []).slice(4, 9), services: ['youtube'], left: 2 }); }
      if (path === 'music/status') return ok({ ...rec['music/status'], spotify: this.spotify ? { available: true, via: 'app' } : rec['music/status'].spotify });
      if (path.startsWith('music/youtube/search') || path === 'party/search') {
        const text = (q.get('q') ?? '').toLowerCase();
        const hit = Object.keys(rec).filter((k) => k.startsWith('music/youtube/search?q=')).find((k) => decodeURIComponent(k.split('q=')[1]).toLowerCase().startsWith(text.slice(0, 3)));
        if (text.includes('xyz')) return ok([]);
        const list = rec[hit ?? 'music/youtube/search?q=Toto'] ?? [];
        return ok(path === 'party/search' ? list.filter((i) => i.kind === 'song') : list);
      }
      if (path === 'music/suggest') return ok((rec['music/suggest?q=Toto'] ?? []).map((t) => t.replace(/^toto/i, q.get('q') ?? 'toto')));
      if (path === 'music/youtube/home') return ok(rec[key] ?? rec['music/youtube/home?profile=nate']);
      if (path === 'recap') return ok(rec['recap?'] ?? {});
      if (path === 'lyrics') return ok(rec['lyrics?title=Africa&artist=TOTO'] ?? { found: false });
      if (path === 'video/me') return ok(this.recentVideos);
      if (path === 'video/library' || path === 'video/history') return ok(rec[`${path}?user=nate`] ?? { linked: false, playlists: [], sections: [] });
      if (path.startsWith('video/search')) return ok(rec['video/search?q=Wakeboard'] ?? {});
      if (path.startsWith('video/channel') || path.startsWith('video/playlist')) { const r = rec['video/search?q=Wakeboard'] ?? {}; return ok({ title: 'Kanal', name: 'Kanal', videos: r.videos ?? [], playlists: [] }); }
      if (path.startsWith('speakers/')) return ok({ bass: 0, treble: 0, loudness: true });
      if (rec[key] !== undefined) return ok(rec[key]);
      if (rec[path] !== undefined) return ok(rec[path]);
      return [404, { error: 'Nicht in der Aufnahme' }];
    }
    if (path === 'music/open') return ok({ tracks: this.expand(body.item) });
    if (path === 'music/artist') return ok(rec[`music/artist|${body.item.service}|${body.item.kind}|${body.item.id}`] ?? { ...(rec[Object.keys(rec).find((k) => k.startsWith('music/artist|'))] ?? {}), name: body.item.title, cover: body.item.cover });
    if (path === 'music/artist/mix') return ok({ tracks: this.library().slice(10, 40) });
    if (path.startsWith('queue/')) {
      const act = path.slice(6);
      const tracks = body.tracks ?? (body.item ? this.expand(body.item) : []);
      const p = this.playerOf(body.uid ?? this.my);
      if (act === 'play') { this.playItems(tracks, body.uid, body.shuffle); return okr(tracks.length); }
      if (!p) { if (act === 'next' || act === 'add') { this.playItems(tracks.slice(0, 1), body.uid); return okr(1); } return okr(0); }
      const at = p.items.findIndex((i) => i.qid === body.qid);
      const cur = p.items[p.index];
      if (act === 'next' || act === 'add') {
        const list = (body.item && !['album', 'playlist', 'artist'].includes(body.item.kind) ? tracks.slice(0, 1) : tracks).map((i) => ({ ...i, qid: qid() }));
        p.items.splice(act === 'next' ? p.index + 1 : p.items.length, 0, ...list);
        this.changed();
        return okr(list.length);
      }
      if (act === 'jump' && at >= 0) { p.index = at; p.pos = 0; p.ts = Date.now(); p.playing = true; }
      if (act === 'remove' && at >= 0) p.items.splice(at, 1);
      if (act === 'move' && at >= 0) p.items.splice(body.to, 0, ...p.items.splice(at, 1));
      if (act === 'clear') p.items = cur ? [cur] : [];
      if (act === 'shuffle') p.shuffle = body.on;
      if (act === 'repeat') p.repeat = body.mode;
      if (['remove', 'move', 'clear'].includes(act) && cur) p.index = Math.max(0, p.items.indexOf(cur));
      this.changed();
      return okr();
    }
    if (path === 'house' && method === 'PUT') { this.house = body; return okr(); }
    if (path.startsWith('features/')) { s.features[path.slice(9)] = body.on; this.changed(); return okr(); }
    if (path === 'party/start') { this.startParty(body); this.changed(); return okr(this.party); }
    if (path === 'party/stop') { this.party = { active: false }; s.party = { active: false }; this.changed(); return okr(this.party); }
    if (path === 'party/settings') { Object.assign(this.party, body); this.changed(); return okr(this.party); }
    if (path === 'party/wish') return okr({ status: 'pending' });
    if (path.startsWith('party/wishes/')) {
      const [, , id, d] = path.split('/');
      const w = this.party.wishes.find((x) => x.id === id);
      if (w) w.status = d === 'approve' ? 'approved' : 'rejected';
      this.party.pending = this.party.wishes.filter((x) => x.status === 'pending').length;
      s.party.pending = this.party.pending;
      this.changed();
      return okr(this.party);
    }
    if (path === 'users') { const u = { id: qid(), name: body.name, yt: body.yt ?? null }; s.users.push(u); this.changed(); return okr(u); }
    if (path.startsWith('users/')) {
      const id = decodeURIComponent(path.slice(6));
      if (method === 'DELETE') s.users = s.users.filter((u) => u.id !== id); else Object.assign(s.users.find((u) => u.id === id) ?? {}, body);
      this.changed();
      return okr();
    }
    if (path === 'video/saved' || path === 'video/forget') return okr({ ...this.recentVideos, kept: true });
    if (path === 'favorites/play') { this.command('play_favorite', body); return okr(); }
    return okr();
  }
}
