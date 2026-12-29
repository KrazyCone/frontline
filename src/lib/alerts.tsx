import { doc, onSnapshot, updateDoc } from 'firebase/firestore';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { db } from '../firebase';
import type { NuclearAlert } from '../types';
import type { PushPayload } from './notify';
import { showLocalNotification } from './push';

type Alerts = {
  /** The active nuclear alert, or the admin simulation. Null when there is none or it was OK'd. */
  alert: NuclearAlert | null;
  /** Press OK: stops the repeated alerts and removes the mushroom cloud. Shared alert: OK'd for everyone. */
  ack: () => void;
  /** Admin only, this device only: start the example alert 20 seconds from now. */
  simulate: () => void;
  simCountdown: number | null;
};

const Ctx = createContext<Alerts>(null as never);
export const useAlerts = () => useContext(Ctx);

const SIM_SECONDS = 20;
const SIM_EXAMPLE: NuclearAlert = {
  id: 'sim', kind: 'nuclear', ts: 0, sim: true,
  title: 'Russia launched a nuclear strike on New York City',
  summary: 'Example alert for testing. This is not a real report.',
  place: 'New York City, United States', country: 'United States', lat: 40.7128, lon: -74.006, source: 'Frontline test',
};

export function AlertsProvider({ children }: { children: ReactNode }) {
  const [server, setServer] = useState<NuclearAlert | null>(null);
  const [sim, setSim] = useState<NuclearAlert | null>(null);
  const [simCountdown, setSimCountdown] = useState<number | null>(null);
  const serverRef = useRef<NuclearAlert | null>(null);
  serverRef.current = server;

  // The latest real nuclear alert from Firestore. It stays active until someone presses OK.
  useEffect(() => {
    const off = onSnapshot(
      doc(db, 'alerts', 'latest'),
      (s) => {
        const d = s.data();
        if (!d || !d.id || d.ackId === d.id) { setServer(null); return; }
        setServer({
          id: String(d.id), kind: 'nuclear', ts: Number(d.ts) || 0,
          title: String(d.title ?? 'Nuclear alert'), summary: d.summary ? String(d.summary) : undefined,
          place: d.place ? String(d.place) : undefined, country: d.country ? String(d.country) : undefined,
          lat: Number(d.lat) || 0, lon: Number(d.lon) || 0,
          source: d.source ? String(d.source) : undefined, url: d.url ? String(d.url) : undefined,
        });
      },
      (e) => console.warn('alerts:', e.message),
    );
    return off;
  }, []);

  // Admin simulation: count down 20 seconds, then start the example alert locally.
  const simulate = () => setSimCountdown((c) => (c === null ? SIM_SECONDS : c));
  useEffect(() => {
    if (simCountdown === null) return;
    if (simCountdown <= 0) {
      setSimCountdown(null);
      setSim({ ...SIM_EXAMPLE, id: `sim-${Date.now()}`, ts: Date.now() });
      return;
    }
    const t = window.setTimeout(() => setSimCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [simCountdown]);

  // Simulation notifications on this device only: 3 in a row, then 1 every 30 seconds until OK.
  useEffect(() => {
    if (!sim) return;
    const payload: PushPayload = {
      title: '☢ NUCLEAR ALERT — SIMULATION',
      body: `${sim.title}. Open Frontline and press OK. Example only, not a real report.`,
      tag: `nuclear-${sim.id}`, kind: 'nuclear', alertId: sim.id, url: '/',
    };
    let n = 0;
    const show = () => { n++; void showLocalNotification(payload, String(n)); };
    show();
    const first = [window.setTimeout(show, 1500), window.setTimeout(show, 3000)];
    const rep = window.setInterval(show, 30000);
    return () => {
      first.forEach((t) => window.clearTimeout(t));
      window.clearInterval(rep);
    };
  }, [sim]);

  const active = sim ?? server;
  // Close any notifications still in the phone's tray for this alert.
  const closeTray = (id: string) => {
    try {
      navigator.serviceWorker?.controller?.postMessage({ type: 'ack', id });
      void navigator.serviceWorker?.ready.then((reg) => reg.active?.postMessage({ type: 'ack', id })).catch(() => {});
    } catch { /* no service worker here */ }
  };
  const ack = () => {
    if (sim) {
      const id = sim.id;
      setSim(null);
      closeTray(id);
      return;
    }
    const cur = serverRef.current;
    if (!cur) return;
    closeTray(cur.id);
    void updateDoc(doc(db, 'alerts', 'latest'), { ackId: cur.id, ackTs: Date.now() }).catch((e) => console.warn('ack:', e));
  };

  const value = useMemo(() => ({ alert: active, ack, simulate, simCountdown }), [active, simCountdown]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
