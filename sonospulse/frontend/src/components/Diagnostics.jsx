import { useState } from 'react';
import { apiGet } from '../lib/api.js';
import { copyText } from '../lib/clipboard.js';


/** Self-test + live log + "copy report" – for quick help when something does not play. */
export default function Diagnostics({ state, onError }) {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const run = async () => {
    setBusy(true);
    try { setData(await apiGet('diagnostics')); } catch (e) { onError(e); } finally { setBusy(false); }
  };

  const report = () => {
    const lines = [`SonosPulse-Bericht ${new Date().toLocaleString('de-DE')}`, ''];
    (data?.checks ?? []).forEach((c) => lines.push(`${c.ok === true ? '✓' : c.ok === false ? '✗' : '•'} ${c.name}: ${c.detail ?? ''}`));
    lines.push('', '--- Log ---', data?.log ?? '');
    copyText(lines.join('\n')).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); }).catch(onError);
  };

  return (
    <div className="mt-5">
      <div className="mb-2 text-meta font-semibold text-fg-2">Diagnose</div>
      <div className="flex gap-2">
        <button type="button" onClick={run} disabled={busy}
          className="flex-1 rounded-md bg-fill py-2.5 text-body font-semibold transition disabled:opacity-50">
          {busy ? 'Teste …' : data ? 'Erneut testen' : 'Selbsttest starten'}
        </button>
        {data && (
          <button type="button" onClick={report}
            className="flex-1 rounded-md bg-fill-2 py-2.5 text-body font-semibold text-page transition ">
            {copied ? 'Kopiert ✓' : 'Bericht kopieren'}
          </button>
        )}
      </div>
      {data && (
        <>
          <ul className="mt-3 divide-y divide-line bg-fill rounded-md px-4">
            {data.checks.map((c) => (
              <li key={c.name} className="flex gap-3 py-2 text-body">
                <span className={`w-4 shrink-0 font-bold ${c.ok === true ? 'text-fg' : c.ok === false ? 'text-bad' : 'text-fg-2'}`}>
                  {c.ok === true ? '✓' : c.ok === false ? '✗' : '•'}
                </span>
                <span className="min-w-0">
                  <span className="font-medium">{c.name}</span>
                  {c.detail && <span className="block break-words text-meta text-fg-2">{c.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
          <pre className="scroll-thin mt-3 max-h-64 select-text overflow-auto whitespace-pre-wrap break-all rounded-md bg-page/80 p-3 font-mono text-meta leading-snug text-fg-2">
            {data.log || 'Noch keine Log-Einträge.'}
          </pre>
        </>
      )}
    </div>
  );
}
