import { useState } from 'react';
import { Chevron, Close, Crown, Gear, Link, Muted, Unlink, Volume } from './Icons.jsx';
import CastMember from './CastMember.jsx';
import VolumeSlider from './VolumeSlider.jsx';
import { groupNow } from '../lib/groups.js';
import { groupUnits } from '../lib/myroom.js';

/**
 * 2.17: "Dein Raum / Deine Gruppe" – the group this device controls, with its rooms right inside:
 * 👑 Chef first, every room (a Verbund = one room) with its own slider and × to take it out.
 * The rooms of the group no longer show up a second time further down as "Dabei" cards.
 */
export default function GroupCard({ group, state, command, onError, onSettings, onEditVerbund }) {
  const [busy, setBusy] = useState(null);
  const [castsOpen, setCastsOpen] = useState(false);
  const units = groupUnits(group, state);
  const speakers = state?.speakers ?? [];
  const scenes = state?.scenes ?? [];
  const now = groupNow(group, state);
  const verbundOf = (u) => (u.key.startsWith('v:') ? scenes.find((s) => `v:${s.id}` === u.key) : null);
  // 2.24.3: Nest Mini & Co. of the Verbünde in this group – volume and echo test while the music plays
  const casts = units.map(verbundOf).filter(Boolean).flatMap((v) => (state?.casts?.devices ?? [])
    .filter((d) => d.verbund === v.id)
    .map((d) => ({ d, v, sonosName: speakers.find((s) => s.uid === v.coordinator)?.name ?? 'Sonos' })));

  const run = async (key, action, args) => {
    setBusy(key);
    try { await command(action, args); } catch (e) { onError(e); } finally { setBusy(null); }
  };
  const remove = (u) => {
    const v = verbundOf(u);
    return v ? run(u.key, 'detach_scene', { id: v.id })
      : run(u.key, 'set_member', { coordinator: group.id, uid: u.uid, member: false });
  };

  const small = 'chip px-2.5 py-1.5 text-xs font-medium text-white/60 ring-1 ring-white/10 transition hover:bg-white/10 hover:text-white disabled:opacity-40';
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
        <ul className="mt-3 flex flex-col gap-1 border-t border-white/10 pt-3" aria-label="Räume in deiner Gruppe">
          {units.map((u) => {
            const v = verbundOf(u);
            const vol = v ? v.volume : speakers.find((s) => s.uid === u.uid)?.volume ?? 0;
            return (
              <li key={u.key} className="flex items-center gap-2">
                <button type="button" onClick={() => (v ? onEditVerbund(v) : onSettings(u.uid))}
                  title={v ? 'Verbund bearbeiten' : 'Raum-Einstellungen'}
                  className="flex w-[7.5rem] shrink-0 items-center gap-1.5 text-left text-sm font-medium sm:w-36">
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
                {u.chef ? <span className="h-8 w-8 shrink-0" /> : (
                  <button type="button" aria-label={`${u.name} aus der Gruppe nehmen`} title="Aus der Gruppe nehmen"
                    disabled={busy === u.key} onClick={() => remove(u)}
                    className="btn-icon h-8 w-8 shrink-0 text-white/50 hover:text-white disabled:opacity-40">
                    {busy === u.key
                      ? <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />
                      : <Close size={15} />}
                  </button>
                )}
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
        {units.length > 1 && (
          <button type="button" disabled={!!busy} onClick={() => run('none', 'ungroup_all')} className={small}>
            <Unlink size={14} /> {busy === 'none' ? 'Trenne …' : 'Alle trennen'}
          </button>
        )}
      </div>
    </div>
  );
}
