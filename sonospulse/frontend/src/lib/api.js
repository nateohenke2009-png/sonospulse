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
  if (!r.ok) {
    const data = await r.json().catch(() => ({}));
    throw new Error(data.error || `HTTP ${r.status}`);
  }
  return r.json();
}

// 2.12: the room this device controls – queue calls go to the player of that room
let deviceRoom = null;
/** 2.23.1: the room this device controls (null = the active group) */
export const getDeviceRoom = () => deviceRoom;
export function setDeviceRoom(uid) {
  const next = uid || null;
  // 2.21: the Android app follows this room on the lock screen, in the notification and in its widgets
  if (next !== deviceRoom) {
    try { window.SonosPulseApp?.setRoom?.(next ?? ''); } catch { /* old app */ }
  }
  deviceRoom = next;
}
// 2.12.1: "Nur hier" – this device's room is the Chef of a group but wants its own music
let deviceSolo = false;
export function setDeviceSolo(on) { deviceSolo = Boolean(on); }

// 2.21: who uses this device (⚙ → Dieses Gerät) – the server notes it for the monthly recap
function headers() {
  const h = { 'content-type': 'application/json' };
  const user = localStorage.getItem('sonospulse.owner');
  if (user) h['x-sonospulse-user'] = user;
  return h;
}

export async function apiPost(path, body) {
  let payload = body ?? {};
  if (deviceRoom && path.startsWith('queue/') && !payload.uid) payload = { ...payload, uid: deviceRoom };
  if (deviceSolo && path.startsWith('queue/') && payload.uid === deviceRoom) payload = { ...payload, solo: true };
  const r = await fetch(`./api/${path}`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(payload),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

const enc = encodeURIComponent;

export async function apiSend(method, path, body) {
  const r = await fetch(`./api/${path}`, {
    method,
    headers: headers(),
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`);
  return data;
}

// REST fallback for every WebSocket command (used while the socket reconnects).
// Resolves to the same value as the WebSocket ack ("result").
export async function restCommand(action, a = {}) {
  const data = await restCall(action, a);
  return data && typeof data === 'object' && 'ok' in data ? data.result : data;
}

function restCall(action, a) {
  switch (action) {
    case 'set_zone_enabled': return apiPost(`zones/${enc(a.id)}/enabled`, { enabled: a.enabled });
    case 'end_zone': return apiPost(`zones/${enc(a.id)}/end`);
    case 'sleep_start': return apiPost('sleep', { minutes: a.minutes, fade_minutes: a.fade_minutes, uid: a.uid });
    case 'sleep_cancel': return apiPost('sleep/cancel', { uid: a.uid });
    case 'rename_speaker': return apiPost(`speakers/${enc(a.uid)}/name`, { name: a.name });
    case 'speaker_settings': return apiGet(`speakers/${enc(a.uid)}/settings`);
    case 'set_speaker_setting': return apiPost(`speakers/${enc(a.uid)}/settings`, { key: a.key, value: a.value });
    case 'save_scene': return apiPost('scenes', a.data || {});
    case 'update_scene': return apiSend('PUT', `scenes/${enc(a.id)}`, a.data || {});
    case 'delete_scene': return apiSend('DELETE', `scenes/${enc(a.id)}`);
    case 'apply_scene': return apiPost(`scenes/${enc(a.id)}/apply`);
    case 'attach_scene': return apiPost(`scenes/${enc(a.id)}/attach`, { uid: a.uid });
    case 'detach_scene': return apiPost(`scenes/${enc(a.id)}/detach`);
    case 'scene_volume': return apiPost(`scenes/${enc(a.id)}/volume`, { volume: a.volume, phase: a.phase });
    case 'transport': return apiPost(`transport/${a.action}`, { position: a.position, uid: a.uid });
    case 'speaker_volume': return apiPost(`speakers/${enc(a.uid)}/volume`, { volume: a.volume });
    case 'speaker_mute': return apiPost(`speakers/${enc(a.uid)}/mute`, { mute: a.mute });
    case 'group_volume': return apiPost(`groups/${enc(a.coordinator)}/volume`, { volume: a.volume, phase: a.phase });
    case 'group_mute': return apiPost(`groups/${enc(a.coordinator)}/mute`, { mute: a.mute });
    case 'set_member': return apiPost(`groups/${enc(a.coordinator)}/members/${enc(a.uid)}`, { member: a.member });
    case 'make_chef': return apiPost(`speakers/${enc(a.uid)}/chef`);
    case 'link_offset': return apiPost(`links/${enc(a.uid)}/offset`, { offset_ms: a.offset_ms });
    case 'leave_group': return apiPost(`speakers/${enc(a.uid)}/leave`);
    case 'activate_group': return apiPost('groups/active', { uid: a.uid });
    case 'group_all': return apiPost('groups/all', { uid: a.uid });
    case 'ungroup_all': return apiPost('groups/none');
    case 'play_favorite': return apiPost('favorites/play', { id: a.id, title: a.title, uid: a.uid, solo: a.solo });
    default: return Promise.reject(new Error(`unknown command ${action}`));
  }
}
