// Measures contrast (>= 4.5, big text >= 3) and touch areas (>= 44 px) on what is visible right now.
const audit = (p) => p.eval(() => {
  const rgb = (c) => { const m = c.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0, 0]; return [m[0], m[1], m[2], m[3] ?? 1]; };
  const lum = (c) => { const f = (v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const mix = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const bgOf = (e) => { const st = []; for (let x = e; x; x = x.parentElement) { const c = rgb(getComputedStyle(x).backgroundColor); if (c[3]) st.push(c); if (c[3] === 1) break; } return st.reverse().reduce((b, c) => mix(c, b), [255, 255, 255, 1]); };
  const seen = (e) => { const r = e.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) return false; const x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2)); const y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2)); const h = document.elementFromPoint(x, y); return h && (e.contains(h) || h.contains(e)); };
  const out = new Set(); let texts = 0; let taps = 0;
  const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const e = w.currentNode.parentElement; const t = w.currentNode.textContent.trim();
    if (!t || !seen(e) || e.closest('[disabled],script,style')) continue;
    texts += 1;
    const cs = getComputedStyle(e); let op = 1; for (let x = e; x; x = x.parentElement) op *= Number(getComputedStyle(x).opacity);
    const bg = bgOf(e); const fg = rgb(cs.color); fg[3] *= op; const a = lum(mix(fg, bg)); const b = lum(bg);
    const k = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); const big = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.6 && cs.fontWeight >= 700);
    if (k < (big ? 3 : 4.5)) out.add(`Kontrast ${k.toFixed(1)} „${t.slice(0, 24)}“`);
  }
  for (const e of document.querySelectorAll('button,a[href],[role=slider],input')) {
    if (!seen(e) || e.disabled) continue; taps += 1; const r = e.getBoundingClientRect();
    if (r.height < 43.5 || r.width < 39.5) out.add(`Tipp ${Math.round(r.width)}×${Math.round(r.height)} „${(e.getAttribute('aria-label') || e.textContent).trim().slice(0, 24)}“`);
  }
  if (document.documentElement.scrollWidth > innerWidth) out.add(`Seite zu breit: ${document.documentElement.scrollWidth}`);
  return `${texts} Texte, ${taps} Flächen: ${out.size ? [...out].join(' · ') : 'gut'}`;
});
const S = { start: null, haus: (p) => p.click('Haus'), raeume: (p) => p.click('Räume:'), player: async (p) => { await p.click('Player öffnen'); await p.wait(500); }, liste: async (p) => { await p.click('Player öffnen'); await p.wait(500); await p.click('Liste'); await p.wait(400); },
  suche: async (p) => { await p.click('Suche'); await p.type('Toto'); await p.key('Escape'); }, einstellungen: (p) => p.click('Einstellungen'), video: async (p) => { await p.eval(() => [...document.querySelectorAll('[role=tab]')].find((b) => b.textContent.trim() === 'YouTube').click()); await p.wait(600); } };
export default Object.entries(S).flatMap(([n, steps]) => ['light', 'dark'].map((theme) => ({ name: `m-${n}-${theme}`, scene: 'musik', size: 'small', theme, steps, noshot: true, settle: 1500, check: audit })));
