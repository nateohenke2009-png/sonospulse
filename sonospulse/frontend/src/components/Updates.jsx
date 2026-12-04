import { useEffect, useState } from 'react';
import { apiGet } from '../lib/api.js';

/**
 * 2.6.3: "Nach Updates suchen" in ⚙ Einstellungen.
 *  - SonosPulse (the Home Assistant add-on): newer version on GitHub? -> where to update.
 *  - Android app: starts the app's own update check (newer apps), else explains the back-button menu.
 */
export default function Updates({ onError }) {
  const [res, setRes] = useState(null);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  const appVersion = (navigator.userAgent.match(/SonosPulseApp\/([\w.]+)/) || [])[1];
  const canAskApp = Boolean(window.SonosPulseApp?.checkUpdates);

  useEffect(() => {
    apiGet('update-check').then(setRes).catch(() => {});
  }, []);

  const run = async () => {
    setBusy(true);
    setAsked(true);
    if (canAskApp) {
      try { window.SonosPulseApp.checkUpdates(); } catch { /* older app */ }
    }
    try {
      setRes(await apiGet('update-check?force=1'));
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="surface mb-5 rounded-2xl p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-semibold uppercase tracking-widest text-white/45">Updates</div>
          <div className="mt-0.5 truncate text-sm">
            SonosPulse <b>{res?.current ?? '…'}</b>{appVersion ? <> · App <b>{appVersion}</b></> : null}
          </div>
        </div>
        <button type="button" onClick={run} disabled={busy}
          className="shrink-0 rounded-xl bg-white/10 px-4 py-2 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95 disabled:opacity-50">
          {busy ? 'Suche …' : 'Nach Updates suchen'}
        </button>
      </div>

      {res?.update === true && (
        <div className="mt-3 rounded-xl bg-amber-500/15 px-3 py-2 text-sm text-amber-100">
          <b>SonosPulse {res.latest} ist verfügbar.</b> In Home Assistant: Einstellungen → Add-ons → SonosPulse →
          Aktualisieren. Tipp: dort „Automatisch aktualisieren“ einschalten.
        </div>
      )}
      {asked && res?.update === false && (
        <div className="mt-3 rounded-xl bg-emerald-500/15 px-3 py-2 text-sm text-emerald-200">SonosPulse ist aktuell ✓</div>
      )}
      {asked && res?.error && <div className="mt-3 text-xs text-white/50">Konnte SonosPulse nicht prüfen: {res.error}</div>}
      {asked && appVersion && canAskApp && (
        <p className="mt-2 text-xs text-white/50">Die App prüft sich selbst – gibt es ein App-Update, erscheint gleich ein Hinweis.</p>
      )}
      {appVersion && !canAskApp && (
        <p className="mt-2 text-xs text-white/50">
          App-Update: in der App die <b>Zurück-Taste</b> → „Nach Updates suchen“. Ab dem nächsten App-Update geht es direkt hier.
        </p>
      )}
    </div>
  );
}
