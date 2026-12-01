import { useEffect, useState } from 'react';

// 2.5.2: whose device is this? Stored per device (phone, tablet).
//   null = not chosen yet (greets with the last chosen YouTube profile, like before)
//   ''   = nobody, e.g. the living-room tablet (neutral greeting)
//   id   = a YouTube Music profile: always greets this person and shows their mixes
const KEY = 'sonospulse.owner';
const EVENT = 'sonospulse-owner';

export function getOwner() {
  return localStorage.getItem(KEY);
}

export function useOwner() {
  const [owner, setOwnerState] = useState(getOwner);
  useEffect(() => {
    const on = () => setOwnerState(getOwner());
    window.addEventListener(EVENT, on);
    return () => window.removeEventListener(EVENT, on);
  }, []);
  const setOwner = (v) => {
    localStorage.setItem(KEY, v ?? '');
    window.dispatchEvent(new Event(EVENT));
  };
  return [owner, setOwner];
}
