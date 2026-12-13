import { useEffect, useState } from 'react';
import { bondChips, otherSystem, Sheet, Toggle } from './Controls.jsx';
import { Check } from './Icons.jsx';
import { MemberIcon, memberKind } from './CastMember.jsx';

// Create / edit a Verbund (fixed room made of several Sonos rooms).
// 2.15: `preset` = a suggestion ({name, members, coordinator}) filled in, still editable before saving.
export default function VerbundEditor({ open, onClose, verbund, preset, speakers, scenes, casts, command, onError }) {
  const [name, setName] = useState('');
  const [members, setMembers] = useState([]);
  const [castMembers, setCastMembers] = useState([]); // 2.24: Google Cast speakers (Nest Mini)
  const [coordinator, setCoordinator] = useState('');
  const [keep, setKeep] = useState(true);
  const [nameOnly, setNameOnly] = useState(false); // 2.17
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setName(preset?.name ?? verbund?.name ?? 'Wohnzimmer');
    setMembers(preset?.members ?? verbund?.members ?? []);
    setCastMembers((verbund?.casts ?? []).map((c) => c.entity));
    setCoordinator(preset?.coordinator ?? verbund?.coordinator ?? '');
    setKeep(verbund?.keep_together ?? true);
    setNameOnly(verbund?.plan_name_only ?? false);
  }, [open, verbund, preset]);

  // rooms already used by another Verbund cannot be picked twice
  const taken = new Set(
    (scenes ?? []).filter((s) => s.verbund && s.id !== verbund?.id).flatMap((s) => s.members),
  );
  const toggle = (uid) => setMembers((m) => (m.includes(uid) ? m.filter((u) => u !== uid) : [...m, uid]));
  // 2.29: a Verbund stays in ONE Sonos system (S1 and S2 rooms cannot be grouped)
  const firstRoom = speakers.find((s) => s.uid === members[0]);
  const coord = members.includes(coordinator) ? coordinator : members[0] ?? '';
  // 2.24: Cast speakers Home Assistant knows; one already playing along in another Verbund cannot be picked
  const castDevices = casts?.available ? casts.devices ?? [] : [];
  const toggleCast = (e) => setCastMembers((m) => (m.includes(e) ? m.filter((x) => x !== e) : [...m, e]));

  const save = async () => {
    setBusy(true);
    const data = { name: name.trim(), members, coordinator: coord, verbund: true, keep_together: keep, plan_name_only: nameOnly,
      casts: castMembers };
    try {
      if (verbund) await command('update_scene', { id: verbund.id, data: { ...data, capture_volumes: true } });
      else await command('save_scene', { data: { ...data, with_volumes: true } });
      onClose();
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!verbund || !window.confirm(`Verbund „${verbund.name}“ löschen? Die Räume bleiben, nur die Zusammenfassung verschwindet.`)) return;
    try {
      await command('delete_scene', { id: verbund.id });
      onClose();
    } catch (e) {
      onError(e);
    }
  };

  return (
    <Sheet open={open} onClose={onClose} title={verbund ? 'Verbund bearbeiten' : 'Neuer Verbund'}>
      <p className="mb-4 text-sm text-white/55">
        Ein Verbund fasst mehrere Sonos-Räume zu einem festen Raum zusammen, z. B. zwei Stereopaare und zwei Amps
        zum „Wohnzimmer“. Er wird beim Abspielen automatisch zusammengeschaltet.
      </p>

      <label className="mb-1 block text-xs font-semibold uppercase tracking-widest text-white/45" htmlFor="v-name">Name</label>
      <input id="v-name" value={name} maxLength={40} onChange={(e) => setName(e.target.value)}
        className="mb-5 w-full select-text rounded-xl bg-white/10 px-3 py-2.5 outline-none ring-1 ring-white/10 focus:ring-accent" />

      <div className="mb-1 text-xs font-semibold uppercase tracking-widest text-white/45">Räume im Verbund</div>
      <div className="mb-5 flex flex-col gap-1.5">
        {speakers.map((sp) => {
          const on = members.includes(sp.uid);
          const blocked = taken.has(sp.uid) || (!on && otherSystem(sp, firstRoom));
          return (
            <button key={sp.uid} type="button" disabled={blocked} onClick={() => toggle(sp.uid)}
              className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-left ring-1 transition disabled:opacity-35 ${
                on ? 'bg-accent/15 ring-accent/50' : 'bg-white/5 ring-white/10'}`}>
              <span>
                <span className="font-medium">{sp.name}</span>
                <span className="ml-2 text-xs text-white/45">{[sp.model, ...bondChips(sp)].filter(Boolean).join(' · ')}</span>
              </span>
              <span className={`flex h-6 w-6 items-center justify-center rounded-full ${on ? 'bg-accent text-black' : 'bg-white/10'}`}>
                {on && <Check size={14} />}
              </span>
            </button>
          );
        })}
      </div>

      {castDevices.length > 0 && (
        <>
          <div className="mb-1 text-xs font-semibold uppercase tracking-widest text-white/45">Mitspieler (Nest Mini, Sonos S2)</div>
          <div className="mb-2 flex flex-col gap-1.5">
            {castDevices.map((d) => {
              const on = castMembers.includes(d.entity);
              const blocked = !!d.verbund && d.verbund !== verbund?.id;
              return (
                <button key={d.entity} type="button" disabled={blocked} onClick={() => toggleCast(d.entity)}
                  className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-left ring-1 transition disabled:opacity-35 ${
                    on ? 'bg-accent/15 ring-accent/50' : 'bg-white/5 ring-white/10'}`}>
                  <span className="flex min-w-0 items-center gap-2">
                    <MemberIcon device={d} size={16} className="shrink-0 text-white/60" />
                    <span className="truncate font-medium">{d.name}</span>
                    <span className="shrink-0 text-xs text-white/45">{d.available ? memberKind(d) : 'nicht erreichbar'}</span>
                  </span>
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${on ? 'bg-accent text-black' : 'bg-white/10'}`}>
                    {on && <Check size={14} />}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mb-5 text-xs text-white/40">
            Spielt mit, sobald im Verbund SonosPulse-Musik läuft (Spotify, YouTube, Warteschlange) – nicht bei Sonos-Favoriten
            oder Sonos-Radio. Den Gleichlauf stellst du danach in der Verbund-Karte ein.
          </p>
        </>
      )}

      {members.length > 1 && (
        <>
          <label className="mb-1 block text-xs font-semibold uppercase tracking-widest text-white/45" htmlFor="v-coord">
            Chef-Gerät (verteilt die Musik)
          </label>
          <select id="v-coord" value={coord} onChange={(e) => setCoordinator(e.target.value)}
            className="mb-1 w-full rounded-xl bg-white/10 px-3 py-2.5 outline-none ring-1 ring-white/10 focus:ring-accent">
            {members.map((uid) => {
              const sp = speakers.find((s) => s.uid === uid);
              return <option key={uid} value={uid} className="bg-neutral-900">{sp?.name ?? uid}</option>;
            })}
          </select>
          <p className="mb-4 text-xs text-white/40">Am besten das Gerät mit Netzwerkkabel – das ist am stabilsten.</p>
        </>
      )}

      <Toggle label="Automatisch zusammenhalten"
        hint="Fällt ein Gerät während der Wiedergabe raus, holt SonosPulse es zurück."
        checked={keep} onChange={setKeep} />
      <Toggle label={`Im Grundriss nur „${name.trim() || 'Verbund'}“ zeigen`}
        hint="Statt jedem einzelnen Lautsprecher steht im Grundriss nur ein Name – übersichtlicher."
        checked={nameOnly} onChange={setNameOnly} />
      <p className="mt-2 text-xs text-white/40">
        Beim Speichern merkt sich SonosPulse die aktuellen Lautstärke-Verhältnisse der Räume.
      </p>

      <div className="mt-5 flex gap-2">
        {verbund && (
          <button type="button" onClick={remove}
            className="rounded-xl bg-red-500/15 px-4 py-3 font-semibold text-red-300 transition active:scale-95">
            Löschen
          </button>
        )}
        <button type="button" disabled={busy || !name.trim() || members.length < 1} onClick={save}
          className="flex-1 rounded-xl bg-accent py-3 font-semibold text-black transition active:scale-95 disabled:opacity-40">
          {busy ? 'Speichere …' : 'Speichern'}
        </button>
      </div>
    </Sheet>
  );
}
