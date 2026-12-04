import { useEffect, useState } from 'react';
import { apiGet, apiPost, artUrl } from '../lib/api.js';
import { copyText } from '../lib/clipboard.js';
import { featureOn } from '../lib/features.js';
import { groupNow, sortGroups } from '../lib/groups.js';
import { isVerbundPart } from '../lib/myroom.js';
import { Sheet, Toggle } from './Controls.jsx';
import { Check, Close, Disc, Minus, Plus } from './Icons.jsx';
import { Qr } from './PhoneApp.jsx';

// 2.21: party / guest mode – the host's side. Guests get a QR code to a small page (Guest.jsx) where they
// can only search and wish songs. Wishes play right after the current song, in the order they came (2.21.1).

const STATUS = {
  pending: ['wartet', 'bg-amber-500/15 text-amber-100'],
  approved: ['kommt', 'bg-emerald-500/15 text-emerald-200'],
  queued: ['in der Liste', 'bg-emerald-500/15 text-emerald-200'],
  played: ['gespielt', 'bg-white/10 text-white/60'],
  rejected: ['abgelehnt', 'bg-white/10 text-white/50'],
};

export function useParty(open, state) {
  const [party, setParty] = useState(null);
  const sig = JSON.stringify(state?.party ?? null);
  useEffect(() => {
    if (!open) return undefined;
    let alive = true;
    const load = () => apiGet('party').then((p) => alive && setParty(p)).catch(() => {});
    load();
    const t = setInterval(load, 5000); // "played" follows the queue
    return () => { alive = false; clearInterval(t); };
  }, [open, sig]);
  return [party, setParty];
}

/** Home: a slim card while a party runs – with the number of wishes that wait for a ✓. */
export function PartyBanner({ state, onOpen }) {
  const p = state?.party;
  if (!p?.active || !featureOn(state, 'party')) return null;
  const room = p.room || state?.speakers?.find((s) => s.uid === p.uid)?.name || '';
  return (
    <button type="button" onClick={onOpen}
      className="surface animate-in mb-6 flex w-full items-center gap-3 rounded-2xl p-3 text-left ring-1 ring-accent/40 transition active:scale-[0.99]">
      <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent text-xl text-black" aria-hidden>🎉</span>
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">Party läuft{room ? ` · ${room}` : ''}</span>
        <span className="block truncate text-xs text-white/60">
          {p.pending ? `${p.pending} ${p.pending === 1 ? 'Wunsch wartet' : 'Wünsche warten'} auf dich` : 'QR-Code zeigen, Wünsche ansehen'}
        </span>
      </span>
      {p.pending > 0 && <span className="min-w-[24px] rounded-full bg-accent px-2 text-center text-sm font-bold leading-6 text-black">{p.pending}</span>}
    </button>
  );
}

function Stepper({ value, onChange }) {
  const set = (v) => onChange(Math.max(0, Math.min(10, v)));
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <span>
        <span className="block font-medium">Wünsche pro Gast</span>
        <span className="block text-xs text-white/55">{value ? `Jeder Gast hat ${value} offene Wünsche` : 'Ohne Grenze'}</span>
      </span>
      <span className="flex items-center gap-1">
        <button type="button" aria-label="Weniger" onClick={() => set(value ? value - 1 : 10)} className="btn-icon h-9 w-9 bg-white/10"><Minus size={16} /></button>
        <span className="w-8 text-center text-lg font-bold tabular-nums">{value || '∞'}</span>
        <button type="button" aria-label="Mehr" onClick={() => set(value >= 10 ? 0 : value + 1)} className="btn-icon h-9 w-9 bg-white/10"><Plus size={16} /></button>
      </span>
    </div>
  );
}

