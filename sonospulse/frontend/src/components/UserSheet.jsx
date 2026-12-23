import { useEffect, useState } from 'react';
import { apiGet, apiPost, apiSend } from '../lib/api.js';
import { useOwner } from '../lib/owner.js';
import { Sheet, Toggle } from './Controls.jsx';
import { Check, Plus } from './Icons.jsx';

const input = 'w-full select-text rounded-md bg-fill px-3 py-2.5 outline-none transition f focus:ring-fg';
const rowBtn = 'flex min-h-[52px] w-full items-center gap-3 rounded-md px-3 py-2 text-left transition hover:bg-fill ';

function Initial({ name, on }) {
  return (
    <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-body font-bold ${on ? 'bg-fg text-page' : 'bg-fill text-fg'}`}>
      {(name || '?').trim().charAt(0).toUpperCase()}
    </span>
  );
}

/** Name + optional YouTube profile – used for "add" and "edit". */
function UserForm({ user, profiles, owner, onDone, onError }) {
  const [name, setName] = useState(user?.name ?? '');
  const [yt, setYt] = useState(user?.yt ?? '');
  const [mine, setMine] = useState(!user && !owner);
  const [, setOwner] = useOwner();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const body = { name, yt: yt || null };
      const r = user ? await apiSend('PATCH', `users/${encodeURIComponent(user.id)}`, body) : await apiPost('users', body);
      if (!user && mine && r?.result?.id) setOwner(r.result.id);
      onDone();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    if (!window.confirm(`„${user.name}“ entfernen? Das YouTube-Profil bleibt erhalten.`)) return;
    try {
      await apiSend('DELETE', `users/${encodeURIComponent(user.id)}`);
      if (owner === user.id) setOwner(null);
      onDone();
    } catch (e) {
      onError(e);
    }
  };

  return (
    <div className="space-y-4">
      <label className="block">
        <span className="mb-1.5 block text-body font-medium text-fg">Name</span>
        <input value={name} maxLength={30} autoFocus onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && name.trim() && save()} placeholder="z. B. Lena" className={input} />
        <span className="mt-1 block text-meta text-fg-2">So wird begrüßt: „Guten Abend, {name.trim() || '…'}“</span>
      </label>
      <label className="block">
        <span className="mb-1.5 block text-body font-medium text-fg">YouTube-Music-Profil <span className="text-fg-2">(freiwillig)</span></span>
        <select value={yt} onChange={(e) => setYt(e.target.value)} className={input}>
          <option value="">Keins – nur der Name</option>
          {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}{p.account && p.account !== p.name ? ` · ${p.account}` : ''}</option>)}
        </select>
        <span className="mt-1 block text-meta text-fg-2">
          Mit Profil zeigt die Startseite die eigenen Mixes. Neue Profile legst du unter Musik → YouTube Music an.
        </span>
      </label>
      {!user && (
        <div className="rounded-md bg-fill px-4">
          <Toggle label={`Dieses Gerät gehört ${name.trim() || 'ihr/ihm'}`} checked={mine} onChange={setMine}
            hint="Dann begrüßt dieses Handy immer diese Person." />
        </div>
      )}
      {error && <p className="rounded-md bg-fill px-3 py-2 text-body text-bad">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={onDone} className="flex-1 rounded-md bg-fill py-3 font-semibold transition ">Abbrechen</button>
        <button type="button" onClick={save} disabled={busy || !name.trim()}
          className="flex-1 rounded-md bg-fill-2 py-3 font-semibold text-page transition disabled:opacity-40">
          {user ? 'Speichern' : 'Hinzufügen'}
        </button>
      </div>
      {user && (
        <button type="button" onClick={remove} className="w-full py-2 text-body text-fg-2 transition hover:text-bad">
          „{user.name}“ entfernen
        </button>
      )}
    </div>
  );
}

/**
 * 2.18: who uses this device. Tap a person = this device greets them; "Benutzer hinzufügen" makes
 * a new one (a name is enough). mode: 'pick' | 'add'.
 */
export default function UserSheet({ open, mode = 'pick', onClose, users, onError }) {
  const [owner, setOwner] = useOwner();
  const [view, setView] = useState(mode); // 'pick' | 'add' | user being edited
  const [profiles, setProfiles] = useState([]);
  useEffect(() => {
    if (!open) return;
    setView(mode);
    apiGet('music/youtube/profiles').then(setProfiles).catch(() => setProfiles([]));
  }, [open, mode]);
  const list = users ?? [];
  const profileName = (id) => profiles.find((p) => p.id === id)?.name;
  const choose = (id) => { setOwner(id); onClose(); };
  const back = () => (mode === 'add' && view === 'add' ? onClose() : setView('pick'));

  const title = view === 'add' ? 'Benutzer hinzufügen' : view === 'pick' ? 'Wer nutzt dieses Gerät?' : `„${view.name}“ bearbeiten`;
  return (
    <Sheet open={open} onClose={onClose} title={title}>
      {view === 'pick' ? (
        <div className="-mx-1 space-y-0.5">
          {list.map((u) => {
            const on = owner === u.id;
            return (
              <div key={u.id} className="flex items-center gap-1">
                <button type="button" onClick={() => choose(u.id)} aria-pressed={on} className={rowBtn}>
                  <Initial name={u.name} on={on} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{u.name}</span>
                    <span className="block truncate text-meta text-fg-2">
                      {u.yt ? `YouTube: ${profileName(u.yt) ?? 'verknüpft'}` : 'Ohne YouTube-Profil'}
                    </span>
                  </span>
                  {on && <Check size={20} className="shrink-0 text-fg" />}
                </button>
                <button type="button" onClick={() => setView(u)}
                  className="shrink-0 rounded-md px-3 py-3 text-body font-semibold text-fg-2 transition hover:bg-fill hover:text-fg">
                  Bearbeiten
                </button>
              </div>
            );
          })}
          <button type="button" onClick={() => choose('')} aria-pressed={owner === ''} className={rowBtn}>
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-fill text-fg-2">–</span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">Niemand</span>
              <span className="block text-meta text-fg-2">z. B. das Wohnzimmer-Tablet – ohne Namen begrüßen</span>
            </span>
            {owner === '' && <Check size={20} className="shrink-0 text-fg" />}
          </button>
          <button type="button" onClick={() => setView('add')}
            className="mt-2 flex w-full items-center justify-center gap-2 rounded-md border border-dashed border-line py-3 font-semibold text-fg transition hover:bg-fill">
            <Plus size={18} /> Benutzer hinzufügen
          </button>
        </div>
      ) : (
        <UserForm key={view === 'add' ? 'add' : view.id} user={view === 'add' ? null : view} profiles={profiles}
          owner={owner} onDone={back} onError={onError} />
      )}
    </Sheet>
  );
}
