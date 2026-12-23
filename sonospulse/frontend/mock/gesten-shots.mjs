// Gestures, back key and Android bridge, for real against the pretend house:
//   node mock/shoot.mjs <outDir> <baseUrl> mock/gesten-shots.mjs
const st = (p) => p.eval(async () => { const s = await (await fetch('./api/state')).json(); return { np: s.groups.find((g) => g.transport === 'PLAYING')?.track?.title, title: s.now_playing?.title, vol: s.groups[0].volume, queue: (s.queue?.items ?? []).map((i) => i.title) }; });
const box = (p, sel, i = 0) => p.eval((s, n) => { const r = [...document.querySelectorAll(s)].filter((e) => e.getBoundingClientRect().width)[n]?.getBoundingClientRect(); return r && [r.x + r.width / 2, r.y + r.height / 2, r.width, r.height]; }, sel, i);
const dialogs = (p) => p.eval(() => [...document.querySelectorAll('[role=dialog]')].map((d) => d.getAttribute('aria-label')));
const playerOpen = (p) => p.eval(() => { const b = document.querySelector('[aria-label="Player schließen"]'); return Boolean(b) && getComputedStyle(b).visibility === 'visible'; });
const mini = (p) => p.eval(() => [...document.querySelectorAll('[aria-label="Player öffnen"] span')][0]?.textContent);
const back = async (p) => { await p.eval(() => window.history.back()); await p.wait(450); };
const say = (list) => { const bad = list.filter(([, ok]) => !ok).map(([n]) => n); if (bad.length) throw new Error(`GEHT NICHT: ${bad.join(', ')}`); return `gut: ${list.map(([n]) => n).join(', ')}`; };
const bridge = () => { window.calls = []; window.SonosPulseApp = new Proxy({}, { get: (_, k) => (k === 'isNight' ? () => true : (...a) => { window.calls.push([k, ...a]); }) }); };

