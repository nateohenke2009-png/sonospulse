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
    <div className="bg-fill mb-5 rounded-md p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-meta font-semibold text-fg-2">Updates</div>
          <div className="mt-0.5 truncate text-body">
            SonosPulse <b>{res?.current ?? '…'}</b>{appVersion ? <> · App <b>{appVersion}</b></> : null}
          </div>
        </div>
        <button type="button" onClick={run} disabled={busy}
          className="shrink-0 rounded-md bg-fill px-4 py-2 text-body font-semibold transition disabled:opacity-50">
          {busy ? 'Suche …' : 'Nach Updates suchen'}
        </button>
      </div>

      {res?.update === true && (
        <div className="mt-3 rounded-md bg-fill px-3 py-2 text-body text-fg">
          <b>SonosPulse {res.latest} ist verfügbar.</b> In Home Assistant: Einstellungen → Add-ons → SonosPulse →
          Aktualisieren. Tipp: dort „Automatisch aktualisieren“ einschalten.
        </div>
      )}
      {asked && res?.update === false && (
        <div className="mt-3 rounded-md bg-fill px-3 py-2 text-body text-fg">SonosPulse ist aktuell ✓</div>
      )}
      {asked && res?.error && <div className="mt-3 text-meta text-fg-2">Konnte SonosPulse nicht prüfen: {res.error}</div>}
      {asked && appVersion && canAskApp && (
        <p className="mt-2 text-meta text-fg-2">Die App prüft sich selbst – gibt es ein App-Update, erscheint gleich ein Hinweis.</p>
      )}
      {appVersion && !canAskApp && (
        <p className="mt-2 text-meta text-fg-2">
          App-Update: in der App die <b>Zurück-Taste</b> → „Nach Updates suchen“. Ab dem nächsten App-Update geht es direkt hier.
        </p>
      )}
    </div>
  );
}
