// Dominant, reasonably saturated colour of an (same-origin, proxied) image -> "r g b".
const cache = new Map();
const FALLBACK = '255 122 89';

/** WCAG relative luminance (0 = black, 1 = white) of r, g, b in 0–255. */
export function luminance(r, g, b) {
  const f = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

// 2.21.3: at most this luminance in light mode -> white text on accent buttons ≥ 5:1 and accent text on the
// light page ≥ 4.5:1. Before, a quick weighted sum let strong reds through (Toto red 242 66 85: only 3.7:1).
const LIGHT_MAX_LUM = 0.15;

/** Accent for the active theme: on light backgrounds a bright cover colour is too pale for text. */
export function accentFor(rgb, theme) {
  if (theme !== 'light') return rgb;
  let [r, g, b] = rgb.split(' ').map(Number);
  for (let i = 0; i < 40 && luminance(r, g, b) > LIGHT_MAX_LUM; i += 1) {
    [r, g, b] = [r, g, b].map((v) => v * 0.95);
  }
  return `${Math.round(r)} ${Math.round(g)} ${Math.round(b)}`;
}

export function dominantColor(src) {
  if (!src) return Promise.resolve(FALLBACK);
  if (cache.has(src)) return Promise.resolve(cache.get(src));
  return new Promise((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      try {
        const size = 32;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, size, size);
        const { data } = ctx.getImageData(0, 0, size, size);
        const buckets = new Map();
        for (let i = 0; i < data.length; i += 4) {
          const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
          const max = Math.max(r, g, b);
          const min = Math.min(r, g, b);
          const sat = max === 0 ? 0 : (max - min) / max;
          if (max < 40 || max > 250 || sat < 0.25) continue; // skip black/white/grey
          const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
          const e = buckets.get(key) || { n: 0, r: 0, g: 0, b: 0, w: 0 };
          const w = 1 + sat * 2;
          e.n += 1; e.w += w; e.r += r * w; e.g += g * w; e.b += b * w;
          buckets.set(key, e);
        }
        let best = null;
        for (const e of buckets.values()) if (!best || e.w > best.w) best = e;
        let rgb = FALLBACK;
        if (best) {
          let [r, g, b] = [best.r / best.w, best.g / best.w, best.b / best.w];
          // lift dark colours so the accent stays visible on the dark UI (2.8: 125, was 110 –
          // accent text on dark and black text on accent buttons both reach ~4.5:1)
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          if (lum < 125) {
            const f = 125 / Math.max(lum, 1);
            [r, g, b] = [r, g, b].map((v) => Math.min(255, v * f));
          }
          rgb = `${Math.round(r)} ${Math.round(g)} ${Math.round(b)}`;
        }
        cache.set(src, rgb);
        resolve(rgb);
      } catch {
        resolve(FALLBACK);
      }
    };
    img.onerror = () => resolve(FALLBACK);
    img.src = src;
  });
}
