import { useEffect, useRef } from 'react';
import { useAuth } from '../context/AuthContext';

const PLANTS_API_BASE =
  import.meta.env.VITE_PLANTS_API_URL || 'https://plantsapi.abhijeetkharkar.com';
const LOGIN_RECORDED_SS_KEY = 'plants-telemetry-login-recorded';
const HEARTBEAT_INTERVAL_MS = 60_000;

/**
 * Lightweight user engagement telemetry:
 * - Records 1 login event per authenticated browser session.
 * - Sends periodic active-time heartbeats every 60s while the tab is visible.
 * - Flushes elapsed active seconds on tab hide/close using keepalive fetch.
 */
export function useTelemetry(enabled: boolean) {
  const { user, userEmail, getIdToken } = useAuth();
  const lastPulseAtRef = useRef<number>(0);

  useEffect(() => {
    if (!enabled || !user || !userEmail) return;

    let cancelled = false;
    lastPulseAtRef.current = Date.now();

    const sendPulse = async (
      event: 'login' | 'heartbeat',
      durationSeconds: number,
      keepalive = false,
    ) => {
      try {
        const token = await getIdToken();
        if (!token || cancelled) return;
        await fetch(`${PLANTS_API_BASE}/plants/telemetry/heartbeat`, {
          method: 'POST',
          keepalive,
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ event, durationSeconds }),
        });
      } catch {
        // telemetry is best-effort; never disturb user experience
      }
    };

    // Record initial session login once per browser tab session
    const sessionKey = `${LOGIN_RECORDED_SS_KEY}:${userEmail}`;
    let alreadyLogged = false;
    try {
      alreadyLogged = sessionStorage.getItem(sessionKey) === '1';
      if (!alreadyLogged) sessionStorage.setItem(sessionKey, '1');
    } catch {
      // ignore storage restrictions
    }
    void sendPulse(alreadyLogged ? 'heartbeat' : 'login', 0);

    const flushActiveTime = (keepalive = false) => {
      const now = Date.now();
      const elapsedSec = Math.min(120, Math.max(0, Math.round((now - lastPulseAtRef.current) / 1000)));
      lastPulseAtRef.current = now;
      if (elapsedSec > 0) {
        void sendPulse('heartbeat', elapsedSec, keepalive);
      }
    };

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        flushActiveTime(false);
      } else {
        lastPulseAtRef.current = Date.now();
      }
    }, HEARTBEAT_INTERVAL_MS);

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushActiveTime(true);
      } else {
        lastPulseAtRef.current = Date.now();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [enabled, user, userEmail, getIdToken]);
}
