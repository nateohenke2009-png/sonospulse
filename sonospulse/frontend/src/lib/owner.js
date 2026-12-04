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

// 2.18: the owner is a USER (any number, name only; a YouTube profile can be linked). Users made
// from the old YouTube profiles keep the profile's id, so a device chosen before 2.18 stays the same.
export function ownerUser(users, owner = getOwner()) {
  if (!owner) return null;
  return (users ?? []).find((u) => u.id === owner) ?? null;
}

/** YouTube profile whose mixes this device shows first: its owner's, else the one looked at last. */
export function ownerProfileId(users, owner = getOwner()) {
  return ownerUser(users, owner)?.yt || localStorage.getItem('sonospulse.ytprofile') || '';
}
