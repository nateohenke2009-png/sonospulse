import { useState } from 'react';
import { apiGet } from '../lib/api.js';

function copyText(text) {
  // http (no secure context) has no navigator.clipboard -> textarea fallback
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(ta);
  return ok ? Promise.resolve() : Promise.reject(new Error('Kopieren nicht möglich – Text bitte markieren.'));
}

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
      <div className="mb-2 text-xs font-semibold uppercase tracking-widest text-white/45">Diagnose</div>
      <div className="flex gap-2">
        <button type="button" onClick={run} disabled={busy}
          className="flex-1 rounded-xl bg-white/10 py-2.5 text-sm font-semibold ring-1 ring-white/10 transition active:scale-95 disabled:opacity-50">
          {busy ? 'Teste …' : data ? 'Erneut testen' : 'Selbsttest starten'}
        </button>
        {data && (
          <button type="button" onClick={report}
            className="flex-1 rounded-xl bg-accent py-2.5 text-sm font-semibold text-black transition active:scale-95">
            {copied ? 'Kopiert ✓' : 'Bericht kopieren'}
          </button>
        )}
      </div>
      {data && (
        <>
          <ul className="mt-3 divide-y divide-white/5 rounded-2xl bg-white/5 px-4">
            {data.checks.map((c) => (
              <li key={c.name} className="flex gap-3 py-2 text-sm">
                <span className={`w-4 shrink-0 font-bold ${c.ok === true ? 'text-emerald-400' : c.ok === false ? 'text-red-400' : 'text-white/40'}`}>
                  {c.ok === true ? '✓' : c.ok === false ? '✗' : '•'}
                </span>
                <span className="min-w-0">
                  <span className="font-medium">{c.name}</span>
                  {c.detail && <span className="block break-words text-xs text-white/50">{c.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
          <pre className="scroll-thin mt-3 max-h-64 select-text overflow-auto whitespace-pre-wrap break-all rounded-2xl bg-black/40 p-3 font-mono text-[11px] leading-snug text-white/70">
            {data.log || 'Noch keine Log-Einträge.'}
          </pre>
        </>
      )}
    </div>
  );
}
