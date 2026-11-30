// Ingress-safe URL helpers: NEVER absolute root paths or hard-coded ports.
// Works under /api/hassio_ingress/<token>/ (Home Assistant) and http://<ip>:8077/ (tablet).

function baseDir() {
  const p = window.location.pathname;
  return p.endsWith('/') ? p : p.replace(/[^/]*$/, '');
}

export function wsUrl() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${baseDir()}ws`;
}

export function artUrl(url) {
  if (!url) return '';
  return `./api/art?url=${encodeURIComponent(url)}`;
}

export async function apiGet(path) {
  const r = await fetch(`./api/${path}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export async function apiPost(path, body) {
  const r = await fetch(`./api/${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

const enc = encodeURIComponent;

// REST fallback for every WebSocket command (used while the socket reconnects)
export function restCommand(action, a = {}) {
  switch (action) {
    case 'transport': return apiPost(`transport/${a.action}`, { position: a.position });
    case 'speaker_volume': return apiPost(`speakers/${enc(a.uid)}/volume`, { volume: a.volume });
    case 'speaker_mute': return apiPost(`speakers/${enc(a.uid)}/mute`, { mute: a.mute });
    case 'group_volume': return apiPost(`groups/${enc(a.coordinator)}/volume`, { volume: a.volume, phase: a.phase });
    case 'group_mute': return apiPost(`groups/${enc(a.coordinator)}/mute`, { mute: a.mute });
    case 'set_member': return apiPost(`groups/${enc(a.coordinator)}/members/${enc(a.uid)}`, { member: a.member });
    case 'activate_group': return apiPost('groups/active', { uid: a.uid });
    case 'group_all': return apiPost('groups/all');
    case 'ungroup_all': return apiPost('groups/none');
    case 'play_favorite': return apiPost('favorites/play', { id: a.id });
    default: return Promise.reject(new Error(`unknown command ${action}`));
  }
}
