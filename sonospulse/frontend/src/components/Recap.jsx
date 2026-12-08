import { useEffect, useState } from 'react';
import { apiGet, artUrl } from '../lib/api.js';
import { featureOn } from '../lib/features.js';
import { getOwner } from '../lib/owner.js';
import { Sheet } from './Controls.jsx';
import { Chevron, Close, Disc, Music } from './Icons.jsx';

// 2.21: "Dein November" – the monthly recap from the listening diary (backend diary.py).
// On Home during the first week of a month, otherwise in ⚙ Einstellungen.

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const DAYS = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];
const SEEN_KEY = 'sonospulse.recap-seen';

export const monthName = (m) => (m ? MONTHS[Number(m.slice(5, 7)) - 1] : '');
const monthLabel = (m) => (m ? `${monthName(m)} ${m.slice(0, 4)}` : '');

export function fmtListen(min) {
  if (!min) return '0 Min.';
  if (min < 60) return `${min} Min.`;
  const h = Math.floor(min / 60);
  const r = min % 60;
  return r && h < 10 ? `${h} Std. ${r} Min.` : `${h} Std.`;
}

/** time of day the household (or person) listens most */
export function peakTime(hours) {
  if (!hours?.some(Boolean)) return null;
  const h = hours.indexOf(Math.max(...hours));
  const part = h < 5 ? 'nachts' : h < 11 ? 'morgens' : h < 14 ? 'mittags' : h < 18 ? 'nachmittags' : h < 22 ? 'abends' : 'spätabends';
  return { hour: h, part, label: `${part} (${h}–${h + 1} Uhr)` };
}

function useRecap(open, month, user) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    setError(null);
    const q = new URLSearchParams();
    if (month) q.set('month', month);
    if (user) q.set('user', user);
    apiGet(`recap?${q}`).then((d) => alive && setData(d)).catch((e) => alive && setError(e.message));
    return () => { alive = false; };
  }, [open, month, user]);
  return [data, error];
}

