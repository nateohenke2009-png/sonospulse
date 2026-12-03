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
      <div className="surface flex items-center justify-between gap-3 rounded-3xl px-4 py-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/55">Szenen</div>
          <div className="truncate text-xs text-white/55">Gruppe für später merken</div>
        </div>
        <button type="button" disabled={!hasActive} onClick={() => setAdding(true)}
          className="chip shrink-0 border border-dashed border-white/25 px-3 py-2 text-sm text-white/75 transition hover:bg-white/5 disabled:opacity-40">
          <Plus size={14} /> Speichern
        </button>
      </div>
    );
  }

  return (
    <div className="surface rounded-3xl p-4">
      <div className="mb-2 flex items-center justify-between">
        <div className="text-xs font-semibold uppercase tracking-widest text-white/45">Szenen</div>
        {list.length > 0 && (
          <button type="button" onClick={() => setEditing((e) => !e)} className="text-xs font-medium text-white/45 hover:text-white/80">
            {editing ? 'Fertig' : 'Bearbeiten'}
          </button>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {list.map((sc) => (
          <div key={sc.id} className="relative">
            <button type="button" disabled={!!busy} onClick={() => (editing ? remove(sc) : apply(sc))}
              title={sc.members.map(nameOf).join(', ')}
              className={`chip py-2.5 text-sm ring-1 transition active:scale-95 disabled:opacity-60 ${
                editing ? 'bg-red-500/15 text-red-200 ring-red-400/30' : 'bg-white/10 ring-white/10 hover:bg-white/15'}`}>
              {busy === sc.id && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />}
              {editing && <Close size={14} />}
              {sc.name}
              <span className="text-white/40">{sc.members.length}</span>
            </button>
          </div>
        ))}
        {!adding ? (
          <button type="button" disabled={!hasActive} onClick={() => setAdding(true)}
            className="chip border border-dashed border-white/25 py-2.5 text-sm text-white/70 transition hover:bg-white/5 disabled:opacity-40">
            <Plus size={14} /> Aktuelle Gruppe speichern
          </button>
        ) : (
          <div className="flex w-full gap-2">
            <input autoFocus value={name} maxLength={40} placeholder="Name, z. B. Party"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && name.trim() && save()}
              className="min-w-0 flex-1 select-text rounded-xl bg-white/10 px-3 py-2 text-sm outline-none ring-1 ring-white/10 focus:ring-accent" />
            <button type="button" disabled={!name.trim()} onClick={save}
              className="rounded-xl bg-accent px-4 text-sm font-semibold text-black disabled:opacity-40">Speichern</button>
            <button type="button" onClick={() => { setAdding(false); setName(''); }} className="btn-icon h-9 w-9"><Close size={16} /></button>
          </div>
        )}
      </div>
    </div>
  );
}
