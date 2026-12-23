import { useEffect, useState } from 'react';

// 2.6: light / dark per device. "auto" follows the phone or computer (prefers-color-scheme).
const KEY = 'sonospulse.theme';
const EVENT = 'sonospulse-theme';
const MQ = '(prefers-color-scheme: light)';
export const META = { light: '#ffffff', dark: '#0f0f11' };

export function themePref() {
  const v = localStorage.getItem(KEY);
  return v === 'light' || v === 'dark' ? v : 'auto';
}

export function systemTheme() {
  try {
    if (window.SonosPulseApp?.isNight) return window.SonosPulseApp.isNight() ? 'dark' : 'light';
  } catch { /* older app */ }
  return window.matchMedia(MQ).matches ? 'light' : 'dark';
}

export function resolveTheme(pref = themePref()) {
  if (pref === 'light' || pref === 'dark') return pref;
  return systemTheme();
}

/** Put the theme on <html> – also called once before React renders (no flash). */
export function applyTheme(theme = resolveTheme()) {
  const root = document.documentElement;
  const light = theme === 'light';
  if (root.classList.contains('light') !== light) {
    // 2.7.1: switch without colour transitions – Chrome leaves elements that are mid-transition
    // (buttons, chips) stuck in the old colour until the next reload
    root.classList.add('theme-switching');
    root.classList.toggle('light', light);
    void getComputedStyle(root).color; // apply the new colours now …
    void root.offsetHeight;
    root.classList.remove('theme-switching'); // … then transitions work normally again
  }
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', META[theme]);
  try { window.SonosPulseApp?.setDarkBars?.(theme === 'dark'); } catch { /* not in the app */ }
}

/** [pref, setPref, resolved] – every component using it stays in sync. */
export function useTheme() {
  const [pref, setPrefState] = useState(themePref);
  const [resolved, setResolved] = useState(() => resolveTheme(pref));
  useEffect(() => {
    const m = window.matchMedia(MQ);
    const update = () => {
      const p = themePref();
      setPrefState(p);
      const r = resolveTheme(p);
      setResolved(r);
      applyTheme(r);
    };
    update();
    m.addEventListener('change', update);
    window.addEventListener(EVENT, update);
    return () => {
      m.removeEventListener('change', update);
      window.removeEventListener(EVENT, update);
    };
  }, []);
  const setPref = (v) => {
    localStorage.setItem(KEY, v);
    window.dispatchEvent(new Event(EVENT));
  };
  return [pref, setPref, resolved];
}