export default [
  { name: 'g-leiste', scene: 'musik', alone: true, noshot: true, check: async (p) => {
    const r = []; const [x, y] = await box(p, '[aria-label="Player öffnen"]'); const t0 = await mini(p);
    await p.drag([x + 60, y], [x - 90, y]); await p.wait(500); const t1 = await mini(p); r.push([`Leiste nach links = nächster Song (${t0} → ${t1})`, t1 !== t0]);
    await p.drag([x, y], [x, y - 160]); r.push(['Leiste nach oben = großer Player', await playerOpen(p)]);
    const c = await box(p, '.dark-scope h1'); await p.drag([c[0] + 90, c[1]], [c[0] - 90, c[1]]); await p.wait(500); r.push(['Cover nach links = nächster Song', await mini(p) !== t1]);
    await p.drag([c[0], c[1]], [c[0], c[1] + 220]); r.push(['Cover nach unten = Player zu', !(await playerOpen(p))]);
    await p.tap(x, y); r.push(['Antippen = großer Player', await playerOpen(p)]);
    return say(r);
  } },
  { name: 'g-zurueck', scene: 'musik', noshot: true, check: async (p) => {
    const r = []; const len = await p.eval(() => window.history.length);
    await p.click('Player öffnen'); await p.wait(300); await p.click('Räume'); await p.wait(300); await p.eval(() => [...document.querySelectorAll('[role=dialog] li button')].find((b) => b.textContent.startsWith('Küche')).click()); await p.wait(400);
    r.push(['zwei Blätter offen', (await dialogs(p)).length === 2]);
    await back(p); r.push(['Zurück schließt nur das oberste Blatt', (await dialogs(p)).length === 1]);
    await back(p); r.push(['Zurück schließt das zweite, Player bleibt', (await dialogs(p)).length === 0 && await playerOpen(p)]);
    await back(p); r.push(['Zurück schließt den Player', !(await playerOpen(p))]);
    await p.click('Haus'); await p.wait(200); await back(p); r.push(['Zurück aus dem Haus führt zur Musik', await p.eval(() => document.querySelector('nav [aria-current=page]')?.textContent.includes('Musik'))]);
    await p.click('Einstellungen'); await p.wait(200); await p.click('Schließen'); await p.wait(400); await p.click('Einstellungen'); await p.wait(400); await back(p);
    r.push(['mit X schließen, neu öffnen, Zurück', (await dialogs(p)).length === 0]);
    r.push([`Verlauf wächst höchstens um 1 (${len} → ${await p.eval(() => window.history.length)})`, await p.eval(() => window.history.length) <= len + 1]);
    await p.click('Suche'); await p.type('Toto'); await p.key('Escape'); await p.wait(700); await p.click('TOTO'); await p.wait(700);
    await back(p); r.push(['Zurück vom Künstler zu den Treffern', await p.eval(() => document.body.innerText.includes('Bester Treffer'))]);
    return say(r);
  } },
  { name: 'g-listen', scene: 'musik', alone: true, noshot: true, check: async (p) => {
    const r = [];
    await p.click('Player öffnen'); await p.wait(300); await p.click('Liste'); await p.wait(500);
    const q0 = (await st(p)).queue; const [gx, gy] = await box(p, '[aria-label$="verschieben"]', 0);
    await p.drag([gx, gy], [gx, gy + 125]); await p.wait(500); const q1 = (await st(p)).queue; const name = await p.eval(() => 1) && q0.find((t, i) => t !== q1[i]);
    r.push([`Liste umsortieren (${name})`, q0.length === q1.length && q1.indexOf(name) === q0.indexOf(name) + 2]);
    await back(p); await back(p);
    await p.click('Suche'); await p.type('Toto'); await p.key('Escape'); await p.wait(700);
    const [sx, sy] = await p.eval(() => { const b = document.querySelector('[aria-label="Mehr zu Africa"]').parentElement.getBoundingClientRect(); return [b.x + 60, b.y + b.height / 2]; });
    await p.drag([sx, sy], [sx + 150, sy]); await p.wait(500); r.push(['Zeile nach rechts = als Nächstes', (await st(p)).queue.includes('Africa')]);
    await p.hold(sx + 60, sy); r.push(['Zeile halten = Menü', (await dialogs(p)).includes('Africa')]); await back(p);
    return say(r);
  } },
  { name: 'g-start', scene: 'musik', noshot: true, check: async (p) => {
    const r = [];
    await p.eval(() => { window.hits = 0; const f = window.fetch; window.fetch = (u, ...a) => { if (String(u).includes('history')) window.hits += 1; return f(u, ...a); }; window.scrollTo(0, 0); });
    await p.drag([195, 200], [195, 480], 20); await p.wait(600); r.push(['Herunterziehen lädt neu', await p.eval(() => window.hits > 0)]); await p.wait(900);
    const t = await p.eval(() => { const b = [...document.querySelectorAll('.snap-start img')].map((e) => e.getBoundingClientRect()).find((b) => b.width > 100 && b.y < 600); return [b.x + 60, b.y + 40]; });
    await p.hold(t[0], t[1]); r.push(['Cover halten = Menü', (await dialogs(p)).length === 1]); await back(p);
    await p.scroll(700); await p.click('Haus'); await p.wait(300); await p.click('Musik'); await p.wait(400); r.push(['Seite merkt sich die Stelle', await p.eval(() => Math.abs(window.scrollY - 700) < 60)]);
    await p.click('Haus'); await p.wait(500); const h = await box(p, '[aria-label="Stockwerk"]'); await p.drag([190, h[1] + 260], [190, h[1] + 90]); await p.wait(500);
    r.push(['Plan wischen = anderes Stockwerk', await p.eval(() => document.querySelector('[aria-label="Stockwerk"] [aria-selected=true]').textContent !== 'Ground floor')]);
    return say(r);
  } },
  { name: 'g-android', scene: 'musik', alone: true, noshot: true, init: bridge, storage: { 'sonospulse.tablet': '1' }, check: async (p) => {
    const r = []; const has = (k, v) => p.eval((a, b) => window.calls.some((c) => c[0] === a && (b === null || c[1] === b)), k, v ?? null);
    r.push(['Dunkel vom Handy übernommen', await p.eval(() => !document.documentElement.classList.contains('light'))]);
    r.push(['Leisten-Farbe gemeldet', await has('setDarkBars', true)], ['Display bleibt an', await has('keepScreenOn', true)], ['Lautstärke-Tasten angemeldet', await has('volumeKeys', true)]);
    const v0 = await p.eval(async () => { const s = await (await fetch('./api/state')).json(); return s.groups.map((g) => g.volume); });
    const ok = await p.eval(() => window.sonospulseVolumeKey(4)); await p.wait(500);
    const v1 = await p.eval(async () => { const s = await (await fetch('./api/state')).json(); return s.groups.map((g) => g.volume); });
    r.push([`Lautstärke-Taste (${v0} → ${v1})`, ok && v1.some((v, i) => v === v0[i] + 4)]);
    await p.click('Räume:'); await p.wait(300); await p.eval(() => [...document.querySelectorAll('[role=dialog] li button')].find((b) => b.textContent.startsWith('Bad')).click()); await p.wait(300); await p.click('Bad mit diesem Gerät steuern'); await p.wait(500);
    r.push(['Raum an das Widget gemeldet', await has('setRoom')]);
    return say(r);
  } },
];
