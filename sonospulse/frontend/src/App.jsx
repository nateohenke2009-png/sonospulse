import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import BigPlayer from './components/BigPlayer.jsx';
import HousePage from './components/HousePage.jsx';
import MiniPlayer from './components/MiniPlayer.jsx';
import MusicBrowser, { SOURCES } from './components/MusicBrowser.jsx';
import { Gear, HomeIcon, Music, Search, Volume } from './components/Icons.jsx';
import InfoSheet from './components/InfoSheet.jsx';
import SetupWizard, { useSetupWizard } from './components/SetupWizard.jsx';
import Screensaver, { useTabletMode } from './components/Screensaver.jsx';
import { RoomPicker } from './components/RoomList.jsx';
import { useLyrics } from './components/Lyrics.jsx';
import { Lamp } from './components/ui.jsx';
import { featureOn } from './lib/features.js';
import { useSonosPulse } from './hooks/useSonosPulse.js';
import { artUrl } from './lib/api.js';
import { dominantColor, playerTones } from './lib/color.js';
import { useBack } from './lib/back.js';
import { META, useTheme } from './lib/theme.js';
import { useMyRoom, withNames } from './lib/myroom.js';
import { useQuiet } from './lib/quiet.js';
import { needsReload } from './lib/reload.js';
import { allRooms } from './lib/rooms.js';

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

const PAGES = [['music', 'Musik', Music], ['house', 'Haus', HomeIcon], ['search', 'Suche', Search]];

/** The left column on tablets and computers: pages, music sources, and every room with its lamp. */
function SideBar({ page, setPage, source, setSource, sources, state, command, onError, onSettings }) {
  const rooms = allRooms(state);
  const item = (on) => `flex min-h-[44px] w-full items-center gap-3 rounded-md px-3 text-left text-body font-semibold transition ${on ? 'bg-fill-2 text-fg' : 'text-fg-2 hover:text-fg'}`;
  return (
    <aside className="fixed inset-y-0 left-0 z-20 flex w-60 flex-col border-r border-line pt-safe" style={{ paddingBottom: 'var(--bottom-h, 5rem)' }}>
      <nav aria-label="Bereiche" className="shrink-0 px-3 pt-5">
        {[PAGES[2], PAGES[1]].map(([id, label, Icon]) => (
          <button key={id} type="button" aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)} className={item(page === id)}><Icon size={20} /> {label}</button>
        ))}
        <h2 className="label mb-1 mt-4 px-3">Musik</h2>
        {sources.map(([id, label]) => (
          <button key={id} type="button" aria-current={page === 'music' && source === id ? 'page' : undefined}
            onClick={() => { setPage('music'); setSource(id); }} className={item(page === 'music' && source === id)}>{label}</button>
        ))}
      </nav>
      <div className="scroll-thin mt-4 min-h-0 flex-1 overflow-y-auto px-3">
        <h2 className="label mb-1 px-3">Dein Raum</h2>
        {rooms.map((r) => (
          <button key={r.key} type="button" disabled={r.offline} aria-pressed={r.mine} onClick={() => command('activate_group', { uid: r.uid }).catch(onError)}
            title={r.now.playing ? `${r.now.title}${r.now.artist ? ` · ${r.now.artist}` : ''}` : undefined}
            className={`${item(r.mine)} disabled:opacity-50`}>
            <Lamp on={r.now.playing} /> <span className="truncate">{r.name}</span>
          </button>
        ))}
      </div>
      <div className="shrink-0 px-3 py-2">
        <button type="button" onClick={onSettings} className={item(false)}><Gear size={20} /> Einstellungen</button>
      </div>
    </aside>
  );
}

