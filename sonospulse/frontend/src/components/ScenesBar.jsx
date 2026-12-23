import { useState } from 'react';
import { Close, Plus } from './Icons.jsx';

// Saved room combinations ("Party", "Abendessen"): one tap regroups exactly these rooms.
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
    } catch (e) {
      onError(e);
    }
  };
  const remove = async (sc) => {
    if (!window.confirm(`Szene „${sc.name}“ löschen?`)) return;
    try { await command('delete_scene', { id: sc.id }); } catch (e) { onError(e); }
  };

  // 2.17: no scenes yet -> one slim row instead of a card with a paragraph
  if (!list.length && !adding) {
    return (
      <div className="bg-fill flex items-center justify-between gap-3 rounded-md px-4 py-3">
        <div className="min-w-0">
          <div className="text-meta font-semibold text-fg-2">Szenen</div>
          <div className="truncate text-meta text-fg-2">Gruppe für später merken</div>
        </div>
        <button type="button" disabled={!hasActive} onClick={() => setAdding(true)}
          className="chip shrink-0 border border-dashed border-line px-3 py-2 text-body text-fg transition hover:bg-fill disabled:opacity-40">
          <Plus size={14} /> Speichern
        </button>
      </div>
    );
  }

  return (
    <div className="bg-fill rounded-md p-4">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-meta font-semibold text-fg-2">Szenen</div>
        {list.length > 0 && (
          <button type="button" onClick={() => setEditing((e) => !e)} className="text-meta font-medium text-fg-2 hover:text-fg">
            {editing ? 'Fertig' : 'Bearbeiten'}
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {list.map((sc) => (
          <div key={sc.id} className="relative">
            <button type="button" disabled={!!busy} onClick={() => (editing ? remove(sc) : apply(sc))}
              title={sc.members.map(nameOf).join(', ')}
              className={`chip py-2.5 text-body transition disabled:opacity-60 ${
 editing ? 'bg-fill text-bad' : 'bg-fill hover:bg-fill'}`}>
              {busy === sc.id && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
              {editing && <Close size={14} />}
              {sc.name}
              <span className="text-fg-2">{sc.members.length}</span>
            </button>
          </div>
        ))}
        {!adding ? (
          <button type="button" disabled={!hasActive} onClick={() => setAdding(true)}
            className="chip border border-dashed border-line py-2.5 text-body text-fg-2 transition hover:bg-fill disabled:opacity-40">
            <Plus size={14} /> Aktuelle Gruppe speichern
          </button>
        ) : (
          <div className="flex w-full gap-2">
            <input autoFocus value={name} maxLength={40} placeholder="Name, z. B. Party"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && name.trim() && save()}
              className="min-w-0 flex-1 select-text rounded-md bg-fill px-3 py-2 text-body outline-none focus:ring-fg" />
            <button type="button" disabled={!name.trim()} onClick={save}
              className="rounded-md bg-fill-2 px-4 text-body font-semibold text-page disabled:opacity-40">Speichern</button>
            <button type="button" onClick={() => { setAdding(false); setName(''); }} className="btn-icon h-9 w-9"><Close size={16} /></button>
          </div>
        )}
      </div>
    </div>
  );
}
