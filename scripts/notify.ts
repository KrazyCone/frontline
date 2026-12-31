// Sends phone notifications (Web Push) for new strikes, ground invasions and nuclear alerts.
// Uses the browser-standard push service, so no paid notification service is needed.
// The admin makes the VAPID key pair once in Settings → Admin; it is saved in config/push.
// Each phone's subscription and alert switches are saved in pushSubs/.
import { sendNotification, setVapidDetails } from 'web-push';
import { normalizeExpiryHours } from '../src/lib/cuba';
import { aiConfirmsNuclear, aiConfirmsStrike, classifyEvent, clip, mapLink, pushRepeats, sameStory, storySignature, wantsNotice, type EventNotice, type NotifyPrefs, type NotifyKind, type PushPayload } from '../src/lib/notify';
import type { Ev } from '../src/types';
import { db, geminiQuick } from './lib';

export type PushKeys = { publicKey: string; privateKey: string; subject: string };
export type PushSub = { id: string; uid?: string; endpoint: string; keys: { p256dh: string; auth: string }; prefs?: Partial<NotifyPrefs> };

export const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

export async function getPushKeys(): Promise<PushKeys | null> {
  const d = (await db.doc('config/push').get()).data();
  if (!d?.publicKey || !d?.privateKey || !d?.subject) return null;
  return { publicKey: String(d.publicKey), privateKey: String(d.privateKey), subject: String(d.subject) };
}

export async function getPushSubs(): Promise<PushSub[]> {
  const snap = await db.collection('pushSubs').get();
  return snap.docs.flatMap((doc) => {
    const d = doc.data();
    if (!d?.endpoint || !d?.keys?.p256dh || !d?.keys?.auth) return [];
    return [{
      id: doc.id, uid: String(d.uid ?? ''), endpoint: String(d.endpoint), keys: { p256dh: String(d.keys.p256dh), auth: String(d.keys.auth) },
      prefs: (d.prefs ?? {}) as Partial<NotifyPrefs>,
    }];
  });
}

/** One phone's subscription, used to keep the admin's test alert on that device only. */
export async function getPushSub(docId: string): Promise<PushSub | null> {
  const snap = await db.doc(`pushSubs/${docId}`).get();
  const d = snap.data();
  if (!d?.endpoint || !d?.keys?.p256dh || !d?.keys?.auth) return null;
  return {
    id: snap.id, uid: String(d.uid ?? ''), endpoint: String(d.endpoint), keys: { p256dh: String(d.keys.p256dh), auth: String(d.keys.auth) },
    prefs: (d.prefs ?? {}) as Partial<NotifyPrefs>,
  };
}

/** Send one push message to a list of devices. Dead subscriptions (404/410) are deleted. */
export async function sendPush(keys: PushKeys, subs: PushSub[], payload: PushPayload): Promise<number> {
  if (!subs.length) return 0;
  setVapidDetails(keys.subject, keys.publicKey, keys.privateKey);
  const results = await Promise.allSettled(subs.map(async (s) => {
    try {
      await sendNotification({ endpoint: s.endpoint, keys: s.keys }, JSON.stringify(payload), { TTL: 3600, urgency: 'high' });
      return true;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) { await db.doc(`pushSubs/${s.id}`).delete().catch(() => {}); return false; }
      console.warn(`push failed (${code ?? 'error'}): ${String((e as Error).message).slice(0, 120)}`);
      return false;
    }
  }));
  return results.filter((r) => r.status === 'fulfilled' && r.value).length;
}

const MAX_PER_RUN: Record<string, number> = { cuba: 3, world: 5, invasion: 2 };
const KEEP_HOURS = 24;
const MAX_AGE_MS = 20 * 60e3; // a late-found old report must not ring the phone
const NUCLEAR_MAX_AGE_MS = 60 * 60e3;
type Story = { w: string[]; ts: number };

// ---- AI check for nuclear alarms -----------------------------------------------------------------
const NUCLEAR_CHECK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    real: { type: 'BOOLEAN', description: 'True only if the report says a nuclear weapon was actually launched, used, detonated or hit somewhere' },
    why: { type: 'STRING', description: 'Short reason, 12 words or less' },
  },
  required: ['real', 'why'],
};
const NUCLEAR_CHECK_PROMPT = `Phones will ring with a nuclear strike alarm only if the report below is real. Decide whether it reports that a nuclear weapon was actually launched, fired, detonated, used or hit somewhere.
Answer real=true only for a reported nuclear attack.
Answer real=false for anything else: a leader or official speaking, condemning, defending or threatening; nuclear weapons policy, expansion, programs or arsenals; diplomacy, opinion, analysis, warnings, plans, tests, drills or hypotheticals. If unsure, answer false.
Report: `;

/**
 * One quick AI check before a nuclear alarm. No web search, no retries, 6-second cap.
 * Any error or timeout counts as "not real", so a false alarm cannot ring the phone.
 */
