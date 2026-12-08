import { useCallback, useEffect, useRef, useState } from 'react';
import { apiGet, restCommand, wsUrl } from '../lib/api.js';

// 2.26: commands that regroup speakers can take longer than the usual 10 s (👑 copies the Sonos queue)
const SLOW = { make_chef: 45000, leave_group: 30000, group_all: 20000, ungroup_all: 20000 };

// Live state over WebSocket (./ws) with auto-reconnect, ping/pong keep-alive and a
// REST fallback (./api/...) for commands and polling while the socket is down.
export function useSonosPulse() {
  const [state, setState] = useState(null);
  const [connected, setConnected] = useState(false);
  const wsRef = useRef(null);
  const pending = useRef(new Map());
  const seq = useRef(0);
  const clockOffset = useRef(0);

  const applyState = useCallback((data) => {
    if (data?.server_time) clockOffset.current = Date.now() - data.server_time;
    setState(data);
  }, []);

  useEffect(() => {
    let closed = false;
    let retry = 0;
    let retryTimer = null;
    let pollTimer = null;
    let pingTimer = null;

    const poll = async () => {
      try {
        applyState(await apiGet('state'));
      } catch { /* backend restarting */ }
    };

    const connect = () => {
      if (closed) return;
      const ws = new WebSocket(wsUrl());
      wsRef.current = ws;
      ws.onopen = () => {
        retry = 0;
        setConnected(true);
        clearInterval(pollTimer);
        pingTimer = setInterval(() => {
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'ping' }));
        }, 25000);
      };
      ws.onmessage = (ev) => {
        let msg;
        try { msg = JSON.parse(ev.data); } catch { return; }
        if (msg.type === 'state') applyState(msg.data);
        else if (msg.type === 'ack' && pending.current.has(msg.id)) {
          const p = pending.current.get(msg.id);
          pending.current.delete(msg.id);
          clearTimeout(p.timer);
          msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error || 'Fehler'));
        }
      };
      ws.onclose = () => {
        setConnected(false);
        clearInterval(pingTimer);
        if (wsRef.current === ws) wsRef.current = null;
        for (const p of pending.current.values()) {
          clearTimeout(p.timer);
          p.reject(new Error('Verbindung getrennt'));
        }
        pending.current.clear();
        if (closed) return;
        clearInterval(pollTimer);
        pollTimer = setInterval(poll, 3000);
        retryTimer = setTimeout(connect, Math.min(10000, 500 * 2 ** retry++));
      };
      ws.onerror = () => ws.close();
    };

    poll();
    connect();

    const onVisible = () => {
      if (document.visibilityState === 'visible' && !wsRef.current) {
        clearTimeout(retryTimer);
        retry = 0;
        connect();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      closed = true;
      document.removeEventListener('visibilitychange', onVisible);
      clearTimeout(retryTimer);
      clearInterval(pollTimer);
      clearInterval(pingTimer);
      wsRef.current?.close();
    };
  }, [applyState]);

  const command = useCallback((action, args = {}) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== 1) return restCommand(action, args);
    const id = ++seq.current;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.current.delete(id);
        reject(new Error('Zeitüberschreitung'));
      }, SLOW[action] ?? 10000);
      pending.current.set(id, { resolve, reject, timer });
      ws.send(JSON.stringify({ type: 'command', id, action, args }));
    });
  }, []);

  return { state, connected, command, clockOffset };
}

// Re-render every `ms` (for the interpolated progress bar)
export function useTicker(active, ms = 250) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return undefined;
    // 2.6.2: no re-render while the page is hidden (background tab, phone screen off)
    const t = setInterval(() => { if (!document.hidden) setTick((x) => x + 1); }, ms);
    return () => clearInterval(t);
  }, [active, ms]);
}
