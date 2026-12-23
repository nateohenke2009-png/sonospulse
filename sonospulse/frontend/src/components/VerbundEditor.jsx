import { useEffect, useState } from 'react';
import { bondChips, otherSystem, Sheet, Toggle } from './Controls.jsx';
import { Check } from './Icons.jsx';
import { memberKind } from './CastMember.jsx';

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
    setName(preset?.name ?? verbund?.name ?? '');
    setMembers(preset?.members ?? verbund?.members ?? []);
    setCastMembers((verbund?.casts ?? []).map((c) => c.entity));
    setCoordinator(preset?.coordinator ?? verbund?.coordinator ?? '');
    setKeep(verbund?.keep_together ?? true);
    setNameOnly(verbund?.plan_name_only ?? false);
  }, [open, verbund, preset]);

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

  // what can be picked first, the rest below with the reason
  const rows = speakers.map((sp) => {
    const on = members.includes(sp.uid);
    const other = (scenes ?? []).find((x) => x.verbund && x.id !== verbund?.id && x.members.includes(sp.uid));
    return { key: sp.uid, name: sp.name, on, toggle: () => toggle(sp.uid), blocked: other ? `Gehört zu ${other.name}` : !on && otherSystem(sp, firstRoom) ? 'Anderes Sonos-System' : null,
      hint: [sp.model, ...bondChips(sp)].filter(Boolean).join(' · ') };
  }).sort((a, b) => Boolean(a.blocked) - Boolean(b.blocked));
  const castRows = castDevices.map((d) => {
    const other = d.verbund && d.verbund !== verbund?.id ? (scenes ?? []).find((x) => x.id === d.verbund) : null;
    return { key: d.entity, name: d.name, on: castMembers.includes(d.entity), toggle: () => toggleCast(d.entity), hint: d.available ? memberKind(d) : 'Nicht erreichbar',
      blocked: d.verbund && d.verbund !== verbund?.id ? `Gehört zu ${other?.name ?? 'einem anderen Verbund'}` : null };
  }).sort((a, b) => Boolean(a.blocked) - Boolean(b.blocked));

  return (
    <Sheet open={open} onClose={onClose} title={verbund ? 'Verbund bearbeiten' : 'Neuer Verbund'}>
      <label className="label mb-1.5 block" htmlFor="v-name">Name</label>
      <input id="v-name" value={name} maxLength={40} placeholder="z. B. Wohnzimmer" onChange={(e) => setName(e.target.value)} className="field mb-6" />

      <div className="label">Spielen immer zusammen</div>
      <PickList rows={rows} />
      {castRows.length > 0 && (
        <>
          <div className="label mt-6">Spielen mit</div>
          <PickList rows={castRows} />
        </>
      )}

      {members.length > 1 && (
        <div className="mt-6">
          <label className="label mb-1.5 block" htmlFor="v-coord">Verteilt die Musik</label>
          <select id="v-coord" value={coord} onChange={(e) => setCoordinator(e.target.value)} className="field">
            {members.map((uid) => <option key={uid} value={uid}>{speakers.find((s) => s.uid === uid)?.name ?? uid}</option>)}
          </select>
          <p className="mt-1.5 text-meta text-fg-2">Am besten der Lautsprecher mit Netzwerkkabel.</p>
        </div>
      )}

      <div className="mt-4 divide-y divide-line">
        <Toggle label="Zusammenhalten" hint="Fällt einer heraus, kommt er von selbst zurück" checked={keep} onChange={setKeep} />
        <Toggle label="Ein Name im Grundriss" hint="Statt jedes einzelnen Lautsprechers" checked={nameOnly} onChange={setNameOnly} />
      </div>

      <div className="mt-6 flex gap-2">
        {verbund && <button type="button" onClick={remove} className="btn text-bad">Löschen</button>}
        <button type="button" disabled={busy || !name.trim() || members.length < 1} onClick={save} className="btn btn-main flex-1">{busy ? 'Speichere …' : 'Speichern'}</button>
      </div>
    </Sheet>
  );
}

function PickList({ rows }) {
  return (
    <ul className="divide-y divide-line">
      {rows.map((r) => (
        <li key={r.key}>
          <button type="button" role="checkbox" aria-checked={r.on} disabled={Boolean(r.blocked)} onClick={r.toggle} className="row min-h-[56px]">
            <span className="min-w-0 flex-1">
              <span className={`block truncate text-row font-semibold ${r.blocked ? 'text-fg-2' : ''}`}>{r.name}</span>
              <span className="block truncate text-meta text-fg-2">{r.blocked ?? r.hint}</span>
            </span>
            {!r.blocked && (
              <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-sm transition ${r.on ? 'bg-fg text-page' : 'ring-[1.5px] ring-inset ring-fg-2'}`}>
                {r.on && <Check size={16} />}
              </span>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}
