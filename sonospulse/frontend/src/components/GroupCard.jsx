import { useState } from 'react';
import { Chevron, Close, Crown, Gear, Link, More, Muted, Unlink, Volume } from './Icons.jsx';
import CastMember from './CastMember.jsx';
import { linkText } from './Controls.jsx';
import VolumeSlider from './VolumeSlider.jsx';
import { groupNow } from '../lib/groups.js';
import { groupUnits, removeUnit } from '../lib/myroom.js';

/**
 * 2.17: "Dein Raum / Deine Gruppe" – the group this device controls, with its rooms right inside:
 * 👑 Chef first, every room (a Verbund = one room) with its own slider.
 * 2.26: ⋯ on a room -> "Zum Chef machen", "Aus der Gruppe nehmen" (the Chef too – another room takes
 * over) and its settings. The rooms of the group no longer show up a second time further down.
 * 2.27: „Aus der Gruppe nehmen“ is a ✕ right on the row – one tap.
 */
export default function GroupCard({ group, state, command, onError, onSettings, onEditVerbund }) {
  const [busy, setBusy] = useState(null);
  const [castsOpen, setCastsOpen] = useState(false);
  const [open, setOpen] = useState(null); // 2.26: the room whose actions (👑, take out, settings) are shown
  const units = groupUnits(group, state);
  const speakers = state?.speakers ?? [];
  const scenes = state?.scenes ?? [];
  const now = groupNow(group, state);
  // 2.29: rooms of the other Sonos system (S2 home theater) playing along through SonosPulse
  const links = (state?.links ?? []).filter((l) => l.group === group.id);
  const linkName = (l) => l.rooms.map((u) => speakers.find((s) => s.uid === u)?.name).filter(Boolean).join(' + ');
  const verbundOf = (u) => (u.key.startsWith('v:') ? scenes.find((s) => `v:${s.id}` === u.key) : null);
  // 2.24.3: Nest Mini & Co. of the Verbünde in this group – volume and echo test while the music plays
  const casts = units.map(verbundOf).filter(Boolean).flatMap((v) => (state?.casts?.devices ?? [])
    .filter((d) => d.verbund === v.id)
    .map((d) => ({ d, v, sonosName: speakers.find((s) => s.uid === v.coordinator)?.name ?? 'Sonos' })));

  const run = async (key, action, args) => {
    setBusy(key);
    try { await command(action, args); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  // 2.27: ✕ on every room – out of the group in one tap (the Chef too, another room leads)
  const remove = async (u) => {
    setBusy(u.key);
    setOpen(null);
    try { await removeUnit(command, group, u, state); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  // 2.26: the room's actions close once their command went through
  const done = (p) => p.finally(() => setOpen(null));

  const small = 'chip px-2.5 py-1.5 text-xs font-medium text-white/60 ring-1 ring-white/10 transition hover:bg-white/10 hover:text-white disabled:opacity-40';
  const action = 'chip px-3 py-1.5 text-xs font-medium text-white/85 bg-white/[0.07] ring-1 ring-white/10 transition hover:bg-white/[0.12] hover:text-white active:scale-[0.97] disabled:opacity-40';
  return (
    <div className="surface rounded-3xl p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/55">
            {units.length > 1 ? `Deine Gruppe · ${units.length} Räume` : 'Dein Raum'}
          </div>
          <div className="truncate text-xl font-bold">{group.name}</div>
          {now.title && (now.playing || now.paused) && (
            <div className="truncate text-xs text-white/55">{now.paused ? 'Pausiert · ' : ''}{now.title}{now.artist ? ` · ${now.artist}` : ''}</div>
          )}
        </div>
        <span className="pt-4 text-2xl font-semibold tabular-nums text-white/80">{group.volume}</span>
      </div>
      <div className="mt-1 flex items-center gap-3">
        <button type="button" aria-label={group.muted ? 'Gruppe Ton an' : 'Gruppe stumm'}
          onClick={() => command('group_mute', { coordinator: group.id, mute: !group.muted }).catch(onError)}
          className={`btn-icon h-12 w-12 shrink-0 ${group.muted ? 'bg-red-500/20 text-red-300' : 'text-white/85'}`}>
          {group.muted ? <Muted size={22} /> : <Volume size={22} />}
        </button>
        <VolumeSlider large value={group.volume} label={units.length > 1 ? 'Gruppen-Lautstärke' : `Lautstärke ${group.name}`}
          onChange={(v, phase) => command('group_volume', { coordinator: group.id, volume: v, phase }).catch(onError)} />
      </div>

      {units.length > 1 && (
        <ul className="mt-3 flex flex-col gap-0.5 border-t border-white/10 pt-2" aria-label="Räume in deiner Gruppe">
          {units.map((u) => {
            const v = verbundOf(u);
            const vol = v ? v.volume : speakers.find((s) => s.uid === u.uid)?.volume ?? 0;
            const isOpen = open === u.key;
            const toggle = () => setOpen(isOpen ? null : u.key);
            return (
              <li key={u.key} className={`-mx-2 rounded-2xl px-2 transition ${isOpen ? 'bg-white/[0.06] pb-2' : ''}`}>
                <div className="flex items-center gap-2 py-0.5">
                  <button type="button" onClick={toggle} aria-expanded={isOpen}
                    className="flex w-[7.5rem] shrink-0 items-center gap-1.5 py-1.5 text-left text-sm font-medium sm:w-36">
                    {u.chef
                      ? <Crown size={13} className="shrink-0 text-accent" aria-label="Chef der Gruppe" />
                      : <span className="mx-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-white/40" />}
                    <span className="truncate">{u.name}</span>
                  </button>
                  <div className="min-w-0 flex-1">
                    <VolumeSlider value={vol} label={`Lautstärke ${u.name}`}
                      onChange={(x, phase) => (v
                        ? command('scene_volume', { id: v.id, volume: x, phase })
                        : command('speaker_volume', { uid: u.uid, volume: x })).catch(onError)} />
                  </div>
                  <span className="w-7 shrink-0 text-right text-xs tabular-nums text-white/60">{vol}</span>
                  <button type="button" aria-label={`${u.name}: Chef, Einstellungen`}
                    aria-expanded={isOpen} disabled={busy === u.key} onClick={toggle}
                    className={`btn-icon h-8 w-8 shrink-0 transition disabled:opacity-40 ${isOpen ? 'bg-white/10 text-white' : 'text-white/50 hover:text-white'}`}>
                    <More size={17} />
                  </button>
                  <button type="button" aria-label={`${u.name} aus der Gruppe nehmen`} title="Aus der Gruppe nehmen"
                    disabled={!!busy} onClick={() => remove(u)}
                    className="btn-icon -ml-1 h-8 w-8 shrink-0 text-white/50 transition hover:bg-white/10 hover:text-white disabled:opacity-40">
                    {busy === u.key
                      ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                      : <Close size={16} />}
                  </button>
                </div>
                {isOpen && (
                  <div className="animate-in pl-5">
                    <div className="flex flex-wrap gap-1.5">
                      {!u.chef && (
                        <button type="button" disabled={!!busy} className={action}
                          onClick={() => done(run(u.key, 'make_chef', { uid: u.uid }))}>
                          <Crown size={13} className="text-accent" /> Zum Chef machen
                        </button>
                      )}
                      <button type="button" className={action}
                        onClick={() => { setOpen(null); return v ? onEditVerbund(v) : onSettings(u.uid); }}>
                        <Gear size={14} /> {v ? 'Verbund bearbeiten' : 'Einstellungen'}
                      </button>
                    </div>
                    <p className="mt-1.5 text-xs leading-snug text-white/55">
                      {u.chef
                        ? 'Chef der Gruppe. Nimmst du ihn mit ✕ heraus, läuft die Musik in den anderen Räumen weiter – einer von ihnen wird Chef.'
                        : 'Der Chef führt die Gruppe. Beim Wechsel zieht die Musik mit um, jeder Raum ist dabei etwa eine Sekunde still.'}
                    </p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {links.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2 border-t border-white/10 pt-2" aria-label="Räume, die über SonosPulse mitspielen">
          {links.map((l) => {
            const name = linkName(l);
            const vol = speakers.find((s) => s.uid === l.guest)?.volume ?? 0;
            const tv = l.status === 'tv';
            const shift = (d) => run(`o:${l.guest}`, 'link_offset', { uid: l.guest, offset_ms: (l.offset_ms ?? 0) + d });
            return (
              <li key={l.guest}>
                <div className="flex items-center gap-2 py-0.5">
                  <span className="flex w-[7.5rem] shrink-0 items-center gap-1.5 py-1.5 text-sm font-medium sm:w-36">
                    <span className={`mx-[3px] h-1.5 w-1.5 shrink-0 rounded-full ${tv ? 'bg-amber-500' : 'bg-accent'}`} />
                    <span className="truncate">{name}</span>
                  </span>
                  <div className="min-w-0 flex-1">
                    <VolumeSlider value={vol} label={`Lautstärke ${name}`} disabled={tv}
                      onChange={(x) => command('speaker_volume', { uid: l.guest, volume: x }).catch(onError)} />
                  </div>
                  <span className="w-7 shrink-0 text-right text-xs tabular-nums text-white/60">{vol}</span>
                  <button type="button" aria-label={`${name} aus der Gruppe nehmen`} title="Aus der Gruppe nehmen"
                    disabled={!!busy} onClick={() => run(`x:${l.guest}`, 'set_member', { coordinator: group.id, uid: l.guest, member: false })}
                    className="btn-icon h-8 w-8 shrink-0 text-white/50 transition hover:bg-white/10 hover:text-white disabled:opacity-40">
                    {busy === `x:${l.guest}`
                      ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                      : <Close size={16} />}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-5 text-xs text-white/55">
                  <span className={tv ? 'text-amber-100' : ''}>{linkText(l)} · anderes Sonos-System</span>
                  {!tv && (
                    <span className="inline-flex items-center gap-1">
                      Gleichlauf
                      <button type="button" className={small} disabled={!!busy} aria-label="früher" onClick={() => shift(-50)}>−</button>
                      <span className="w-14 text-center tabular-nums">{l.offset_ms > 0 ? '+' : ''}{l.offset_ms ?? 0} ms</span>
                      <button type="button" className={small} disabled={!!busy} aria-label="später" onClick={() => shift(50)}>+</button>
                    </span>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {casts.length > 0 && (
        <div className="mt-3 border-t border-white/10 pt-2">
          <button type="button" onClick={() => setCastsOpen((o) => !o)} aria-expanded={castsOpen}
            className="inline-flex items-center gap-1 py-1 text-xs font-medium text-white/60 transition hover:text-white/85">
            {casts.map((c) => c.d.name).join(', ')} · Lautstärke & Gleichlauf
            <Chevron size={14} className={`transition ${castsOpen ? 'rotate-180' : ''}`} />
          </button>
          {castsOpen && (
            <div className="mt-2 flex flex-col gap-2">
              {casts.map(({ d, v, sonosName }) => (
                <CastMember key={d.entity} device={d} verbund={v} sonosName={sonosName}
                  command={command} onError={onError} />
              ))}
            </div>
          )}
        </div>
      )}

      <div className="mt-3 flex flex-wrap justify-end gap-2">
        {/* 2.17.1: a room alone has no list above – its settings / Verbund editor were out of reach */}
        {units.length === 1 && (
          <button type="button" className={`${small} mr-auto`}
            onClick={() => (verbundOf(units[0]) ? onEditVerbund(verbundOf(units[0])) : onSettings(units[0].uid))}>
            <Gear size={14} /> {verbundOf(units[0]) ? 'Verbund bearbeiten' : 'Einstellungen'}
          </button>
        )}
        <button type="button" disabled={!!busy} onClick={() => run('all', 'group_all')} className={small}>
          <Link size={14} /> {busy === 'all' ? 'Gruppiere …' : 'Alle dazuschalten'}
        </button>
        {(units.length > 1 || links.length > 0) && (
          <button type="button" disabled={!!busy} onClick={() => run('none', 'ungroup_all')} className={small}>
            <Unlink size={14} /> {busy === 'none' ? 'Trenne …' : 'Alle trennen'}
          </button>
        )}
      </div>
    </div>
  );
}
