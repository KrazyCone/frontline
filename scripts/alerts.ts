// Repeats the active nuclear alert every 30 seconds until someone presses OK in the app.
// Started by .github/workflows/ingest.yml right after each news run. It keeps reminding for
// ALERT_REPEAT_SECONDS (about 4 minutes), and the next run continues where this one stopped.
// With no active alert it exits after one Firestore read.
import { db } from './lib';
import { getPushKeys, getPushSubs, sendPush, sleep } from './notify';

const MAX_SECONDS = Math.max(30, Number(process.env.ALERT_REPEAT_SECONDS ?? 240));
const MAX_AGE_HOURS = 6;
const STEP_MS = 30000;

type Active = { id: string; title?: string; ts: number };

async function active(): Promise<Active | null> {
  const d = (await db.doc('alerts/latest').get()).data();
  if (!d?.id || d.ackId === d.id) return null;
  if (Date.now() - Number(d.ts ?? 0) > MAX_AGE_HOURS * 36e5) return null;
  return { id: String(d.id), title: d.title ? String(d.title) : undefined, ts: Number(d.ts) || 0 };
}

let cur = await active();
if (!cur) {
  console.log('alerts: none active');
} else {
  const keys = await getPushKeys();
  if (!keys) {
    console.log('alerts: push keys not set up');
  } else {
    const deadline = Date.now() + MAX_SECONDS * 1000;
    while (cur && Date.now() + STEP_MS <= deadline) {
      await sleep(STEP_MS);
      cur = await active(); // stops when OK was pressed, or switches to the newer alert
      if (!cur) break;
      const subs = await getPushSubs();
      const sent = await sendPush(keys, subs, {
        title: '☢ NUCLEAR ALERT — press OK',
        body: `${String(cur.title ?? 'Nuclear strike reported').slice(0, 130)}. Open Frontline and press OK.`,
        tag: `nuclear-${cur.id}-rem`, kind: 'nuclear', alertId: cur.id, url: '/',
      });
      console.log(`alerts: reminder for ${cur.id} sent to ${sent} devices`);
    }
  }
}
