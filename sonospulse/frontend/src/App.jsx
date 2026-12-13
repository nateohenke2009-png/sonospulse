import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Backdrop from './components/Backdrop.jsx';
import BigPlayer from './components/BigPlayer.jsx';
import HouseView from './components/House.jsx';
import MiniPlayer from './components/MiniPlayer.jsx';
import MusicBrowser from './components/MusicBrowser.jsx';
import { Chevron, Close, Crown, Expand, Gear, HomeIcon, Music, Plus, Search, Speaker, Volume } from './components/Icons.jsx';
import InfoSheet from './components/InfoSheet.jsx';
import SetupWizard, { useSetupWizard } from './components/SetupWizard.jsx';
import Screensaver, { useTabletMode } from './components/Screensaver.jsx';
import NowPlaying from './components/NowPlaying.jsx';
import { useLyrics } from './components/Lyrics.jsx';
import { featureOn } from './lib/features.js';
import { otherSystem } from './components/Controls.jsx';
import RoomsPanel from './components/RoomsPanel.jsx';
import { useSonosPulse } from './hooks/useSonosPulse.js';
import { artUrl } from './lib/api.js';
import { accentFor, dominantColor } from './lib/color.js';
import { useTheme } from './lib/theme.js';
import { groupNow, sortGroups } from './lib/groups.js';
import { addGroup, groupUnits, isVerbundPart, removeUnit, unitOf, useMyRoom, withNames } from './lib/myroom.js';
import { needsReload } from './lib/reload.js';

function useIsDesktop() {
  const q = '(min-width: 1024px)';
  const [match, setMatch] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setMatch(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return match;
}

// 2.10.4: the floating bars publish their height as a CSS variable (--top-h / --bottom-h), so the page
// can scroll underneath them and still start/end just clear of them
function useBarVar(name) {
  const ro = useRef(null);
  return useCallback((el) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    const set = () => document.documentElement.style.setProperty(name, `${Math.ceil(el.getBoundingClientRect().height)}px`);
    set();
    ro.current = new ResizeObserver(set);
    ro.current.observe(el);
  }, [name]);
}

// 2.10.5: the top bar slides away while scrolling down and comes back right away when scrolling up
// (stays while the search field is focused, and always near the top of the page)
function useHideOnScroll() {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    const on = () => {
      const y = window.scrollY;
      const typing = document.activeElement?.tagName === 'INPUT';
      if (y < 40 || typing) setHidden(false);
      else if (y > last + 8) setHidden(true);
      else if (y < last - 8) setHidden(false);
      if (Math.abs(y - last) > 8 || y < 40) last = y;
    };
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  return hidden;
}

function useKioskWakeLock() {
  useEffect(() => {
    const kiosk = new URLSearchParams(window.location.search).has('kiosk')
      || window.matchMedia('(display-mode: standalone)').matches;
    if (!kiosk || !('wakeLock' in navigator)) return undefined;
    let lock = null;
    const req = async () => {
      try { lock = await navigator.wakeLock.request('screen'); } catch { /* needs https */ }
    };
    const onVis = () => document.visibilityState === 'visible' && req();
    req();
    document.addEventListener('visibilitychange', onVis);
    return () => { document.removeEventListener('visibilitychange', onVis); lock?.release?.(); };
  }, []);
}

// 2.0: a group playing a multiroom zone shows that zone's track everywhere (cards, picker)
function withZones(state) {
  if (!state?.zones?.some((z) => z.active && z.group)) return state;
  const byGroup = Object.fromEntries(state.zones.filter((z) => z.active && z.group).map((z) => [z.group, z]));
  return {
    ...state,
    groups: state.groups.map((g) => {
      const z = byGroup[g.id];
      if (!z) return g;
      const np = z.now_playing ?? {};
      return {
        ...g,
        zoneName: z.name,
        transport: np.playing ? 'PLAYING' : 'PAUSED_PLAYBACK',
        track: { ...g.track, title: np.title || g.track?.title, artist: np.artist, cover: np.cover },
      };
    }),
  };
}