export default function PartySheet({ open, onClose, state, onError }) {
  const [party, setParty] = useParty(open, state);
  // 2.21.1: the party joins what is running – the group this device plays in (a Verbund is one room,
  // rooms playing along come with it). Another group only if you pick one.
  const groups = sortGroups((state?.groups ?? []).filter((g) => !isVerbundPart(g, state)), state);
  const mine = groups.find((g) => g.id === state?.active_group) ?? groups.find((g) => groupNow(g, state).playing) ?? groups[0];
  const pick = mine?.id ?? '';
  const [uid, setUid] = useState(pick);
  const [other, setOther] = useState(false);
  const chosen = groups.find((g) => g.id === uid) ?? mine;
  const chosenNow = chosen ? groupNow(chosen, state) : null;
  const ours = Boolean(chosen && state?.views?.[chosen.id]?.player); // SonosPulse music – wishes join it
  const [approve, setApprove] = useState(false);
  const [max, setMax] = useState(3);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => { if (open && !party?.active) { setUid(pick); setOther(false); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const call = async (path, body) => {
    setBusy(true);
    try {
      const r = await apiPost(path, body);
      setParty(r.result ?? r);
    } catch (e) {
      onError?.(e);
    } finally {
      setBusy(false);
    }
  };
  const wishes = [...(party?.wishes ?? [])].reverse();
  const pending = wishes.filter((w) => w.status === 'pending');
  const done = wishes.filter((w) => w.status !== 'pending');

  return (
    <Sheet open={open} onClose={onClose} title="Party-Modus">
      {!party ? <div className="skeleton h-60 rounded-2xl" /> : !party.active ? (
        <div className="animate-in">
          <p className="text-sm text-white/65">
            Gäste scannen einen QR-Code und wünschen sich Songs. Sie sehen nur die Suche und was läuft –
            keine Lautstärke, keine Räume, keine Einstellungen. Ein Wunsch läuft nach dem aktuellen Song – der Reihe nach.
          </p>
          <div className="surface mt-4 rounded-2xl p-3.5">
            <div className="text-[11px] font-semibold uppercase tracking-widest text-white/55">Die Party läuft in</div>
            <div className="mt-0.5 text-xl font-bold tracking-tight">{chosen?.name ?? '—'}</div>
            <div className="truncate text-sm text-white/65">
              {chosenNow?.title ? `${chosenNow.playing ? 'Läuft gerade' : 'Pausiert'}: ${chosenNow.title}` : 'Noch keine Musik – der erste Wunsch startet sie'}
            </div>
            {chosenNow?.title && !ours && (
              <div className="mt-1 text-xs text-white/55">Das kommt nicht über SonosPulse (z. B. Radio) – der erste Wunsch löst es ab.</div>
            )}
            {groups.length > 1 && (
              <button type="button" onClick={() => setOther(!other)} className="mt-2 text-sm font-semibold text-white/80 underline-offset-2 hover:underline">
                {other ? 'Fertig' : 'Andere Gruppe wählen'}
              </button>
            )}
            {other && (
              <div className="mt-2 flex flex-wrap gap-2">
                {groups.map((g) => (
                  <button key={g.id} type="button" onClick={() => { setUid(g.id); setOther(false); }}
                    className={`chip px-3.5 py-1.5 text-sm transition ${chosen?.id === g.id ? 'bg-accent text-black' : 'bg-white/10 text-white/80 ring-1 ring-white/10'}`}>
                    {groupNow(g, state).playing && <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-current" />}{g.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="mt-4 divide-y divide-white/5">
            <Toggle label="Wünsche erst freigeben" hint="Du tippst ✓ oder ✕, bevor ein Song in die Liste kommt" checked={approve} onChange={setApprove} />
            <Stepper value={max} onChange={setMax} />
          </div>
          <button type="button" disabled={busy || !chosen} onClick={() => call('party/start', { uid: chosen.id, approve, max_wishes: max })}
            className="mt-5 w-full rounded-2xl bg-accent py-3 font-bold text-black transition active:scale-[0.98] disabled:opacity-50">
            🎉 Party starten
          </button>
        </div>
      ) : (
        <div className="animate-in">
          <div className="flex flex-col items-center gap-1 text-center">
            <p className="text-sm text-white/65">Party in <b className="text-white">{party.room}</b> – Gäste scannen das im selben WLAN:</p>
            <div className="mt-2"><Qr text={party.link} label={party.link} /></div>
            <button type="button" onClick={() => copyText(party.link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }).catch(onError)}
              className="mt-1 text-sm font-semibold text-accent">{copied ? 'Kopiert ✓' : 'Link kopieren'}</button>
          </div>

          {pending.length > 0 && (
            <>
              <h4 className="mb-2 mt-5 text-[11px] font-semibold uppercase tracking-widest text-white/55">Wartet auf dich ({pending.length})</h4>
              <ul className="flex flex-col gap-1.5">
                {pending.map((w) => (
                  <WishRow key={w.id} w={w}>
                    <button type="button" aria-label="Ablehnen" disabled={busy} onClick={() => call(`party/wishes/${w.id}/reject`)}
                      className="btn-icon h-10 w-10 bg-white/10"><Close size={18} /></button>
                    <button type="button" aria-label="Annehmen" disabled={busy} onClick={() => call(`party/wishes/${w.id}/approve`)}
                      className="btn-icon h-10 w-10 bg-accent text-black"><Check size={18} /></button>
                  </WishRow>
                ))}
              </ul>
            </>
          )}

          <div className="mt-4 divide-y divide-white/5">
            <Toggle label="Wünsche erst freigeben" hint="Sonst kommen Wünsche direkt in die Liste" checked={party.approve}
              onChange={(v) => call('party/settings', { approve: v })} />
            <Stepper value={party.max_wishes} onChange={(v) => call('party/settings', { max_wishes: v })} />
          </div>

          {done.length > 0 && (
            <>
              <h4 className="mb-2 mt-4 text-[11px] font-semibold uppercase tracking-widest text-white/55">Wünsche</h4>
              <ul className="flex flex-col gap-1.5">
                {done.slice(0, 30).map((w) => (
                  <WishRow key={w.id} w={w}>
                    <span className={`chip px-2 py-0.5 text-[11px] ${STATUS[w.status]?.[1] ?? ''}`}>{STATUS[w.status]?.[0] ?? w.status}</span>
                  </WishRow>
                ))}
              </ul>
            </>
          )}

          <button type="button" disabled={busy} onClick={() => call('party/stop')}
            className="mt-6 w-full rounded-2xl bg-red-500/15 py-3 font-bold text-red-200 ring-1 ring-red-400/30 transition active:scale-[0.98]">
            Party beenden
          </button>
          <p className="mt-2 text-center text-xs text-white/50">Danach funktioniert der Link nicht mehr.</p>
        </div>
      )}
    </Sheet>
  );
}

function WishRow({ w, children }) {
  return (
    <li className="surface flex items-center gap-3 rounded-2xl p-2">
      {w.item.cover ? <img src={artUrl(w.item.cover)} alt="" className="h-11 w-11 shrink-0 rounded-lg object-cover" loading="lazy" />
        : <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white/40"><Disc size={20} /></span>}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{w.item.title}</span>
        <span className="block truncate text-xs text-white/60">{w.name} · {w.item.subtitle}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">{children}</span>
    </li>
  );
}
