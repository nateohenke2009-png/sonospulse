// 3.0: the back key (Android), the back swipe (iPhone, Chrome) and the browser's back button close what lies on top –
// a sheet, the big player, an opened album – instead of leaving the app.
// While something is open there is exactly ONE extra history entry; it goes away again when the last thing closes.
import { useEffect, useRef } from 'react';

const layers = []; // what is open, the top one last
let guard = false; // our extra history entry exists
let eating = 0; // history.back() calls of our own: their popstate means nothing
let timer = null;

function sync() {
  if (eating) return; // runs again as soon as our own step back has arrived
  if (layers.length && !guard) {
    window.history.pushState({ sonospulse: 'open' }, '');
    guard = true;
  } else if (!layers.length && guard) {
    guard = false;
    eating += 1;
    window.history.back();
  }
}
// a moment later: when one sheet closes and the next one opens, nothing has to change
const later = () => { clearTimeout(timer); timer = setTimeout(sync, 30); };

if (typeof window !== 'undefined') {
  window.history.scrollRestoration = 'manual'; // the app remembers the place on every page itself
  window.addEventListener('popstate', () => {
    if (eating) { eating -= 1; later(); return; }
    guard = false;
    layers[layers.length - 1]?.close();
    later(); // something is still open (or an album inside an artist page): the guard comes back
  });
}

/** `close` runs on "back" while `open` is true and nothing newer lies on top. */
export function useBack(open, close) {
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (!open) return undefined;
    const me = { close: () => latest.current?.() };
    layers.push(me);
    later();
    return () => { layers.splice(layers.indexOf(me), 1); later(); };
  }, [open]);
}
