import { deleteDoc, doc, onSnapshot, runTransaction, setDoc, updateDoc } from 'firebase/firestore';
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { db } from '../firebase';
import type { NuclearAlert } from '../types';
import type { PushPayload } from './notify';
import { pushDocId, showLocalNotification } from './push';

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

type Pending = { id: string; dueAt: number; left: number; jobOk: boolean };

export function AlertsProvider({ uid, children }: { uid: string; children: ReactNode }) {
  const [server, setServer] = useState<NuclearAlert | null>(null);
  const [serverSim, setServerSim] = useState<NuclearAlert | null>(null);
  const [localSim, setLocalSim] = useState<NuclearAlert | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const serverRef = useRef<NuclearAlert | null>(null);
  serverRef.current = server;
  const doneRef = useRef('');
  const simDoc = uid ? pushDocId(uid) : '';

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

  // The admin test alert saved by the server for this device only. It arrives when the app was closed.
  useEffect(() => {
    if (!simDoc) return;
    const off = onSnapshot(
      doc(db, 'simAlerts', simDoc),
      (s) => {
        const d = s.data();
        if (!d || !d.id || d.sim !== true || d.ackId === d.id || Date.now() - Number(d.ts ?? 0) > 6 * 36e5) { setServerSim(null); return; }
        setServerSim({
          id: String(d.id), kind: 'nuclear', sim: true, ts: Number(d.ts) || 0,
          title: String(d.title ?? 'Nuclear alert'), summary: d.summary ? String(d.summary) : undefined,
          place: d.place ? String(d.place) : undefined, country: d.country ? String(d.country) : undefined,
          lat: Number(d.lat) || 0, lon: Number(d.lon) || 0,
          source: d.source ? String(d.source) : undefined, url: d.url ? String(d.url) : undefined,
        });
      },
      (e) => console.warn('sim alert:', e.message),
    );
    return off;
  }, [simDoc]);

  // At 20 seconds: if this app is open it takes the job (transaction) and runs the test here.
  // If the server already took it (for example while the app was hidden), the server runs it instead.
  const finishSim = async (p: Pending) => {
    if (doneRef.current === p.id) return;
    doneRef.current = p.id;
    let local = !p.jobOk;
    if (p.jobOk) {
      try {
        local = await runTransaction(db, async (tx) => {
          const ref = doc(db, 'jobs', 'sim');
          const snap = await tx.get(ref);
          if (snap.data()?.id !== p.id) return false; // the server already claimed it
          tx.delete(ref);
          return true;
        });
      } catch {
        local = true;
      }
    }
    setPending((cur) => (cur?.id === p.id ? null : cur));
    if (local) setLocalSim((cur) => cur ?? { ...SIM_EXAMPLE, id: p.id, ts: Date.now() });
  };

  const simulate = async () => {
    if (pending) return;
    const id = `sim-${Date.now()}`;
    const dueAt = Date.now() + SIM_SECONDS * 1000;
    doneRef.current = '';
    let jobOk = false;
    try {
      if (uid) {
        await setDoc(doc(db, 'jobs', 'sim'), { id, dueAt, createdAt: Date.now(), uid, pushDocId: pushDocId(uid) });
        jobOk = true;
      }
    } catch (e) {
      console.warn('sim job:', e); // offline or rules not updated yet: still run the test on this screen
    }
    setPending({ id, dueAt, left: SIM_SECONDS, jobOk });
  };

  // Keep the countdown in step with the clock (so a short background pause does not freeze it).
  useEffect(() => {
    if (!pending) return;
    const t = window.setInterval(() => {
      setPending((p) => {
        if (!p) return p;
        const left = Math.max(0, Math.ceil((p.dueAt - Date.now()) / 1000));
        return left === p.left ? p : { ...p, left };
      });
    }, 250);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.id]);

  useEffect(() => {
    if (pending && pending.left <= 0) void finishSim(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending?.left, pending?.id]);

  // Local test notifications on this device only: 3 in a row, then 1 every 30 seconds until OK.
  useEffect(() => {
    if (!localSim) return;
    const payload: PushPayload = {
      title: '☢ NUCLEAR ALERT — SIMULATION',
      body: `${localSim.title}. Open Frontline and press OK. Example only, not a real report.`,
      tag: `nuclear-${localSim.id}`, kind: 'nuclear', alertId: localSim.id, url: '/',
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
  }, [localSim]);

  const active = localSim ?? serverSim ?? server;

  // Close any notifications still in the phone's tray for this alert.
  const closeTray = (id: string) => {
    try {
      navigator.serviceWorker?.controller?.postMessage({ type: 'ack', id });
      void navigator.serviceWorker?.ready.then((reg) => reg.active?.postMessage({ type: 'ack', id })).catch(() => {});
    } catch { /* no service worker here */ }
  };

  const ack = () => {
    const cur = active;
    if (!cur) return;
    closeTray(cur.id);
    if (cur.sim) {
      void deleteDoc(doc(db, 'jobs', 'sim')).catch(() => {});
      if (simDoc) void updateDoc(doc(db, 'simAlerts', simDoc), { ackId: cur.id, ackTs: Date.now() }).catch(() => {});
      setLocalSim(null);
      setServerSim(null);
      return;
    }
    const s = serverRef.current;
    if (!s) return;
    void updateDoc(doc(db, 'alerts', 'latest'), { ackId: s.id, ackTs: Date.now() }).catch((e) => console.warn('ack:', e));
  };

  const value = useMemo(
    () => ({ alert: active, ack, simulate, simCountdown: pending?.left ?? null }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [active, pending?.left],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