export default function App() {
  const { state: rawState, connected, command: send, clockOffset } = useSonosPulse();
  const zoned = useMemo(() => withNames(withZones(rawState)), [rawState]); // 2.16: Verbund names everywhere
  // 2.12: this device's own room – state.active_group / now_playing / queue below mean "my room"
  const { myState: state, cmd: command, solo, setSolo } = useMyRoom(zoned, send);
  // 2.12.1: the server runs a newer version than this page (e.g. kept alive in the app) -> reload once
  const serverVersion = rawState?.version;
  useEffect(() => { if (needsReload(serverVersion)) window.location.reload(); }, [serverVersion]);
  const wide = useIsDesktop();
  // a wall tablet that was left on the house comes back to the house; a phone always starts with the music
  const [page, setPageRaw] = useState(() => (wide && localStorage.getItem('sonospulse.view') === 'house' ? 'house' : 'music'));
  const [pickedSource, setSource] = useState('home');
  const sources = SOURCES.filter(([id]) => id === 'home' || featureOn(state, id)); // 2.18: switched off -> no tab
  const source = sources.some(([id]) => id === pickedSource) ? pickedSource : 'home';
  const [searchTick, setSearchTick] = useState(0); // the search tab tapped again: back into the field
  const scrolls = useRef({}); // every page keeps its place
  const setPage = (id, focus = true) => {
    if (id === 'search' && focus) setSearchTick((n) => n + 1);
    if (id === page) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
    scrolls.current[page] = window.scrollY;
    setPageRaw(id);
    localStorage.setItem('sonospulse.view', id === 'house' ? 'house' : 'home');
    requestAnimationFrame(() => window.scrollTo({ top: scrolls.current[id] ?? 0 }));
  };
  useBack(page !== 'music', () => setPage('music')); // back from house or search leads to the start page
  const [playerOpen, setPlayerOpen] = useState(false); // 2.4: big player over everything
  const [roomsOpen, setRoomsOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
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
  const sleepTimer = (state?.sleep_timers ?? []).find((t) => t.group === activeGroup?.id || activeGroup?.members.includes(t.group));

  // 3.0: only the big player takes a colour from the cover; the page itself stays neutral
  const [tones, setTones] = useState(() => playerTones('120 120 126'));
  useEffect(() => {
    let alive = true;
    dominantColor(cover).then((rgb) => alive && setTones(playerTones(rgb)));
    return () => { alive = false; };
  }, [cover]);
  useEffect(() => {
    const hex = (t) => `#${t.split(' ').map((v) => Number(v).toString(16).padStart(2, '0')).join('')}`;
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', playerOpen ? hex(tones.page) : META[theme]);
    try { window.SonosPulseApp?.setDarkBars?.(playerOpen || theme === 'dark'); } catch { /* not in the app */ }
  }, [playerOpen, tones, theme]);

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

  // one place for messages: what went wrong stays a little longer than what worked
  const toastTimer = useRef(null);
  const say = useCallback((text, bad = false) => {
    setToast({ text, bad });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), bad ? 5000 : 2500);
  }, []);
  const onError = useCallback((e) => say(e?.message || String(e), true), [say]);

  // 3.0: a song broke off or could not start by itself – the server names it, every device of the room says so once
  const problem = state?.queue?.problem;
  const told = useRef(null);
  useEffect(() => {
    if (problem?.id && told.current !== problem.id) { told.current = problem.id; say(problem.text, true); }
  }, [problem?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const quiet = useQuiet(state, command, onError);
  const bottomBar = useBarVar('--bottom-h');
  const closePlayer = useCallback(() => setPlayerOpen(false), []);
  const openRooms = useCallback(() => setRoomsOpen(true), []);
  const setVolume = activeGroup ? (v, phase) => command('group_volume', { coordinator: activeGroup.id, volume: v, phase }).catch(onError) : null;
  // a short hiccup is nobody's business: only say something when it lasts
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (connected) { setLost(false); return undefined; }
    const t = setTimeout(() => setLost(true), 2500);
    return () => clearTimeout(t);
  }, [connected]);
  const player = { np, group: activeGroup, clockOffset, command, onError };

  return (
    <div className="min-h-full bg-page">
      {wide && <SideBar page={page} setPage={setPage} source={source} setSource={setSource} sources={sources} state={state}
        command={command} onError={onError} onSettings={() => setSettingsOpen(true)} />}
      <main className={`pt-safe ${wide ? 'pl-60' : ''}`} style={{ paddingBottom: 'calc(var(--bottom-h, 8rem) + 2rem)' }}>
        <div className="mx-auto w-full max-w-[1240px] px-page">
          {/* the music page stays in place behind the others – coming back is instant */}
          <div hidden={page === 'house'}>
            <MusicBrowser state={state} np={np} command={command} onError={onError} onNotice={say} wide={wide} page={page} source={source}
              setSource={setSource} sources={sources} searchTick={searchTick} quiet={quiet} onSettings={() => setSettingsOpen(true)}
              goSearch={(focus) => setPage('search', focus)} />
          </div>
          {page === 'house' && <HousePage state={state} command={command} onError={onError} solo={solo} setSolo={setSolo} quiet={quiet} wide={wide} />}
        </div>
      </main>

      <div ref={bottomBar} className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-line bg-page">
        {lost && <p role="status" className="bg-fill px-page py-1.5 text-meta font-semibold text-fg-2">Keine Verbindung zum Haus. Ich versuche es weiter …</p>}
        <MiniPlayer {...player} onOpen={() => setPlayerOpen(true)} onRooms={openRooms} onVolume={setVolume} wide={wide} ready={Boolean(state?.speakers)} />
        {!wide && (
          <nav aria-label="Bereiche" className="grid grid-cols-3">
            {PAGES.map(([id, label, Icon]) => (
              <button key={id} type="button" aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}
                className={`flex h-[54px] flex-col items-center justify-center gap-0.5 text-meta font-semibold transition ${page === id ? 'text-fg' : 'text-fg-2'}`}>
                <Icon size={22} strokeWidth={page === id ? 2.25 : 1.75} /> {label}
              </button>
            ))}
          </nav>
        )}
      </div>

      <BigPlayer {...player} open={playerOpen} onClose={closePlayer} wide={wide} tones={tones} lyrics={lyrics} lyricsOn={lyricsOn} state={state}
        sleepTimer={sleepTimer} sleepOn={featureOn(state, 'sleep')} onVolume={setVolume} solo={solo} setSolo={setSolo} />
      <RoomPicker open={roomsOpen} onClose={() => setRoomsOpen(false)} state={state} command={command} onError={onError} solo={solo} setSolo={setSolo}
        onDone={() => setRoomsOpen(false)} />
      <InfoSheet open={settingsOpen} onClose={() => setSettingsOpen(false)} state={state} connected={connected}
        command={command} onError={onError} tabletMode={tabletMode} setTabletMode={setTabletMode} />
      <SetupWizard open={setupOpen} onClose={() => setSetupOpen(false)} state={state} onError={onError} />
      <Screensaver enabled={tabletMode} np={np} lyrics={lyrics} clockOffset={clockOffset}
        state={state} command={command} onError={onError} />

      {volHud && (
        <div role="status" aria-live="polite" className="animate-in fixed left-1/2 top-4 z-[60] flex w-[min(86vw,320px)] -translate-x-1/2 items-center gap-3 rounded-md bg-fg px-4 py-3 text-page">
          <Volume size={20} className="shrink-0" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-meta font-semibold">{volHud.name}</span>
            <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-page/25"><span className="block h-full bg-page" style={{ width: `${volHud.v}%` }} /></span>
          </span>
          <span className="w-9 text-right text-head font-bold tabular-nums">{volHud.v}</span>
        </div>
      )}
      {toast && (
        <div role="status" className="animate-in pointer-events-none fixed inset-x-0 z-[70] flex justify-center px-page" style={{ bottom: 'calc(var(--bottom-h, 8rem) + 12px)' }}>
          <span className="max-w-lg rounded-md bg-fg px-4 py-3 text-body font-semibold text-page">{toast.text}</span>
        </div>
      )}
    </div>
  );
}