export async function aiNuclearCheck(e: Ev): Promise<boolean> {
  const report = { headline: e.title ?? '', summary: e.summary ?? '', source: e.source ?? '', country: e.country ?? '', type: e.type ?? '' };
  try {
    const out = await geminiQuick(NUCLEAR_CHECK_PROMPT + JSON.stringify(report), NUCLEAR_CHECK_SCHEMA);
    const real = aiConfirmsNuclear(out);
    const why = typeof (out as { why?: unknown })?.why === 'string' ? ` (${String((out as { why: string }).why).slice(0, 80)})` : '';
    console.log(`notify: AI nuclear check ${real ? 'confirmed' : 'rejected'}: ${clip(report.headline, 80)}${why}`);
    return real;
  } catch (err) {
    console.warn(`notify: AI nuclear check failed, alarm not sent: ${String((err as Error).message).slice(0, 140)}`);
    return false;
  }
}

// ---- AI check for strike alerts ------------------------------------------------------------------
const STRIKE_CHECK_SCHEMA = {
  type: 'OBJECT',
  properties: {
    real: { type: 'BOOLEAN', description: 'True only if the report says a military strike or attack actually happened' },
    why: { type: 'STRING', description: 'Short reason, 12 words or less' },
  },
  required: ['real', 'why'],
};
const STRIKE_CHECK_PROMPT = `Phones will ring with a strike alert only if the report below is real. Decide whether it reports an actual military strike or attack that has happened: an airstrike, missile or drone strike, bombing, shelling, raid or explosion that hit a place.
Answer real=true only when the report says a strike or attack happened, for example warplanes, drones or missiles hit a place, a city or base was bombed or shelled, or people were killed or hurt in an attack.
Answer real=false for anything else: leaders or officials talking, condemning, defending, warning, threatening or promising; diplomacy, meetings, sanctions, protests, rallies or statements; plans, orders, threats, possibilities or words like could, would or might; questions, analysis, opinion, explainers, live-update roundups, videos or maps about strikes; aid, evacuations, flights, tourists, families or reactions after a strike; general stories that only mention strikes in the background. If unsure, answer false.
Report: `;

/**
 * One quick AI check before a strike alert. Same 6-second, no-retry rule as the nuclear check.
 * Any error or timeout counts as "not real", so a false alarm cannot ring the phone.
 */
export async function aiStrikeCheck(e: Ev): Promise<boolean> {
  const report = { headline: e.title ?? '', summary: e.summary ?? '', source: e.source ?? '', country: e.country ?? '', type: e.type ?? '' };
  try {
    const out = await geminiQuick(STRIKE_CHECK_PROMPT + JSON.stringify(report), STRIKE_CHECK_SCHEMA);
    const real = aiConfirmsStrike(out);
    const why = typeof (out as { why?: unknown })?.why === 'string' ? ` (${String((out as { why: string }).why).slice(0, 80)})` : '';
    console.log(`notify: AI strike check ${real ? 'confirmed' : 'rejected'}: ${clip(report.headline, 80)}${why}`);
    return real;
  } catch (err) {
    console.warn(`notify: AI strike check failed, alert not sent: ${String((err as Error).message).slice(0, 140)}`);
    return false;
  }
}

/**
 * Called after a news ingest with the events saved in that run. Sends at most a few notifications:
 * one per new strike story even when several outlets report it, and never the same place again
 * within 24 hours. Only reports from the last 20 minutes alert (60 for nuclear). Every nuclear
 * report and every strike report must first pass a quick AI check. A confirmed nuclear report saves
 * the active alert in alerts/latest and sends 3 pushes in a row; every other alert sends 1.
 */
