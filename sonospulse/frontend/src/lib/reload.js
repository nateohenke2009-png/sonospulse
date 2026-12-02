// 2.12.1: after an add-on update an old page can stay alive – above all in the Android app, which keeps
// the page in memory while it is in the background. The server tells its version with every state;
// when it differs from the version this page was built with, the page reloads itself (once per version).
/* global __APP_VERSION__ */
const MINE = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const KEY = 'sonospulse.reloaded';
const isVersion = (v) => typeof v === 'string' && /^\d+\.\d+\.\d+/.test(v);

export function needsReload(server) {
  if (!isVersion(server) || !isVersion(MINE) || server === MINE) return false;
  try {
    if (sessionStorage.getItem(KEY) === server) return false; // tried already – never loop
    sessionStorage.setItem(KEY, server);
  } catch {
    return false;
  }
  return true;
}

export const pageVersion = MINE;
