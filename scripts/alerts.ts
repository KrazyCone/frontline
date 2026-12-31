// Server-side alert worker. It runs right after each news run and watches for about four minutes
// (the workflow starts it every five minutes):
// 1. Admin test: the app saves a request in jobs/sim with a due time 20 seconds ahead. If the app is
//    closed, this worker sends the 3 notifications, the 30-second repeats and the in-app alert to
//    that one device until OK is pressed. If the app is open, the app takes the job itself at 20s.
// 2. Real nuclear alert: repeats the push every 30 seconds to every subscribed device until someone
//    presses OK in the app (alerts/latest.ackId === id).
// With no alert and no test running it still polls for jobs/sim (one small read every few seconds).
import { db } from './lib';
import { getPushKeys, getPushSub, getPushSubs, sendPush, sleep, type PushKeys, type PushSub } from './notify';
import type { PushPayload } from '../src/lib/notify';

const MAX_SECONDS = Math.max(30, Number(process.env.ALERT_REPEAT_SECONDS ?? 240));
const MAX_AGE_MS = 6 * 36e5;
const STEP_MS = 30000;
const TICK_MS = 5000;
const STALE_JOB_MS = 10 * 60000;
const SIM_TITLE = 'Russia launched a nuclear strike on New York City';
const SIM_SUMMARY = 'Example alert for testing. This is not a real report.';
const SIM_PLACE = 'New York City, United States';

type Active = { id: string; title?: string; ts: number; lat?: number; lon?: number };
type SimJob = { id: string; dueAt: number; uid: string; pushDocId: string };
type SimRun = { id: string; ts: number; uid: string; pushDocId: string; next: number; keys: PushKeys | null; sub: PushSub | null };

async function activeReal(): Promise<Active | null> {
  const d = (await db.doc('alerts/latest').get()).data();
  if (!d?.id || d.ackId === d.id) return null;
  if (Date.now() - Number(d.ts ?? 0) > MAX_AGE_MS) return null;
  const lat = Number(d.lat), lon = Number(d.lon);
  return { id: String(d.id), title: d.title ? String(d.title) : undefined, ts: Number(d.ts) || 0, lat: Number.isFinite(lat) ? lat : undefined, lon: Number.isFinite(lon) ? lon : undefined };
}

/** Take a due test job out of jobs/sim. A transaction makes sure the app and the server never both run it. */
async function claimDueSim(now: number): Promise<SimJob | null> {
  const ref = db.doc('jobs/sim');
  try {
    return await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const d = snap.data();
      if (!d?.id || !d.pushDocId || Number(d.dueAt) > now) return null;
      tx.delete(ref);
      // A job left behind for a long time must not fire hours later.
      if (now - Number(d.dueAt) > STALE_JOB_MS) return null;
      return { id: String(d.id), dueAt: Number(d.dueAt), uid: String(d.uid ?? ''), pushDocId: String(d.pushDocId) };
    });
  } catch (e) {
    console.warn('alerts: sim job read failed:', (e as Error).message);
    return null;
  }
}

async function startSim(job: SimJob, now: number, keys: PushKeys | null): Promise<SimRun> {
  // The alert document is per device, so no other phone shows the test alert or the cloud.
  await db.doc(`simAlerts/${job.pushDocId}`).set({
    id: job.id, uid: job.uid, kind: 'nuclear', sim: true, ts: now, title: SIM_TITLE, summary: SIM_SUMMARY,
    place: SIM_PLACE, country: 'United States', lat: 40.7128, lon: -74.006, source: 'Frontline test', url: '', ackId: '', ackTs: 0,
  });
  let sub = keys ? await getPushSub(job.pushDocId) : null;
  // Keep the test on the one device that asked for it, and only for the same signed-in user.
  if (sub && job.uid && sub.uid !== job.uid) sub = null;
  if (keys && sub) {
    const payload: PushPayload = {
      title: '☢ NUCLEAR ALERT — SIMULATION',
      body: `${SIM_TITLE}. Open Frontline and press OK. Example only, not a real report.`,
      tag: `nuclear-${job.id}`, kind: 'nuclear', alertId: job.id, url: '/',
    };
    for (let i = 1; i <= 3; i++) {
      await sendPush(keys, [sub], { ...payload, tag: `nuclear-${job.id}-${i}` });
      if (i < 3) await sleep(1500);
    }
    console.log(`alerts: simulation ${job.id} sent 3x to 1 device`);
  } else {
    console.log(`alerts: simulation ${job.id} started without push (no keys or subscription for this device)`);
  }
  return { id: job.id, ts: now, uid: job.uid, pushDocId: job.pushDocId, next: now + STEP_MS, keys, sub };
}

