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
    <div className="border-t border-line pt-4">
      <div className="flex items-center justify-between gap-3">
        <span className="min-w-0 text-body text-fg-2">SonosPulse {res?.current ?? '…'}{appVersion ? ` · App ${appVersion}` : ''}</span>
        <button type="button" onClick={run} disabled={busy} className="btn shrink-0">{busy ? 'Suche …' : 'Nach Updates suchen'}</button>
      </div>
      {res?.update === true && <p className="note mt-3"><b className="text-fg">SonosPulse {res.latest} ist da.</b> In Home Assistant: Einstellungen → Add-ons → SonosPulse → Aktualisieren.</p>}
      {asked && res?.update === false && <p className="mt-2 text-body">SonosPulse ist aktuell.</p>}
      {asked && res?.error && <p className="mt-2 text-meta text-fg-2">Konnte SonosPulse nicht prüfen: {res.error}</p>}
      {asked && appVersion && canAskApp && <p className="mt-2 text-meta text-fg-2">Die App prüft sich selbst. Gibt es etwas Neues, erscheint gleich ein Hinweis.</p>}
      {asked && appVersion && !canAskApp && <p className="mt-2 text-meta text-fg-2">App-Update: in der App die Zurück-Taste drücken, dann „Nach Updates suchen“.</p>}
    </div>
  );
}
