import { useState } from 'react';
import { Close, Plus } from './Icons.jsx';
import { ActionRow, SectionHead, Spinner, TextButton } from './ui.jsx';

/** Saved room combinations ("Party", "Abendessen"): one tap regroups exactly these rooms. */
export default function ScenesBar({ scenes, speakers, hasActive, command, onError }) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(null);
  const list = (scenes ?? []).filter((s) => !s.verbund);
  const nameOf = (uid) => speakers.find((s) => s.uid === uid)?.name ?? '?';

  const apply = async (sc) => {
    setBusy(sc.id);
    try { await command('apply_scene', { id: sc.id }); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  const save = async () => {
    try {
      await command('save_scene', { data: { name: name.trim(), with_volumes: true } });
      setName('');
      setAdding(false);
    } catch (e) { onError(e); }
  };
  const remove = async (sc) => {
    if (!window.confirm(`Szene „${sc.name}“ löschen?`)) return;
    try { await command('delete_scene', { id: sc.id }); } catch (e) { onError(e); }
  };

  return (
    <>
      {list.length > 0 && (
        <section className="mb-4">
          <SectionHead title="Szenen" action={<TextButton onClick={() => setEditing((e) => !e)}>{editing ? 'Fertig' : 'Bearbeiten'}</TextButton>} />
          <div className="flex flex-wrap gap-2">
            {list.map((sc) => (
              <button key={sc.id} type="button" disabled={Boolean(busy)} onClick={() => (editing ? remove(sc) : apply(sc))} title={sc.members.map(nameOf).join(', ')}
                aria-label={editing ? `${sc.name} löschen` : sc.name} className={`btn ${editing ? 'text-bad' : ''}`}>
                {busy === sc.id && <Spinner />}{editing && <Close size={18} />} {sc.name}
              </button>
            ))}
          </div>
        </section>
      )}
      {!adding ? (
        <ActionRow icon={<Plus size={20} />} disabled={!hasActive} onClick={() => setAdding(true)} hint="Räume und Lautstärken für später merken">Diese Gruppe als Szene speichern</ActionRow>
      ) : (
        <div className="flex gap-2 py-2">
          <input autoFocus value={name} maxLength={40} placeholder="Name, z. B. Abendessen" aria-label="Name der Szene" onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) save(); if (e.key === 'Escape') setAdding(false); }} className="field min-w-0 flex-1" />
          <button type="button" disabled={!name.trim()} onClick={save} className="btn btn-main min-h-[48px]">Speichern</button>
          <button type="button" aria-label="Abbrechen" onClick={() => { setAdding(false); setName(''); }} className="btn-icon h-12 w-11 text-fg-2"><Close /></button>
        </div>
      )}
    </>
  );
}
