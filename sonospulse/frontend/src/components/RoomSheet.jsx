import { useEffect, useState } from 'react';
import { BOND_LABEL, Sheet, StepSlider, Toggle } from './Controls.jsx';

// Room settings: rename (directly in the Sonos system), bonded devices, sound, sub, soundbar.
export default function RoomSheet({ speaker, open, onClose, command, onError }) {
  const [name, setName] = useState('');
  const [settings, setSettings] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !speaker) return;
    setName(speaker.name);
    setSettings(null);
    command('speaker_settings', { uid: speaker.uid })
      .then((s) => setSettings(s || {}))
      .catch((e) => { setSettings({}); onError(e); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, speaker?.uid]);

  if (!speaker) return null;

  const set = (key, value) => {
    setSettings((s) => ({ ...s, [key]: value }));
    command('set_speaker_setting', { uid: speaker.uid, key, value }).catch(onError);
  };

  const rename = async () => {
    setSaving(true);
    try {
      await command('rename_speaker', { uid: speaker.uid, name });
    } catch (e) {
      onError(e);
    } finally {
      setSaving(false);
    }
  };

  const has = (k) => settings && k in settings;

  return (
    <Sheet open={open} onClose={onClose} title={speaker.name}>
      <section className="mb-6">
        <label className="label mb-1.5 block" htmlFor="room-name">
          Raumname
        </label>
        <div className="flex gap-2">
          <input
            id="room-name"
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            className="field min-w-0 flex-1"
          />
          <button
            type="button"
            disabled={saving || !name.trim() || name.trim() === speaker.name}
            onClick={rename}
            className="btn btn-main"
          >
            {saving ? '…' : 'Speichern'}
          </button>
        </div>
      </section>

      <section className="mb-6 text-body">
        <div className="label mb-1">Geräte</div>
        <div className="flex justify-between py-1"><span>{speaker.model || 'Sonos'}</span><span className="text-fg-2">{speaker.ip}</span></div>
        {(speaker.bonded ?? []).map((b) => (
          <div key={b.uid} className="flex justify-between py-1">
            <span>{b.model || 'Sonos'}</span>
            <span className="text-fg-2">{BOND_LABEL[b.role] ?? b.role}</span>
          </div>
        ))}
      </section>

      <section>
        <div className="label mb-1">Klang</div>
        {settings === null ? (
          <div className="py-6 text-center text-fg-2">Lade Einstellungen …</div>
        ) : (
          <>
            {has('bass') && <StepSlider label="Bass" min={-10} max={10} value={settings.bass} onChange={(v) => set('bass', v)} />}
            {has('treble') && <StepSlider label="Höhen" min={-10} max={10} value={settings.treble} onChange={(v) => set('treble', v)} />}
            {has('loudness') && (
              <Toggle label="Loudness" hint="Mehr Bass und Höhen bei leiser Lautstärke"
                checked={settings.loudness} onChange={(v) => set('loudness', v)} />
            )}
            {has('sub_enabled') && (
              <>
                <div className="label mt-4">Sub</div>
                <Toggle label="Sub eingeschaltet" checked={settings.sub_enabled} onChange={(v) => set('sub_enabled', v)} />
              </>
            )}
            {has('sub_gain') && (
              <StepSlider label="Sub-Pegel" min={-15} max={15} value={settings.sub_gain} onChange={(v) => set('sub_gain', v)} />
            )}
            {(has('night_mode') || has('dialog_mode')) && (
              <div className="label mt-4">Soundbar</div>
            )}
            {has('night_mode') && (
              <Toggle label="Nachtmodus" hint="Laute Stellen leiser, leise lauter"
                checked={settings.night_mode} onChange={(v) => set('night_mode', v)} />
            )}
            {has('dialog_mode') && (
              <Toggle label="Sprachverbesserung" checked={settings.dialog_mode} onChange={(v) => set('dialog_mode', v)} />
            )}
            {!Object.keys(settings).length && <p className="py-3 text-body text-fg-2">Dieses Gerät meldet keine Klang-Einstellungen.</p>}
          </>
        )}
      </section>
    </Sheet>
  );
}