/** Home: "Dein November ist da" – the first week of a month, until it is opened or closed. */
export function RecapBanner({ state, onOpen }) {
  const on = featureOn(state, 'recap') && new Date().getDate() <= 7;
  const [seen, setSeen] = useState(() => localStorage.getItem(SEEN_KEY));
  const [data] = useRecap(on, null, getOwner() || null);
  // 2.21.2: only a finished month is "da" – on a new install the server falls back to the running month
  const d = new Date();
  const running = data?.month === `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  if (!on || !data?.plays || seen === data.month || running) return null;
  const mark = () => {
    localStorage.setItem(SEEN_KEY, data.month);
    setSeen(data.month);
  };
  const cover = data.top_songs?.[0]?.cover;
  return (
    <div className="dark-scope animate-in relative mb-7 overflow-hidden rounded-[24px] shadow-tile ring-1 ring-white/10">
      <div className="absolute inset-0 bg-gradient-to-br from-accent via-accent/70 to-pure-black/90" />
      {cover && <img src={artUrl(cover)} alt="" aria-hidden className="absolute -right-6 -top-6 h-44 w-44 rotate-12 rounded-3xl object-cover opacity-60 blur-[1px]" />}
      <div className="absolute inset-0 bg-gradient-to-r from-pure-black/70 via-pure-black/40 to-transparent" />
      <button type="button" onClick={() => { mark(); onOpen(data.month); }} className="relative flex w-full flex-col items-start gap-1 p-5 text-left text-pure-white">
        <span className="text-xs font-semibold uppercase tracking-widest text-white/80">Dein Monatsrückblick</span>
        <span className="text-3xl font-bold tracking-tight">Dein {monthName(data.month)} ist da</span>
        <span className="text-sm text-white/85">{fmtListen(data.minutes)} Musik · {data.songs} Songs · Lieblingsraum {data.rooms?.[0]?.name ?? '—'}</span>
        <span className="mt-2 inline-flex items-center gap-1 rounded-full bg-pure-white px-4 py-1.5 text-sm font-bold text-pure-black">
          Ansehen <Chevron size={16} className="-rotate-90" />
        </span>
      </button>
      <button type="button" aria-label="Rückblick ausblenden" onClick={mark}
        className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-pure-black/40 text-pure-white">
        <Close size={16} />
      </button>
    </div>
  );
}

function Bars({ values, labels, highlight }) {
  const max = Math.max(1, ...values);
  return (
    <div>
      <div className="flex h-24 items-end gap-[3px]" aria-hidden>
        {values.map((v, i) => (
          <div key={i} className={`flex-1 rounded-t-[4px] ${i === highlight ? 'bg-accent' : 'bg-white/25'}`}
            style={{ height: `${Math.max(v ? 6 : 2, (v / max) * 100)}%` }} />
        ))}
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-white/55">{labels.map((l) => <span key={l}>{l}</span>)}</div>
    </div>
  );
}

function Stat({ value, label }) {
  return (
    <div className="surface rounded-2xl px-3 py-2.5 text-center">
      <div className="text-2xl font-bold tabular-nums tracking-tight">{value}</div>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-white/55">{label}</div>
    </div>
  );
}

const subhead = 'mb-2 mt-6 text-[11px] font-semibold uppercase tracking-widest text-white/55';

export default function RecapSheet({ open, onClose, state, initialMonth = null, onError }) {
  const users = state?.users ?? [];
  const [month, setMonth] = useState(initialMonth);
  const [user, setUser] = useState(() => getOwner() || '');
  const [data, error] = useRecap(open, month, user);
  const [sharing, setSharing] = useState(false);
  useEffect(() => { if (open) setMonth(initialMonth); }, [open, initialMonth]);

  const nameOf = (id) => users.find((u) => u.id === id)?.name ?? 'Unbekannt';
  const who = user ? nameOf(user) : 'Ganzes Haus';
  const people = [...new Set([...(user ? [user] : []), ...(data?.users ?? [])])];
  const months = data?.months ?? [];
  const mi = data ? months.indexOf(data.month) : -1;
  const peak = peakTime(data?.hours);
  const wd = data?.weekdays ?? [];
  const topDay = wd.some(Boolean) ? wd.indexOf(Math.max(...wd)) : -1;
  const top = data?.top_songs?.[0];

  const share = async () => {
    setSharing(true);
    try {
      const blob = await recapImage(data, who);
      const file = new File([blob], `sonospulse-${data.month}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: `Mein ${monthName(data.month)} mit SonosPulse` });
      } else {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = file.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      }
    } catch (e) {
      if (e?.name !== 'AbortError') onError?.(e);
    } finally {
      setSharing(false);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title="Monatsrückblick">
      <div className="scroll-row -mx-1 mb-3 flex gap-1.5 overflow-x-auto px-1 pb-1">
        {['', ...people].map((id) => (
          <button key={id || 'house'} type="button" onClick={() => setUser(id)}
            className={`chip shrink-0 px-3.5 py-1.5 text-sm transition ${user === id ? 'bg-accent text-black' : 'bg-white/10 text-white/80 ring-1 ring-white/10'}`}>
            {id ? nameOf(id) : 'Ganzes Haus'}
          </button>
        ))}
      </div>

      {error && <p className="rounded-2xl bg-red-500/15 p-3 text-sm text-red-200">{error}</p>}
      {!data && !error && <div className="skeleton h-64 rounded-[24px]" />}

      {data && (
        <div className="animate-in" key={`${data.month}-${user}`}>
          <div className="dark-scope relative overflow-hidden rounded-[24px] p-5 text-pure-white ring-1 ring-white/10">
            <div className="absolute inset-0 bg-gradient-to-br from-accent via-accent/60 to-pure-black" />
            {top?.cover && <img src={artUrl(top.cover)} alt="" aria-hidden className="absolute inset-0 h-full w-full scale-110 object-cover opacity-30 blur-xl" />}
            <div className="absolute inset-0 bg-gradient-to-t from-pure-black/75 to-pure-black/10" />
            <div className="relative">
              <div className="flex items-center justify-between">
                <button type="button" aria-label="Monat davor" disabled={mi < 0 || mi >= months.length - 1}
                  onClick={() => setMonth(months[mi + 1])} className="btn-icon h-9 w-9 bg-pure-black/30 disabled:opacity-30">
                  <Chevron size={18} className="rotate-90" />
                </button>
                <span className="text-xs font-semibold uppercase tracking-widest text-white/85">{who}</span>
                <button type="button" aria-label="Monat danach" disabled={mi <= 0}
                  onClick={() => setMonth(months[mi - 1])} className="btn-icon h-9 w-9 bg-pure-black/30 disabled:opacity-30">
                  <Chevron size={18} className="-rotate-90" />
                </button>
              </div>
              <h3 className="mt-3 text-4xl font-bold tracking-tight">Dein {monthName(data.month)}</h3>
              <p className="text-sm text-white/80">{monthLabel(data.month)}</p>
              <div className="mt-5 text-5xl font-bold leading-none tabular-nums tracking-tight sm:text-6xl">{fmtListen(data.minutes)}</div>
              <p className="text-sm text-white/85">Musik gehört{data.days_active ? ` an ${data.days_active} Tagen` : ''}</p>
            </div>
          </div>

          {!data.plays ? (
            <div className="surface mt-4 rounded-2xl p-5 text-center text-sm text-white/65">
              <Music size={28} className="mx-auto mb-2 text-white/40" />
              Noch nichts gehört in diesem Monat{user ? ` von ${who}` : ''}. Jeder Song zählt ab 30 Sekunden –
              wer Musik in SonosPulse startet, bekommt sie in seinen Rückblick.
            </div>
          ) : (
            <>
              <div className="mt-3 grid grid-cols-3 gap-2">
                <Stat value={data.plays} label="Songs" />
                <Stat value={data.artists_count} label="Künstler" />
                <Stat value={data.rooms?.length ?? 0} label="Räume" />
              </div>

              {top && (
                <>
                  <h4 className={subhead}>Dein Song des Monats</h4>
                  <div className="surface flex items-center gap-4 rounded-2xl p-3">
                    {top.cover ? <img src={artUrl(top.cover)} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover shadow-cover" />
                      : <span className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-white/10 text-white/40"><Disc size={32} /></span>}
                    <div className="min-w-0">
                      <div className="line-clamp-2 text-lg font-bold leading-tight">{top.title}</div>
                      <div className="truncate text-sm text-white/65">{top.artist}</div>
                      <div className="mt-1 text-xs font-semibold text-white/70">{top.plays}× gehört · {fmtListen(Math.round(top.secs / 60))}</div>
                    </div>
                  </div>
                </>
              )}

              {data.top_songs.length > 1 && (
                <>
                  <h4 className={subhead}>Top-Songs</h4>
                  <ol className="flex flex-col gap-1">
                    {data.top_songs.slice(0, 5).map((s, i) => (
                      <li key={`${s.title}-${s.artist}`} className="flex items-center gap-3 rounded-xl px-1 py-1.5">
                        <span className="w-5 text-right text-sm font-bold tabular-nums text-white/55">{i + 1}</span>
                        {s.cover ? <img src={artUrl(s.cover)} alt="" className="h-10 w-10 shrink-0 rounded-lg object-cover" loading="lazy" />
                          : <span className="h-10 w-10 shrink-0 rounded-lg bg-white/10" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-semibold">{s.title}</span>
                          <span className="block truncate text-xs text-white/60">{s.artist}</span>
                        </span>
                        <span className="text-xs tabular-nums text-white/60">{s.plays}×</span>
                      </li>
                    ))}
                  </ol>
                </>
              )}

              {data.top_artists.length > 0 && (
                <>
                  <h4 className={subhead}>Top-Künstler</h4>
                  <div className="flex flex-col gap-2">
                    {data.top_artists.map((a) => (
                      <div key={a.name}>
                        <div className="flex justify-between text-sm"><span className="truncate font-semibold">{a.name}</span><span className="text-white/60">{fmtListen(a.minutes)}</span></div>
                        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
                          <div className="h-full rounded-full bg-accent" style={{ width: `${(a.minutes / Math.max(1, data.top_artists[0].minutes)) * 100}%` }} />
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}

              {data.rooms.length > 0 && (
                <>
                  <h4 className={subhead}>Lieblingsraum</h4>
                  <div className="surface rounded-2xl p-4">
                    <div className="text-2xl font-bold tracking-tight">{data.rooms[0].name}</div>
                    <div className="text-sm text-white/60">{fmtListen(data.rooms[0].minutes)}
                      {data.rooms.length > 1 && ` · danach ${data.rooms.slice(1, 3).map((r) => r.name).join(', ')}`}</div>
                  </div>
                </>
              )}

              <h4 className={subhead}>Wann du hörst</h4>
              <div className="surface rounded-2xl p-4">
                {peak && <p className="mb-3 text-sm">Am liebsten <b>{peak.label}</b>{topDay >= 0 && <> – und am meisten am <b>{['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'][topDay]}</b></>}.</p>}
                <Bars values={data.hours} labels={['0', '6', '12', '18', '24']} highlight={peak?.hour} />
                <div className="mt-4"><Bars values={wd} labels={DAYS} highlight={topDay} /></div>
              </div>
              {data.best_day && (
                <p className="mt-3 text-center text-sm text-white/60">
                  Rekordtag: der {data.best_day.day}. {monthName(data.month)} mit {fmtListen(data.best_day.minutes)} Musik.
                </p>
              )}

              <button type="button" onClick={share} disabled={sharing}
                className="mt-5 w-full rounded-2xl bg-accent py-3 font-bold text-black transition active:scale-[0.98] disabled:opacity-50">
                {sharing ? 'Bild wird erstellt …' : 'Als Bild teilen'}
              </button>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

// ---------------------------------------------------------------------------------- share image
function loadImg(src) {
  return new Promise((resolve) => {
    if (!src) { resolve(null); return; }
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function fit(ctx, text, max) {
  let t = text;
  while (t.length > 1 && ctx.measureText(t).width > max) t = t.slice(0, -1);
  return t === text ? t : `${t.trimEnd()}…`;
}

/** 1080×1350 picture (Instagram-sized) – drawn by hand, no extra library. Covers come through the same-origin proxy. */
async function recapImage(d, who) {
  const W = 1080;
  const H = 1350;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d');
  const accent = `rgb(${getComputedStyle(document.documentElement).getPropertyValue('--accent').trim().split(/\s+/).join(',')})`;
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, accent);
  g.addColorStop(0.55, '#141018');
  g.addColorStop(1, '#050507');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = 'rgba(0,0,0,0.28)'; // white text stays readable on a pale cover colour
  ctx.fillRect(0, 0, W, H);
  const font = (w, s) => `${w} ${s}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.fillStyle = '#fff';
  ctx.font = font(600, 34);
  ctx.globalAlpha = 0.85;
  ctx.fillText(`SONOSPULSE · ${who.toUpperCase()}`, 80, 120);
  ctx.globalAlpha = 1;
  ctx.font = font(800, 104);
  ctx.fillText(`Dein ${monthName(d.month)}`, 80, 240);
  let size = 150; // "123 Std." fits big, "7 Std. 56 Min." gets smaller
  ctx.font = font(800, size);
  while (size > 70 && ctx.measureText(fmtListen(d.minutes)).width > W - 160) ctx.font = font(800, (size -= 6));
  ctx.fillText(fmtListen(d.minutes), 80, 420);
  ctx.font = font(500, 38);
  ctx.globalAlpha = 0.85;
  ctx.fillText(`Musik · ${d.plays} Songs · ${d.artists_count} Künstler`, 80, 480);
  ctx.globalAlpha = 1;

  const top = d.top_songs?.[0];
  const img = await loadImg(top?.cover ? artUrl(top.cover) : '');
  let y = 560;
  if (top) {
    if (img) {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect?.(80, y, 260, 260, 28);
      ctx.clip();
      ctx.drawImage(img, 80, y, 260, 260);
      ctx.restore();
    }
    const x = img ? 380 : 80;
    ctx.font = font(600, 30);
    ctx.globalAlpha = 0.75;
    ctx.fillText('SONG DES MONATS', x, y + 60);
    ctx.globalAlpha = 1;
    ctx.font = font(800, 54);
    ctx.fillText(fit(ctx, top.title, W - x - 80), x, y + 130);
    ctx.font = font(500, 38);
    ctx.globalAlpha = 0.8;
    ctx.fillText(fit(ctx, top.artist, W - x - 80), x, y + 185);
    ctx.fillText(`${top.plays}× gehört`, x, y + 240);
    ctx.globalAlpha = 1;
    y += 330;
  }
  ctx.font = font(600, 30);
  ctx.globalAlpha = 0.75;
  ctx.fillText('TOP-SONGS', 80, y + 20);
  ctx.globalAlpha = 1;
  (d.top_songs ?? []).slice(1, 5).forEach((s, i) => {
    const yy = y + 80 + i * 66;
    ctx.font = font(800, 40);
    ctx.fillText(`${i + 2}`, 80, yy);
    ctx.font = font(600, 40);
    ctx.fillText(fit(ctx, `${s.title} · ${s.artist}`, W - 220), 140, yy);
  });
  const peak = peakTime(d.hours);
  ctx.font = font(500, 34);
  ctx.globalAlpha = 0.85;
  const foot = [d.rooms?.[0] && `Lieblingsraum: ${d.rooms[0].name}`, peak && `am liebsten ${peak.part}`].filter(Boolean).join(' · ');
  ctx.fillText(fit(ctx, foot, W - 160), 80, H - 80);
  ctx.globalAlpha = 1;
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('Bild konnte nicht erstellt werden'))), 'image/png'));
}
