// Screenshots of the preview server with a headless Edge/Chrome of its own (own empty profile, no npm packages).
//   node mock/shoot.mjs <outDir> <baseUrl> <shots.mjs> [filter]
// shots.mjs: export default [{ name, scene, size: 'phone'|'tablet'|'desktop'|[w,h], theme, storage, steps: async (p) => {} }]
// Shots of the same scene run side by side (the pretend house has ONE state), scenes one after the other.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const [outDir, base, file, filter] = process.argv.slice(2);
const BROWSER = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/chromium'].find(existsSync);
const SIZES = { phone: [390, 844, 2, true], small: [360, 640, 2, true], tablet: [1180, 820, 1, true], portrait: [800, 1180, 1, true], desktop: [1440, 900, 1, false] };
const PARALLEL = freemem() < 1.5e9 ? 3 : 4; // a small laptop stays usable
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

const all = (await import(pathToFileURL(file))).default.filter((s) => !filter || new RegExp(filter).test(s.name));
mkdirSync(outDir, { recursive: true });
const profile = mkdtempSync(join(tmpdir(), 'sp-shoot-'));
const proc = spawn(BROWSER, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--mute-audio', '--disable-extensions', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
process.on('exit', () => proc.kill());
const wsUrl = await new Promise((resolve, reject) => {
  let t = '';
  proc.stderr.on('data', (d) => { t += d; const m = t.match(/ws:\/\/\S+/); if (m) resolve(m[0]); });
  setTimeout(() => reject(new Error(`Browser startet nicht: ${t.slice(0, 300)}`)), 15000);
});
const ws = new WebSocket(wsUrl);
await new Promise((r) => { ws.onopen = r; });
ws.onclose = () => { console.log('ABBRUCH: Der Browser wurde beendet (zu wenig Speicher?)'); process.exit(1); };
let id = 0;
const waiting = new Map();
const listeners = new Map();
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.reject(new Error(m.error.message)) : w.resolve(m.result); } else listeners.get(m.sessionId)?.(m);
};
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { id += 1; waiting.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params, sessionId })); });

async function shoot(s) {
  const [w, h, dpr, mobile] = Array.isArray(s.size) ? [...s.size, 1, false].slice(0, 4) : SIZES[s.size ?? 'phone'];
  const { browserContextId } = await send('Target.createBrowserContext');
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, width: w, height: h });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const c = (m, p) => send(m, p, sessionId);
  const problems = [];
  listeners.set(sessionId, (m) => {
    if (m.method === 'Runtime.exceptionThrown') problems.push(m.params.exceptionDetails.exception?.description?.split('\n')[0] ?? 'Fehler');
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') problems.push(m.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 200));
  });
  await Promise.all([c('Page.enable'), c('Runtime.enable')]);
  await c('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: dpr, mobile });
  if (mobile) await c('Emulation.setTouchEmulationEnabled', { enabled: true });
  await c('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: s.theme ?? 'light' }] });
  const store = { 'sonospulse.owner': 'nate', ...s.storage };
  await c('Page.addScriptToEvaluateOnNewDocument', { source: `try{for(const [k,v] of Object.entries(${JSON.stringify(store)})) if(localStorage.getItem(k)===null) v===null?0:localStorage.setItem(k,v);}catch{}` });
  if (s.init) await c('Page.addScriptToEvaluateOnNewDocument', { source: `(${s.init})()` });
  await c('Page.navigate', { url: base + (s.path ?? '/') });
  const page = {
    w, h, wait: sleep, cdp: c,
    eval: async (fn, ...a) => { const r = await c('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(a)})`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? 'eval'); return r.result.value; },
    // click by aria-label or visible text; `nth` picks one of several
    click: async (text, nth = 0) => {
      const pos = await page.eval((t, n) => {
        const els = [...document.querySelectorAll('button,a,[role=button],[role=tab],[role=switch],label,input')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && getComputedStyle(e).visibility !== 'hidden'; });
        const hit = els.filter((e) => e.getAttribute('aria-label') === t || e.textContent.trim() === t);
        const e = (hit.length ? hit : els.filter((x) => (x.getAttribute('aria-label') ?? '').startsWith(t) || x.textContent.trim().startsWith(t)))[n];
        if (!e) return null;
        e.scrollIntoView({ block: 'nearest' });
        const r = e.getBoundingClientRect();
        return [r.x + r.width / 2, r.y + r.height / 2];
      }, text, nth);
      if (!pos) throw new Error(`nicht gefunden: ${text}`);
      await page.tap(...pos);
    },
    tap: async (x, y) => { for (const type of ['mousePressed', 'mouseReleased']) await c('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, buttons: 1 }); await sleep(450); },
    hold: async (x, y, ms = 750) => { await c('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await sleep(ms); await c('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(450); },
    drag: async (from, to, steps = 12) => {
      await c('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: from[0], y: from[1] }] });
      for (let i = 1; i <= steps; i += 1) { await c('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from[0] + ((to[0] - from[0]) * i) / steps, y: from[1] + ((to[1] - from[1]) * i) / steps }] }); await sleep(16); }
      await c('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(450);
    },
    type: async (text) => { await c('Input.insertText', { text }); await sleep(900); },
    key: async (key) => { await c('Input.dispatchKeyEvent', { type: 'keyDown', key }); await c('Input.dispatchKeyEvent', { type: 'keyUp', key }); await sleep(300); },
    scroll: async (y) => { await page.eval((v) => { (document.querySelector('[data-scroll]') ?? window).scrollTo(0, v); window.scrollTo(0, v); }, y); await sleep(500); },
    shot: async (name) => {
      const { data } = await c('Page.captureScreenshot', { format: 'jpeg', quality: 86 });
      writeFileSync(join(outDir, `${name}.jpg`), Buffer.from(data, 'base64'));
    },
  };
  let note = '';
  try {
    await sleep(s.settle ?? 1900);
    await s.steps?.(page);
    if (!s.noshot) await page.shot(s.name);
    if (s.check) note = await s.check(page) ?? '';
  } catch (e) { problems.push(`SCHRITT: ${e.message}`); try { await page.shot(`${s.name}--fehler`); } catch { /* gone */ } }
  await send('Target.disposeBrowserContext', { browserContextId }).catch(() => {});
  console.log(`${problems.length ? 'FEHLER' : 'ok    '} ${s.name}${note ? `  ${typeof note === 'string' ? note : JSON.stringify(note)}` : ''}${problems.length ? `\n   ${[...new Set(problems)].slice(0, 6).join('\n   ')}` : ''}`);
  return problems.length;
}

const t0 = Date.now();
let bad = 0;
const scenes = [...new Set(all.map((s) => s.scene ?? 'musik'))];
for (const scene of scenes) {
  await fetch(`${base}/mock/${scene}`);
  const list = all.filter((s) => (s.scene ?? 'musik') === scene);
  // shots that change the house run alone, after the harmless ones
  const calm = list.filter((s) => !s.alone);
  let i = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => { while (i < calm.length) { const s = calm[i]; i += 1; bad += (await shoot(s)) ? 1 : 0; } }));
  for (const s of list.filter((x) => x.alone)) { await fetch(`${base}/mock/${scene}`); bad += (await shoot(s)) ? 1 : 0; }
}
console.log(`${all.length} Bilder, ${bad} mit Fehlern, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
ws.onclose = null;
ws.close();
proc.kill();
await sleep(600);
try { rmSync(profile, { recursive: true, force: true }); } catch { /* the browser still closes its files */ }
process.exit(bad ? 1 : 0);
