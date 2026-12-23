// YouTube Music profile: sign in with a cookies.txt file, a copied cookie or (only if it was set up) Google.
import { useEffect, useState } from 'react';
import { apiPost } from '../lib/api.js';
import { Sheet } from './Controls.jsx';
import { GoogleLogin, useYtGoogle } from './YtGoogleLogin.jsx';
import { TextTabs } from './ui.jsx';

export default function ProfileSheet({ open, onClose, onSaved, onError, profile }) {
  const [name, setName] = useState('');
  const [headers, setHeaders] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // 2.14: cookies.txt file (easiest) or copied cookie; the Google login (2.9) only if it was set up –
  // YouTube blocks it for own Google apps since 2025
  const [mode, setMode] = useState('file');
  const [google] = useYtGoogle([open]);
  const [fileName, setFileName] = useState('');
  useEffect(() => {
    if (open) { setName(profile?.name ?? ''); setHeaders(''); setError(null); setMode('file'); setFileName(''); }
  }, [open, profile]);
  const readFile = (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    setError(null);
    f.text().then((t) => { setHeaders(t); setFileName(f.name); }).catch((err) => setError(String(err)));
  };
  const modes = [['file', 'Datei (einfach)'], ['cookie', 'Cookie kopieren'], ...(google?.configured ? [['google', 'Mit Google']] : [])];
  const googleDone = (r) => {
    onSaved();
    onClose();
    if (r?.test_mode_days) {
      window.alert(`Angemeldet ✓ – aber deine Google-App steht noch auf „Testen“. Google meldet das Profil dann nach ${r.test_mode_days} Tagen ab.\n\nIn der Google Cloud Console unter „Google Auth Platform“ → „Zielgruppe“ → „App veröffentlichen“ und das Profil danach noch einmal anmelden.`);
    }
  };
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiPost('music/youtube/profiles', { name, headers, id: profile?.id });
      onSaved();
      onClose();
    } catch (e) {
      setError(e?.message || String(e)); // shown inside the dialog – a toast would hide behind it
    } finally {
      setBusy(false);
    }
  };
  return (
    <Sheet open={open} onClose={onClose} title={profile ? `„${profile.name}“ neu anmelden` : 'YouTube-Music-Profil hinzufügen'}>
      <TextTabs tabs={modes} value={mode} onChange={setMode} label="Art der Anmeldung" className="mb-3" />
      {mode === 'google' ? <GoogleLogin profile={profile} onDone={googleDone} /> : (<>
      {mode === 'file' ? (<>
      <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-body text-fg-2">
        <li>Am <b>PC</b> in <b>Firefox</b> das Add-on <b>„cookies.txt“</b> installieren und bei der Frage <b>„In privaten Fenstern ausführen“</b> erlauben.</li>
        <li><b>Privates Fenster</b> öffnen (Strg+Umschalt+P), <b>music.youtube.com</b> öffnen und mit dem gewünschten Konto anmelden.</li>
        <li>Oben auf das <b>cookies.txt-Symbol</b> klicken → <b>„Current Site“</b> → die Datei wird gespeichert.</li>
        <li>Die Datei unten auswählen und speichern.</li>
        <li>Danach das private Fenster sofort <b>schließen – nicht abmelden</b>, die Anmeldung <b>nie wieder öffnen</b> und die Datei löschen.</li>
      </ol>
      <label className="label mb-1 block" htmlFor="yt-name">Name</label>
      <input id="yt-name" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="z. B. Anna"
        className="field mb-3" />
      <label className="btn mb-3 w-full cursor-pointer">
        <input type="file" accept=".txt,text/plain" onChange={readFile} className="sr-only" />
        {fileName ? `✓ ${fileName}` : 'cookies.txt auswählen …'}
      </label>
      </>) : (<>
      <ol className="mb-4 list-decimal space-y-1.5 pl-5 text-body text-fg-2">
        <li>Am <b>PC</b> in <b>Firefox</b> ein <b>privates Fenster</b> öffnen (Strg+Umschalt+P), dort <b>music.youtube.com</b> öffnen und mit dem gewünschten Konto anmelden.</li>
        <li><b>F12</b> drücken → Reiter <b>„Netzwerk“</b> → ins Filterfeld <b>browse</b> tippen.</li>
        <li>Auf der Seite links <b>„Startseite“</b> klicken → einen Eintrag <b>browse?…</b> anklicken → <b>„Kopfzeilen“</b>.</li>
        <li>Unter <b>„Anfrage-Kopfzeilen“</b> bei <b>Cookie</b> den <b>ganzen langen Wert</b> markieren und kopieren.</li>
        <li>Unten einfügen – nur den Wert genügt. (Alle Anfrage-Kopfzeilen gehen auch.)</li>
        <li>Nach dem Speichern das private Fenster sofort <b>schließen – nicht abmelden</b>. Sonst macht Google den Cookie ungültig.</li>
        <li>Diese Anmeldung danach <b>nie wieder öffnen</b> und den Cookie <b>nirgends sonst</b> eintragen – dann hält er Wochen.</li>
      </ol>
      <label className="label mb-1 block" htmlFor="yt-name">Name</label>
      <input id="yt-name" value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="z. B. Anna"
        className="field mb-3" />
      <label className="label mb-1 block" htmlFor="yt-h">Cookie</label>
      <textarea id="yt-h" value={headers} onChange={(e) => setHeaders(e.target.value)} rows={6}
        placeholder="YSC=…; SAPISID=…; …"
        className="field mb-2 font-mono text-meta" />
      </>)}
      {error && <p className="note mb-3 text-bad">{error}</p>}
      {mode === 'cookie' ? (
      <p className="note mb-3 text-meta">
        <b>Warum Firefox?</b> Chrome (und Edge) binden die Google-Anmeldung inzwischen an den Computer – ein von dort
        kopierter Cookie läuft oft schon nach Stunden ab. Geht es nur mit Chrome: gleiche Schritte im Inkognito-Fenster
        (Strg+Umschalt+N), Reiter „Network“ → „Headers“ → „Request Headers“.
      </p>
      ) : (
      <p className="note mb-3 text-meta">
        <b>Warum Firefox?</b> Chrome (und Edge) binden die Google-Anmeldung inzwischen an den Computer – eine von dort
        exportierte Anmeldung läuft oft schon nach Stunden ab.
      </p>
      )}
      <p className="mb-4 text-meta text-fg-2">Den Cookie nirgends sonst einfügen oder verschicken – er ist wie ein Schlüssel zu deinem Konto. Die Daten bleiben auf deinem Home Assistant. Läuft die Anmeldung irgendwann ab, einfach neu einfügen.</p>
      <button type="button" disabled={busy || !name.trim() || !headers.trim()} onClick={save}
        className="btn btn-main w-full">
        {busy ? 'Prüfe Anmeldung …' : 'Speichern'}
      </button>
      </>)}
    </Sheet>
  );
}
