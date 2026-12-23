// Dominant, reasonably saturated colour of an (same-origin, proxied) image -> "r g b".
const cache = new Map();
const FALLBACK = '120 120 126'; // no colour in the cover: a neutral tone

/** WCAG relative luminance (0 = black, 1 = white) of r, g, b in 0–255. */
export function luminance(r, g, b) {
  const f = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/**
 * 3.0: the flat, dark tones the big player takes from a cover. Same hue, little saturation, fixed lightness –
 * so white text always has more than 7:1, whatever the cover looks like.
 */
export function playerTones(rgb) {
  const [r, g, b] = rgb.split(' ').map((v) => Number(v) / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  const l0 = (max + min) / 2;
  const s = d ? Math.min(0.42, (d / (1 - Math.abs(2 * l0 - 1))) * 0.6) : 0;
  const tone = (l) => {
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((((h + 6) % 6) % 2) - 1));
    const m = l - c / 2;
    const [rr, gg, bb] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][Math.floor((h + 6) % 6)];
    return [rr, gg, bb].map((v) => Math.round((v + m) * 255)).join(' ');
  };
  return { page: tone(0.17), fill: tone(0.24), fill2: tone(0.32) };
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