/** The test keeps repeating until the device presses OK (doc ackId matches), deletes the doc, or 6 hours pass. */
async function simStillActive(s: SimRun): Promise<boolean> {
  const d = (await db.doc(`simAlerts/${s.pushDocId}`).get()).data();
  if (!d?.id || d.id !== s.id || d.ackId === s.id) return false;
  return Date.now() - s.ts <= MAX_AGE_MS;
}

let keys: PushKeys | null | undefined;
const keysOf = async () => {
  if (keys === undefined) keys = await getPushKeys();
  return keys;
};

let activeSim: SimRun | null = null;
const started = Date.now();
const deadline = started + MAX_SECONDS * 1000;
let real: Active | null = await activeReal();
let nextReal = started + STEP_MS;
console.log(real ? `alerts: real alert ${real.id} active` : 'alerts: watching for alerts and admin simulations');

for (;;) {
  const now = Date.now();

  // Admin test job, checked every few seconds so it fires on time while the app is closed.
  const job = await claimDueSim(now);
  if (job) activeSim = await startSim(job, now, await keysOf());

  if (activeSim && now >= activeSim.next - 500) {
    if (!(await simStillActive(activeSim))) {
      console.log(`alerts: simulation ${activeSim.id} OK'd or expired; stopped`);
      activeSim = null;
    } else {
      if (!activeSim.sub && activeSim.keys) {
        activeSim.sub = await getPushSub(activeSim.pushDocId);
        if (activeSim.sub && activeSim.uid && activeSim.sub.uid !== activeSim.uid) activeSim.sub = null;
      }
      if (activeSim.keys && activeSim.sub) {
        const sent = await sendPush(activeSim.keys, [activeSim.sub], {
          title: '☢ NUCLEAR ALERT — press OK',
          body: `${SIM_TITLE}. Open Frontline and press OK. Simulation only.`,
          tag: `nuclear-${activeSim.id}-rem`, kind: 'nuclear', alertId: activeSim.id, url: '/',
        });
        console.log(`alerts: simulation reminder ${activeSim.id} sent to ${sent} device(s)`);
      } else {
        console.log(`alerts: simulation reminder ${activeSim.id} (no subscription to push to)`);
      }
      activeSim.next = now + STEP_MS;
    }
  }

  // Real nuclear alert: repeat every 30 seconds until someone presses OK in the app.
  if (now >= nextReal - 500) {
    real = await activeReal();
    if (real) {
      const k = await keysOf();
      if (!k) {
        console.log('alerts: push keys not set up');
      } else {
        const subs = await getPushSubs();
        const link = real.lat !== undefined && real.lon !== undefined ? `/?ev=${encodeURIComponent(real.id)}&lat=${real.lat.toFixed(4)}&lon=${real.lon.toFixed(4)}` : '/';
        const sent = await sendPush(k, subs, {
          title: '☢ NUCLEAR ALERT — press OK',
          body: `${String(real.title ?? 'Nuclear strike reported').slice(0, 130)}. Open Frontline and press OK.`,
          tag: `nuclear-${real.id}-rem`, kind: 'nuclear', alertId: real.id, url: link,
        });
        console.log(`alerts: reminder for ${real.id} sent to ${sent} devices`);
      }
    }
    nextReal = now + STEP_MS;
  }

  if (Date.now() + TICK_MS > deadline) break;
  await sleep(TICK_MS);
}
console.log('alerts: watch window finished');
