// Writes one summary doc per day for the 5 PM Eastern slot; the app reads that slot.
// The Cloudflare Worker starts this at 5 PM Eastern. ONLY_IF_MISSING makes backup and manual runs cheap.
import { Transient, db, gemini } from './lib';
import { hourId, recent5pms } from '../src/lib/time';
import { keywords } from './util';

const now = Date.now();
const slot = db.doc(`summaries/${hourId(recent5pms(1, new Date(now))[0])}`);
if (process.env.ONLY_IF_MISSING && (await slot.get()).exists) {
  console.log('the summary for this 5 PM Eastern slot already exists');
  process.exit(0);
}
// 250 events is enough to pick the top 120 by severity and saves Firestore reads (free tier: 50k/day).
const snap = await db.collection('events').where('ts', '>', now - 864e5).orderBy('ts', 'desc').limit(250).get();
const events = snap.docs.map((d) => d.data());

await db.doc('markets/keywords').set({ ts: now, items: keywords(events.map((e) => e.title)) });

try {
  if (events.length) {
    const top = [...events].sort((a, b) => b.severity - a.severity).slice(0, 120);
    const out = await gemini(`You write a neutral end-of-day briefing on global armed conflicts from the events below (last 24 hours).
Return JSON: {"overall": string, "conflicts": [{"name": string, "text": string}]}.
"overall": a short narrative of 2-3 paragraphs separated by \\n\\n covering the most significant developments.
"conflicts": up to 8 of the most active conflicts, each "text" 2-4 sentences.
State only what the events support. No speculation, no opinions.
Events:
${top.map((e) => `- [${e.conflict} | ${e.country} | ${new Date(e.ts).toISOString().slice(0, 16)}] ${e.title}${e.summary ? ': ' + e.summary : ''}`).join('\n')}`);
    if (typeof out?.overall !== 'string' || !Array.isArray(out.conflicts)) throw new Error('Unexpected Gemini summary shape');
    const payload = { ts: now, overall: out.overall, conflicts: out.conflicts };
    await slot.set(payload);
    console.log(`summary written from ${events.length} events`);
  }
} catch (e) {
  if (!(e instanceof Transient)) throw e;
  console.warn(`summary skipped: ${e.message}`);
}

// Retention: keep 14 days of events so the free Firestore quota is never a problem.
const old = await db.collection('events').where('ts', '<', now - 14 * 864e5).limit(400).get();
if (!old.empty) {
  const b = db.batch();
  old.docs.forEach((d) => b.delete(d.ref));
  await b.commit();
}
