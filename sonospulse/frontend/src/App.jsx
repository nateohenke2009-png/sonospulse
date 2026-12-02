import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Backdrop from './components/Backdrop.jsx';
import BigPlayer from './components/BigPlayer.jsx';
import HouseView from './components/House.jsx';
import MiniPlayer from './components/MiniPlayer.jsx';
import MusicBrowser from './components/MusicBrowser.jsx';
import { Chevron, Expand, HomeIcon, Info, Rooms } from './components/Icons.jsx';
import InfoSheet from './components/InfoSheet.jsx';
import Screensaver, { useTabletMode } from './components/Screensaver.jsx';
import NowPlaying from './components/NowPlaying.jsx';
import { useLyrics } from './components/Lyrics.jsx';
import RoomsPanel from './components/RoomsPanel.jsx';
import { useSonosPulse } from './hooks/useSonosPulse.js';
import { artUrl } from './lib/api.js';
import { accentFor, dominantColor } from './lib/color.js';
import { useTheme } from './lib/theme.js';
import { groupNow } from './lib/groups.js';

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

function GroupPicker({ state, command, onError }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const groups = state?.groups ?? [];
  const active = groups.find((g) => g.id === state?.active_group);
  useEffect(() => {
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  if (!groups.length) return null;
  return (
    <div ref={ref} className="relative">
      <button type="button" onClick={() => setOpen((o) => !o)}
        className="chip glass max-w-[52vw] py-2 text-sm text-white/90 transition active:scale-95">
        <span className="truncate">{active?.name ?? 'Gruppe wählen'}</span><Chevron />
      </button>
      {open && (
        <div className="glass-strong pop-in absolute left-0 top-full z-30 mt-2 w-64 origin-top-left overflow-hidden rounded-2xl bg-ink/95 p-1.5">
          {groups.map((g) => (
            <button key={g.id} type="button"
              onClick={() => { setOpen(false); command('activate_group', { uid: g.id }).catch(onError); }}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left text-sm transition hover:bg-white/10 ${g.id === active?.id ? 'bg-white/10' : ''}`}>
              <span className="min-w-0">
                <span className="block truncate font-medium">{g.name}</span>
                {groupNow(g, state).playing && groupNow(g, state).title && (
                  <span className="block truncate text-xs text-white/45">
                    {groupNow(g, state).title}{g.zoneName ? ` · ${g.zoneName}` : ''}
                  </span>
                )}
              </span>
              {groupNow(g, state).playing && <span className="ml-2 h-2 w-2 shrink-0 rounded-full bg-accent" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const { state: rawState, connected, command, clockOffset } = useSonosPulse();
  const state = useMemo(() => withZones(rawState), [rawState]);
  const desktop = useIsDesktop();
  const [tab, setTab] = useState('home');
  const [view, setView] = useState(() => localStorage.getItem('sonospulse.view') || 'home'); // 2.5: Start | Haus (tablet)
  const switchView = (v) => { setView(v); localStorage.setItem('sonospulse.view', v); window.scrollTo({ top: 0 }); };
  const [playerOpen, setPlayerOpen] = useState(false); // 2.4: big player over everything
  const [infoOpen, setInfoOpen] = useState(false);
  const [toast, setToast] = useState(null);
  useKioskWakeLock();
  const [tabletMode, setTabletMode] = useTabletMode();
  const [, , theme] = useTheme(); // 2.6: light / dark

  const np = state?.now_playing ?? {};
  const lyrics = useLyrics(np);
  const cover = artUrl(np.cover);
  const activeGroup = state?.groups?.find((g) => g.id === state?.active_group);
  const sleepTimer = (state?.sleep_timers ?? []).find(
    (t) => t.group === activeGroup?.id || activeGroup?.members.includes(t.group),
  );

  useEffect(() => {
    let alive = true;
    dominantColor(cover).then((rgb) => {
      if (alive) document.documentElement.style.setProperty('--accent', accentFor(rgb, theme));
    });
    return () => { alive = false; };
  }, [cover, theme]);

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

  const header = (
    <header className="flex items-center justify-between gap-3 px-3 pb-2 pt-2.5 sm:px-4">
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex items-center gap-2">
          <img src="./icon.svg" alt="" className="h-8 w-8 rounded-lg" />
          <span className="hidden text-lg font-bold tracking-tight sm:inline">SonosPulse</span>
        </div>
        <GroupPicker state={state} command={command} onError={onError} />
        {desktop && (
          <div className="segmented ml-2 flex gap-1 rounded-full p-1">
            {[['home', 'Start'], ['house', 'Haus']].map(([id, label]) => (
              <button key={id} type="button" onClick={() => switchView(id)}
                className={`rounded-full px-4 py-1.5 text-sm font-semibold transition ${view === id ? 'bg-white text-black shadow-md shadow-pure-black/25' : 'text-white/60 hover:text-white'}`}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="flex items-center gap-1">
        <span title={connected ? 'Live verbunden' : 'Verbinde …'}
          className={`mr-2 h-2.5 w-2.5 rounded-full ${connected ? 'bg-emerald-400 shadow-[0_0_10px] shadow-emerald-400/70' : 'animate-pulse bg-amber-400'}`} />
        <button type="button" aria-label="Vollbild" onClick={fullscreen} className="btn-icon h-11 w-11"><Expand /></button>
        <button type="button" aria-label="System" onClick={() => setInfoOpen(true)} className="btn-icon h-11 w-11"><Info /></button>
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
      queue={state?.queue} lyrics={lyrics} />
  );

  // 2.10.4: the whole page scrolls (also behind the glass bars); the music search + tabs sit in the top bar
  const showMusic = desktop ? view !== 'house' : tab === 'home';
  return (
    <div className="min-h-full">
      <Backdrop cover={cover} />

      <main className="px-4 sm:px-6"
        style={{ paddingTop: 'calc(var(--top-h, 8rem) + 0.75rem)', paddingBottom: 'calc(var(--bottom-h, 9rem) + 1rem)' }}>
        <div className="mx-auto w-full max-w-6xl">
          {showMusic ? (
            <MusicBrowser state={state} np={np} command={command} onError={onError} topSlot={topSlot} />
          ) : desktop ? (
            <HouseView state={state} command={command} onError={onError} />
          ) : (
            <>
              <HouseView state={state} command={command} onError={onError} maxH="55vh" />
              <div className="mt-6"><RoomsPanel state={state} command={command} onError={onError} /></div>
            </>
          )}
        </div>
      </main>

      {/* 2.10.5: the top bar floats like the mini player – a rounded glass card with a gap all round */}
      <div ref={topBar} className="pt-safe pointer-events-none fixed inset-x-0 top-0 z-20 px-2 transition-transform duration-300 ease-soft lg:px-6"
        style={{ transform: topHidden ? 'translateY(calc(-100% - 8px))' : 'none' }}>
        <div className="glass-strong pointer-events-auto relative mx-auto w-full max-w-6xl rounded-[22px]">
          {header}
          <div ref={setTopSlot} className="px-3 empty:hidden sm:px-4" />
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
        <div ref={bottomBar} className="pointer-events-none fixed inset-x-0 bottom-0 z-20">
          <div className="pointer-events-auto px-2 pb-2">
            <MiniPlayer np={np} group={activeGroup} clockOffset={clockOffset} command={command} onError={onError}
              onOpen={() => setPlayerOpen(true)} />
          </div>
          <nav className="glass-strong pb-safe pointer-events-auto grid grid-cols-2 border-x-0 border-b-0">
            {[
              ['home', 'Start', HomeIcon],
              ['rooms', 'Haus', Rooms],
            ].map(([id, label, Icon]) => (
              <button key={id} type="button" onClick={() => { setTab(id); window.scrollTo({ top: 0 }); }}
                className={`flex flex-col items-center gap-1 py-2 text-xs font-semibold transition ${tab === id ? 'text-white' : 'text-white/45'}`}>
                <span className={`flex h-8 w-16 items-center justify-center rounded-full transition duration-300 ${tab === id ? 'bg-white/15' : ''}`}>
                  <Icon size={22} />
                </span>
                {label}
              </button>
            ))}
          </nav>
        </div>
      )}

      <BigPlayer open={playerOpen} onClose={closePlayer} wide={desktop} nowPlaying={nowPlaying(!desktop)}
        np={np} lyrics={lyrics} clockOffset={clockOffset} state={state} command={command} onError={onError} />
      <InfoSheet open={infoOpen} onClose={() => setInfoOpen(false)} state={state} connected={connected}
        command={command} onError={onError} tabletMode={tabletMode} setTabletMode={setTabletMode} />
      <Screensaver enabled={tabletMode} np={np} groupName={activeGroup?.name} lyrics={lyrics} clockOffset={clockOffset}
        state={state} command={command} onError={onError} />

      {toast && (
        <div className="animate-in fixed left-1/2 z-50 -translate-x-1/2 rounded-full bg-red-500/90 px-5 py-2.5 text-sm font-medium text-pure-white shadow-xl"
          style={{ bottom: 'calc(var(--bottom-h, 9rem) + 0.75rem)' }}>
          {toast}
        </div>
      )}
    </div>
  );
}