export async function notifyEvents(events: Ev[]): Promise<void> {
  if (!events.length) return;
  const now = Date.now();
  const hours = normalizeExpiryHours((await db.doc('config/app').get()).data()?.hours);
  const metaRef = db.doc('meta/notify');
  const metaSnap = await metaRef.get();
  const meta = metaSnap.data();
  const notified: Record<string, number> = {};
  if (!metaSnap.exists) {
    // First run after this feature shipped: mark everything already stored as seen and send nothing yet.
    // A fresh deploy or prompt upgrade then cannot send a burst of old headlines. New reports alert from the next run.
    const snap = await db.collection('events').where('ts', '>', now - KEEP_HOURS * 36e5).orderBy('ts', 'desc').limit(400).get();
    for (const doc of snap.docs) {
      const n = classifyEvent({ id: doc.id, ...doc.data() } as Ev, now, hours);
      if (n) notified[n.key] = now;
    }
    await metaRef.set({ notified, stories: [], ts: now });
    console.log('notify: first run, existing events marked as seen (no alerts sent yet)');
    return;
  }
  for (const [k, ts] of Object.entries((meta?.notified ?? {}) as Record<string, number>)) {
    if (now - Number(ts) < KEEP_HOURS * 36e5) notified[k] = Number(ts);
  }
  const stories: Story[] = (Array.isArray(meta?.stories) ? (meta!.stories as Story[]) : [])
    .filter((s) => Array.isArray(s?.w) && now - Number(s?.ts ?? 0) < KEEP_HOURS * 36e5)
    .map((s) => ({ w: s.w.map(String), ts: Number(s.ts) || now }));

  const seen = new Set<string>();
  let list: { n: EventNotice; e: Ev; sig: string[] }[] = [];
  for (const e of [...events].sort((a, b) => b.ts - a.ts)) {
    if (now - e.ts > KEEP_HOURS * 36e5) continue;
    const n = classifyEvent(e, now, hours);
    if (!n || notified[n.key] || seen.has(n.key)) continue;
    if (now - e.ts > (n.kind === 'nuclear' ? NUCLEAR_MAX_AGE_MS : MAX_AGE_MS)) continue;
    // A nuclear alert always goes out. Other kinds skip a story another outlet already rang about.
    const sig = n.kind === 'nuclear' ? [] : storySignature(e.title);
    if (sig.length && (stories.some((s) => sameStory(s.w, sig)) || list.some((x) => x.sig.length && sameStory(x.sig, sig)))) continue;
    seen.add(n.key);
    list.push({ n, e, sig });
  }
  // A nuclear alarm and a strike alert each need a quick AI confirmation first. The checks run
  // together, so one slow check does not hold back another. Rejected reports do not ring.
  const needsCheck = (k: NotifyKind) => k === 'nuclear' || k === 'cuba' || k === 'world';
  let rejectedStrike = false;
  if (list.some((x) => needsCheck(x.n.kind))) {
    const results = await Promise.all(
      list.map(async (item) => {
        const k = item.n.kind;
        if (k === 'nuclear') return { item, ok: await aiNuclearCheck(item.e) };
        if (k === 'cuba' || k === 'world') return { item, ok: await aiStrikeCheck(item.e) };
        return { item, ok: true };
      }),
    );
    const checked: typeof list = [];
    for (const { item, ok } of results) {
      if (ok) checked.push(item);
      // Remember a rejected strike story so another outlet's copy is not checked and rung again.
      else if (item.sig.length) { stories.push({ w: item.sig, ts: now }); rejectedStrike = true; }
    }
    list = checked;
  }
  for (const { n, sig } of list) {
    notified[n.key] = now;
    if (sig.length) stories.push({ w: sig, ts: now });
  }
  const keepStories = stories.filter((s) => now - s.ts < KEEP_HOURS * 36e5).slice(-80);
  if (!list.length) {
    // Save rejected stories so copies from other outlets are skipped on the next runs.
    if (rejectedStrike) await metaRef.set({ notified, stories: keepStories, ts: now });
    return;
  }

  // A nuclear report always leaves an alert for the app, even before any phone is subscribed.
  const nuclear = list.find((x) => x.n.kind === 'nuclear');
  if (nuclear) {
    await db.doc('alerts/latest').set({
      id: nuclear.e.id, kind: 'nuclear', ts: now, title: nuclear.e.title, summary: nuclear.e.summary ?? '',
      place: nuclear.e.country ?? '', country: nuclear.e.country ?? '', lat: nuclear.e.lat, lon: nuclear.e.lon,
      source: nuclear.e.source ?? '', url: nuclear.e.url ?? '', ackId: '', ackTs: 0,
    });
  }

  const keys = await getPushKeys();
  if (!keys) {
    console.log(`notify: ${list.length} notices not sent (push keys are not set up in Settings → Admin)`);
    await metaRef.set({ notified, stories: keepStories, ts: now });
    return;
  }
  const subs = await getPushSubs();
  if (nuclear) {
    const payload: PushPayload = {
      title: '☢ NUCLEAR ALERT',
      body: `${String(nuclear.e.title).replace(/\s+/g, ' ').trim().slice(0, 130)}. Open Frontline and press OK.`,
      tag: `nuclear-${nuclear.e.id}`, kind: 'nuclear', alertId: nuclear.e.id, url: mapLink(nuclear.e),
    };
    const repeats = pushRepeats('nuclear');
    for (let i = 1; i <= repeats; i++) {
      await sendPush(keys, subs, { ...payload, tag: `nuclear-${nuclear.e.id}-${i}` });
      if (i < repeats) await sleep(1500);
    }
    console.log(`notify: nuclear alert sent ${repeats}x in a row to ${subs.length} devices: ${payload.body.slice(0, 90)}`);
  }
  const counts: Record<string, number> = {};
  for (const { n } of list) {
    if (n.kind === 'nuclear') continue;
    counts[n.kind] = (counts[n.kind] ?? 0) + 1;
    if (counts[n.kind] > (MAX_PER_RUN[n.kind] ?? 3)) continue;
    const targets = subs.filter((s) => wantsNotice(n.kind, s.prefs));
    if (!targets.length) continue;
    // One push per notice: only the nuclear alert above sends 3 in a row.
    const sent = await sendPush(keys, targets, { title: n.title, body: n.body, tag: n.tag, kind: n.kind, url: n.url });
    console.log(`notify: ${n.kind} sent to ${sent} devices: ${n.body.slice(0, 90)}`);
  }
  await metaRef.set({ notified, stories: keepStories, ts: now });
  console.log(`notify: ${list.length} new notices checked, ${subs.length} devices subscribed`);
}