// 2.12: picking a room only marks it for THIS device – no music moves. Groups show their rooms
// underneath; the Chef (👑) changes the music of the whole group, any other room plays its own.
function GroupPicker({ state, myUid, command, onError, solo, setSolo }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(null); // 2.27: the room / group an ✕ or + is working on
  const ref = useRef(null);
  const all = state?.groups ?? [];
  const active = all.find((g) => g.id === state?.active_group);
  // 2.16: playing rooms first, then A–Z; idle Verbund parts belong to their Verbund
  const groups = sortGroups(all.filter((g) => g.id === active?.id || !isVerbundPart(g, state)), state);
  const mine = unitOf(myUid, state);
  useEffect(() => {
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  if (!all.length) return null;
  const pick = (uid, alone = false) => {
    setOpen(false);
    command('activate_group', { uid }).then(() => setSolo(alone)).catch(onError);
  };
  // 2.27: ✕ takes a room out of its group, + puts it into yours – the menu stays open, a tap on the name still picks
  const run = async (key, fn) => {
    setBusy(key);
    try { await fn(); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  const spin = <span className="h-3 w-3 animate-spin rounded-full border-2 border-current border-t-transparent" />;
  const round = 'flex h-7 w-7 shrink-0 items-center justify-center rounded-full transition disabled:opacity-40';
  const xBtn = (g, u) => (
    <button type="button" aria-label={`${u.name} aus der Gruppe nehmen`} title="Aus der Gruppe nehmen"
      disabled={!!busy} onClick={() => run(u.key, () => removeUnit(command, g, u, state))}
      className={`${round} text-white/50 hover:bg-white/10 hover:text-white`}>
      {busy === u.key ? spin : <Close size={14} />}
    </button>
  );
  const plusBtn = (g, label) => (
    <button type="button" aria-label={label} title={label}
      disabled={!!busy} onClick={() => run(g.id, () => addGroup(command, active.id, g, state))}
      className={`${round} bg-white/10 text-white/85 ring-1 ring-white/15 hover:bg-white/20 hover:text-white`}>
      {busy === g.id ? spin : <Plus size={15} />}
    </button>
  );
  const label = active && mine && (!mine.chef || solo) ? `${solo ? 'Nur ' : ''}${mine.name}` : active?.name;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)}
        className="chip glass max-w-[60vw] py-2 pl-2.5 text-sm text-white/90 transition active:scale-95 lg:max-w-[16rem]">
        <Speaker size={16} className="shrink-0 text-accent" />
        <span className="truncate">{label ?? 'Raum wählen'}</span><Chevron />
      </button>
      {open && (
        <div className="glass-strong menu-solid pop-in absolute left-0 top-full z-30 mt-2 max-h-[70vh] w-[22rem] max-w-[calc(100vw-1.5rem)] origin-top-left overflow-y-auto rounded-2xl bg-ink/95 p-1.5">
          {groups.map((g) => {
            const now = groupNow(g, state);
            const units = groupUnits(g, state);
            const grouped = units.length > 1;
            // 2.29: a room of the other Sonos system (S1 / S2) cannot join – no + there
            const spk = (uid) => state?.speakers?.find((s) => s.uid === uid);
            const addable = active && g.id !== active.id && !otherSystem(spk(g.id), spk(active.id));
            return (
              <div key={g.id} className={grouped ? 'my-1 rounded-xl ring-1 ring-white/10' : ''}>
                <div className={`flex items-center rounded-xl transition hover:bg-white/10 ${addable ? 'pr-1.5' : ''} ${g.id === active?.id && !grouped ? 'bg-white/10' : ''}`}>
                  <button type="button" onClick={() => pick(g.id)}
                    className="flex min-w-0 flex-1 items-center justify-between px-3 py-2.5 text-left text-sm">
                    <span className="min-w-0">
                      <span className="block truncate font-medium">{grouped ? `Gruppe ${units.map((u) => u.name).join(' + ')}` : g.name}</span>
                      {now.title && (now.playing || now.paused) && (
                        <span className="block truncate text-xs text-white/55">
                          {now.paused ? 'Pausiert · ' : ''}{now.title}{g.zoneName ? ` · ${g.zoneName}` : ''}
                        </span>
                      )}
                    </span>
                    {now.playing && <span className="ml-2 h-2 w-2 shrink-0 rounded-full bg-accent" />}
                  </button>
                  {addable && plusBtn(g, grouped ? `Ganze Gruppe zu „${active.name}“ dazuschalten` : `${g.name} zu „${active.name}“ dazuschalten`)}
                </div>
                {grouped && units.map((u) => {
                  const isMine = mine?.key === u.key && g.id === active?.id;
                  if (u.chef) {
                    // 2.12.1: the Chef chooses – new music for the whole group, or only here (the rest keeps playing)
                    const opt = (alone, text) => {
                      const on = isMine && solo === alone;
                      return (
                        <button type="button" onClick={() => pick(u.uid, alone)} aria-pressed={on}
                          className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition ${on ? 'bg-accent text-black' : 'text-white/60 hover:bg-white/10 hover:text-white'}`}>
                          {text}
                        </button>
                      );
                    };
                    return (
                      <div key={u.key} className={`flex w-full items-center gap-1.5 rounded-xl py-1.5 pl-4 pr-1.5 text-sm ${isMine ? 'bg-white/10' : ''}`}>
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent/25 text-accent"
                          title="Chef der Gruppe">
                          <Crown size={13} />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{u.name}</span>
                        <span className="segmented flex shrink-0 gap-0.5 rounded-full p-0.5">
                          {opt(false, 'ganze Gruppe')}
                          {opt(true, 'nur hier')}
                        </span>
                        {xBtn(g, u)}
                      </div>
                    );
                  }
                  return (
                    <div key={u.key} className={`flex w-full items-center rounded-xl pr-1.5 transition hover:bg-white/10 ${isMine ? 'bg-white/10' : ''}`}>
                      <button type="button" onClick={() => pick(u.uid)}
                        className="flex min-w-0 flex-1 items-center gap-1.5 py-2 pl-4 pr-2 text-left text-sm">
                        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-white/30"
                          title="spielt mit – eigene Musik nimmt nur diesen Raum raus">
                          <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{u.name}</span>
                        <span className="shrink-0 text-[11px] text-white/50">nur hier</span>
                      </button>
                      {xBtn(g, u)}
                    </div>
                  );
                })}
              </div>
            );
          })}
          <p className="px-3 pb-1.5 pt-2 text-[11px] leading-snug text-white/50">
            Gilt nur für dieses Gerät. <Crown size={11} className="inline -translate-y-px text-accent" /> Chef: neue Musik in der ganzen Gruppe
            oder „nur hier“. Andere Räume: neue Musik nur dort. Der Rest spielt jeweils weiter.
            ✕ nimmt einen Raum aus der Gruppe, + schaltet ihn zu deiner dazu.
          </p>
        </div>
      )}
    </div>
  );
}

export default function App() {
  const { state: rawState, connected, command: send, clockOffset } = useSonosPulse();
  const zoned = useMemo(() => withNames(withZones(rawState)), [rawState]); // 2.16: Verbund names everywhere
  // 2.12: this device's own room – state.active_group / now_playing / queue below mean "my room"
  const { myUid, myState: state, cmd: command, solo, setSolo } = useMyRoom(zoned, send);
  // 2.12.1: the server runs a newer version than this page (e.g. kept alive in the app) -> reload once
  const serverVersion = rawState?.version;
  useEffect(() => { if (needsReload(serverVersion)) window.location.reload(); }, [serverVersion]);
  const desktop = useIsDesktop();
  const [tab, setTab] = useState('home');
  const [view, setView] = useState(() => localStorage.getItem('sonospulse.view') || 'home'); // 2.5: Start | Haus (tablet)
  const switchView = (v) => { setView(v); localStorage.setItem('sonospulse.view', v); window.scrollTo({ top: 0 }); };
  const [houseEditing, setHouseEditing] = useState(false); // 2.15: drawing the plan -> no rooms list beside it
  const [playerOpen, setPlayerOpen] = useState(false); // 2.4: big player over everything
  const [infoOpen, setInfoOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useSetupWizard(); // 2.14: first-start assistant
  const [toast, setToast] = useState(null);
  useKioskWakeLock();
  const [tabletMode, setTabletMode] = useTabletMode();
  const [, , theme] = useTheme(); // 2.6: light / dark

  const np = state?.now_playing ?? {};
  const lyricsOn = featureOn(state, 'lyrics'); // 2.18: switched off → no fetch, no button, no tab
  const lyricsAll = useLyrics(lyricsOn ? np : null);
  const lyrics = lyricsOn ? lyricsAll : null;
  const cover = artUrl(np.cover);
  const activeGroup = state?.groups?.find((g) => g.id === state?.active_group);
  const sleepOn = featureOn(state, 'sleep');
  const sleepTimer = (state?.sleep_timers ?? []).find(
    (t) => t.group === activeGroup?.id || activeGroup?.members.includes(t.group),
  );

  useEffect(() => {
    let alive = true;
    dominantColor(cover).then((rgb) => {
      if (!alive) return;
      document.documentElement.style.setProperty('--accent', accentFor(rgb, theme));
      // 2.11: browser / PWA bar takes a hint of the cover colour too
      const base = theme === 'light' ? [244, 243, 247] : [7, 7, 10];
      const c = rgb.split(' ').map(Number);
      const mix = base.map((v, i) => Math.round(v + (c[i] - v) * (theme === 'light' ? 0.14 : 0.2)));
      document.querySelector('meta[name="theme-color"]')
        ?.setAttribute('content', `#${mix.map((v) => v.toString(16).padStart(2, '0')).join('')}`);
    });
    return () => { alive = false; };
  }, [cover, theme]);

  // 2.21: the phone's volume keys (Android app) change the volume of this device's room in 2 % steps
  const [volHud, setVolHud] = useState(null);
  const volKey = useRef({});
  volKey.current.group = activeGroup;
  volKey.current.command = command;
  useEffect(() => {
    window.sonospulseVolumeKey = (delta) => {
      const k = volKey.current;
      if (!k.group) return false;
      const v = Math.max(0, Math.min(100, (k.value ?? k.group.volume ?? 0) + delta));
      k.value = v;
      k.command('group_volume', { coordinator: k.group.id, volume: v }).catch(() => {});
      setVolHud({ v, name: k.group.name });
      clearTimeout(k.timer);
      k.timer = setTimeout(() => { k.value = null; setVolHud(null); }, 1500);
      return true;
    };
    try { window.SonosPulseApp?.volumeKeys?.(true); } catch { /* old app */ }
    return () => { delete window.sonospulseVolumeKey; };
  }, []);

  const toastTimer = useRef(null);
  const onError = useCallback((e) => {
    setToast(e?.message || String(e));
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 3500);
  }, []);

  const fullscreen = () => {
    const el = document.documentElement;
    if (document.fullscreenElement) document.exitFullscreen?.();
    else el.requestFullscreen?.().catch(() => {});
  };

  // 2.11: one slim row – room on the left, search + system on the right; the live dot sits on the ⚙ button (2.20.1, was ⓘ).
  // Phone: no logo / fullscreen (saves a whole row); while searching the row turns into the search field.
  const [searchOpen, setSearchOpen] = useState(false);
  // 2.10.4: the whole page scrolls (also behind the glass bars); the music search + tabs sit in the top bar
  const showMusic = desktop ? view !== 'house' : tab === 'home';
  const searching = searchOpen && showMusic && !desktop;
  const header = (
    <header className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-2.5 sm:px-4">
      <div className="flex min-w-0 items-center gap-3">
        {desktop && (
          <div className="flex items-center gap-2">
            <img src="./icon.svg" alt="" className="h-8 w-8 rounded-lg" />
            <span className="text-lg font-bold tracking-tight">SonosPulse</span>
          </div>
        )}
        <GroupPicker state={state} myUid={myUid} command={command} onError={onError} solo={solo} setSolo={setSolo} />
        {desktop && (
          <div className="segmented ml-1 flex gap-1 rounded-full p-1">
            {[['home', 'Musik'], ['house', 'Haus']].map(([id, label]) => (
              <button key={id} type="button" onClick={() => switchView(id)}
                className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${view === id ? 'bg-accent text-black shadow-md shadow-pure-black/25' : 'text-white/60 hover:text-white'}`}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        {!desktop && showMusic && (
          <button type="button" aria-label="Suchen" onClick={() => setSearchOpen(true)} className="btn-icon h-11 w-11"><Search size={21} /></button>
        )}
        <button type="button" aria-label="Vollbild" onClick={fullscreen} className="btn-icon hidden h-11 w-11 sm:inline-flex"><Expand /></button>
        <button type="button" aria-label={connected ? 'Einstellungen (live verbunden)' : 'Einstellungen (verbinde …)'}
          title={connected ? 'Einstellungen · live verbunden' : 'Einstellungen · verbinde …'}
          onClick={() => setInfoOpen(true)} className="btn-icon relative h-11 w-11">
          <Gear size={21} />
          <span className={`absolute right-2 top-2 h-2.5 w-2.5 rounded-full ring-2 ring-ink/80 ${connected ? 'bg-emerald-400 shadow-[0_0_8px] shadow-emerald-400/70' : 'animate-pulse bg-amber-400'}`} />
        </button>
      </div>
    </header>
  );

  const topBar = useBarVar('--top-h');
  const bottomBar = useBarVar('--bottom-h');
  const [topSlot, setTopSlot] = useState(null);
  const topHidden = useHideOnScroll();

  const closePlayer = useCallback(() => setPlayerOpen(false), []);
  const nowPlaying = (compact) => (
    <NowPlaying np={np} groupName={activeGroup?.name} deviceName={state?.bridges?.spotify?.device_name}
      clockOffset={clockOffset} command={command} onError={onError} compact={compact} sleepTimer={sleepTimer}
      queue={state?.queue} lyrics={lyrics} sleepOn={sleepOn}
      volume={activeGroup?.volume} onVolume={activeGroup
        ? (v, phase) => command('group_volume', { coordinator: activeGroup.id, volume: v, phase }).catch(onError) : null} />
  );

  return (
    <div className="min-h-full">
      <Backdrop cover={cover} />

      <main className="px-4 sm:px-6"
        style={{ paddingTop: 'calc(var(--top-h, 8rem) + 0.75rem)', paddingBottom: 'calc(var(--bottom-h, 9rem) + 1rem)' }}>
        <div className="mx-auto w-full max-w-6xl">
          {showMusic ? (
            <MusicBrowser state={state} np={np} command={command} onError={onError} topSlot={topSlot}
              wide={desktop} searchOpen={searching} onSearchClose={() => setSearchOpen(false)} />
          ) : desktop ? (
            // 2.15: PC – house on the left, the rooms list (Dabei, Verbünde, Vorschläge) beside it
            <div className={houseEditing ? '' : 'grid grid-cols-[minmax(0,1fr)_21rem] items-start gap-6 xl:grid-cols-[minmax(0,1fr)_24rem]'}>
              <div className={houseEditing ? '' : 'sticky'} style={houseEditing ? undefined : { top: 'calc(var(--top-h, 8rem) + 0.75rem)' }}>
                <HouseView state={state} command={command} onError={onError} onEditing={setHouseEditing} />
              </div>
              {!houseEditing && <RoomsPanel state={state} command={command} onError={onError} narrow />}
            </div>
          ) : (
            <>
              <HouseView state={state} command={command} onError={onError} maxH="55vh" onEditing={setHouseEditing} />
              {!houseEditing && <div className="mt-6"><RoomsPanel state={state} command={command} onError={onError} /></div>}
            </>
          )}
        </div>
      </main>

      {/* 2.10.5: the top bar floats like the mini player – a rounded glass card with a gap all round */}
      <div ref={topBar} className="pt-safe pointer-events-none fixed inset-x-0 top-0 z-20 px-2 transition-transform duration-300 ease-soft lg:px-6"
        style={{ transform: topHidden ? 'translateY(calc(-100% - 8px))' : 'none' }}>
        <div className="glass-strong pointer-events-auto relative mx-auto w-full max-w-6xl rounded-[22px]">
          {!searching && header}
          <div ref={setTopSlot} className={`px-2.5 empty:hidden sm:px-4 ${searching ? 'pt-2.5' : ''}`} />
        </div>
      </div>

      {desktop ? (
        <div ref={bottomBar} className="pointer-events-none fixed inset-x-0 bottom-0 z-20 px-6 pb-4">
          <div className="pointer-events-auto mx-auto w-full max-w-6xl">
            <MiniPlayer np={np} group={activeGroup} clockOffset={clockOffset} command={command} onError={onError}
              onOpen={() => setPlayerOpen(true)} wide />
          </div>
        </div>
      ) : (
        // 2.11: one floating island – mini player and the Musik | Haus switch in the same glass card
        <div ref={bottomBar} className="pb-safe pointer-events-none fixed inset-x-0 bottom-0 z-20 px-2">
          <div className="pointer-events-auto">
            <MiniPlayer np={np} group={activeGroup} clockOffset={clockOffset} command={command} onError={onError}
              onOpen={() => setPlayerOpen(true)}>
              <nav data-noswipe className="relative grid grid-cols-2 gap-1 border-t border-white/10 p-1.5">
                {[
                  ['home', 'Musik', Music],
                  ['rooms', 'Haus', HomeIcon],
                ].map(([id, label, Icon]) => (
                  <button key={id} type="button" aria-current={tab === id ? 'page' : undefined}
                    onClick={() => { setTab(id); if (id !== 'home') setSearchOpen(false); window.scrollTo({ top: 0 }); }}
                    className={`flex items-center justify-center gap-2 rounded-full py-2 text-sm font-semibold transition duration-300 ${tab === id ? 'bg-white/[0.12] text-white' : 'text-white/55 active:bg-white/5'}`}>
                    <Icon size={19} className={tab === id ? 'text-accent' : ''} />
                    {label}
                  </button>
                ))}
              </nav>
            </MiniPlayer>
          </div>
        </div>
      )}

      <BigPlayer open={playerOpen} onClose={closePlayer} wide={desktop} nowPlaying={nowPlaying(!desktop)}
        np={np} lyrics={lyrics} lyricsOn={lyricsOn} clockOffset={clockOffset} state={state} command={command} onError={onError} />
      <InfoSheet open={infoOpen} onClose={() => setInfoOpen(false)} state={state} connected={connected}
        command={command} onError={onError} tabletMode={tabletMode} setTabletMode={setTabletMode} />
      <SetupWizard open={setupOpen} onClose={() => setSetupOpen(false)} state={state} onError={onError} />
      <Screensaver enabled={tabletMode} np={np} groupName={activeGroup?.name} lyrics={lyrics} clockOffset={clockOffset}
        state={state} command={command} onError={onError} />

      {volHud && (
        <div role="status" aria-live="polite"
          className="glass-strong pop-in pt-safe fixed left-1/2 top-3 z-[60] flex w-[min(86vw,320px)] -translate-x-1/2 items-center gap-3 rounded-2xl px-4 py-3 shadow-xl">
          <Volume size={20} className="shrink-0 text-accent" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-semibold text-white/70">{volHud.name}</span>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-white/15">
              <span className="block h-full rounded-full bg-accent transition-[width] duration-100" style={{ width: `${volHud.v}%` }} />
            </span>
          </span>
          <span className="w-9 text-right text-lg font-bold tabular-nums">{volHud.v}</span>
        </div>
      )}
      {toast && (
        <div className="animate-in fixed left-1/2 z-50 -translate-x-1/2 rounded-full bg-red-500/90 px-5 py-2.5 text-sm font-medium text-pure-white shadow-xl"
          style={{ bottom: 'calc(var(--bottom-h, 9rem) + 0.75rem)' }}>
          {toast}
        </div>
      )}
    </div>
  );
}
