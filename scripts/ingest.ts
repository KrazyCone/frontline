// Runs from GitHub Actions, started on time by the Cloudflare Worker in scheduler/.
// `news` = RSS/GDELT/Bluesky + ACLED; `tracking` = ships/planes/markets; no argument = all.
// Each source is independent: one failing doesn't stop the others.
import { createHash } from 'node:crypto';
import { fetchAirspaceFeatures } from './airspace';
import { runInvasionRisk } from './invasion';
import type { Ev, Strike } from '../src/types';
import { cubaLanding, cubaStrikes, inCuba, isCubaEvent, mergeStrikes, normalizeExpiryHours } from '../src/lib/cuba';
import { placementFix, refineEventPlacement, refineStrikePlacement } from '../src/lib/place';
import { Transient, db, gemini } from './lib';
import { isStrikeReport } from '../src/lib/notify';
import { notifyEvents } from './notify';
import { CONFLICT_RE, NUCLEAR_NEWS_RE, POWER_RE, gdeltTs, headlineKey, isEnglish, parseBsky, parseGoogleNews, parseRss, vesselKind } from './util';

type Item = { title: string; url: string; summary?: string; ts: number; source?: string };

const FEEDS = [
  'https://feeds.bbci.co.uk/news/world/rss.xml',
  'https://www.aljazeera.com/xml/rss/all.xml',
  'https://rss.nytimes.com/services/xml/rss/nyt/World.xml',
  'https://www.theguardian.com/world/rss',
  'https://rss.dw.com/rdf/rss-en-world',
  'https://www.france24.com/en/rss',
  'https://feeds.npr.org/1004/rss.xml',
  'https://news.un.org/feed/subscribe/en/news/all/rss.xml',
  'https://feeds.skynews.com/feeds/rss/world.xml',
  'https://www.cbsnews.com/latest/rss/world',
  'https://feeds.nbcnews.com/nbcnews/public/world',
  'https://abcnews.go.com/abcnews/internationalheadlines',
];
// Google News search feeds: these carry AP, Reuters and hundreds of other outlets and refresh in
// minutes, so breaking strikes reach the map and the phone much faster than GDELT's 15+ minute index.
const GOOGLE_NEWS = [
  'https://news.google.com/rss/search?q=' +
    encodeURIComponent('(Cuba OR Havana OR Guantanamo) (strike OR strikes OR airstrike OR airstrikes OR attack OR attacks OR invasion OR war) when:2h') +
    '&hl=en-US&gl=US&ceid=US:en',
  'https://news.google.com/rss/search?q=' +
    encodeURIComponent('(war OR airstrike OR airstrikes OR strike OR strikes OR attack OR missile OR ceasefire OR shelling OR invasion) when:2h') +
    '&hl=en-US&gl=US&ceid=US:en',
  'https://news.google.com/rss/search?q=' +
    encodeURIComponent('(nuclear strike OR nuclear missile OR nuclear attack OR nuclear bomb OR nuke OR nukes) when:2h') +
    '&hl=en-US&gl=US&ceid=US:en',
];
// Trusted news accounts, read from Bluesky because reading X (Twitter) now costs money per post.
// A wrong or renamed handle just logs a warning; add or remove handles here.
const BSKY = ['apnews.com', 'reuters.com', 'aljazeera.com', 'nytimes.com', 'theguardian.com', 'washingtonpost.com', 'bellingcat.com', 'npr.org', 'france24.com', 'cbsnews.com', 'nbcnews.com', 'cnn.com', 'usatoday.com'];
const GDELT =
  'https://api.gdeltproject.org/api/v2/doc/doc?query=' +
  encodeURIComponent('(war OR airstrike OR airstrikes OR strike OR strikes OR attack OR missile OR ceasefire OR shelling OR invasion) sourcelang:english') +
  '&mode=artlist&maxrecords=60&format=json&timespan=2h';
// Headlines with these words go through Gemini first, so a breaking major strike is not stuck behind feature stories.
const MAJOR_STORY_RE = /\b(strikes?|airstrikes?|invasion|invades?|declares? war|major (?:attack|strike|escalation|offensive)|military (?:strike|attack|operation)|explosions?|killed|mass casualties|ceasefire|nuclear|nukes?|atomic)\b/i;
// Bump when the triage prompt changes. The next run then re-checks current feed items once,
// so a major story missed by an older prompt still reaches the map.
const PROMPT_VERSION = 4;

const get = async (u: string) => {
  // A slow or stuck feed must not hold back the news run and its alerts.
  const r = await fetch(u, { headers: { 'user-agent': 'Frontline/1.0 (news aggregator)' }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`${u} -> ${r.status}`);
  return r;
};

const PROMPT = `You triage news headlines for a global conflict and energy tracker. For each numbered headline decide whether it reports (a) a specific armed-conflict event (attack, strike, clash, shelling, military movement, invasion, explosions, casualties, ceasefire news) or (b) a blackout, major power outage, or damage to power plants, substations or the electricity grid anywhere in the world (war, storm, sabotage or technical failure).
Return a JSON array with one object per headline: {"i":number,"relevant":boolean,"lat":number,"lon":number,"country":string,"conflict":string,"type":"airstrike"|"battle"|"explosion"|"shelling"|"naval"|"ceasefire"|"civilians"|"protest"|"other","severity":1|2|3,"power":boolean,"summary":string}.
lat/lon = the exact place where the reported event happened, NOT where the article was written and NOT the attacker's capital. Rules: (1) For a strike, attack, bombing or explosion on Cuba, use the specific target named in the headline or summary (a port, harbor, shipyard, base, airport, refinery or city in Cuba). A strike on a Cuban port goes on that port. If the text only says "US strikes Cuba" and names no place, use Havana port (23.1383, -82.3556); never use Washington. (2) For a reaction, celebration, protest, vigil, statement, flight disruption or any event by American Cubans or Cuban Americans in the United States, use the US city where it happened and set country to "United States" (for example Miami or Hialeah, Florida = 25.76, -80.19); never place a US celebration or protest inside Cuba. US officials and politicians reacting or speaking about Cuba (Congress, Senate, House, White House, Pentagon) belong in Washington, D.C. (38.91, -77.04). A reaction or statement by another country's leader belongs in that leader's country, not in Cuba: for example "Trinidad and Tobago prime minister praises Trump for military strikes on Cuba" happened in Trinidad and Tobago (Port of Spain = 10.67, -61.52), country "Trinidad and Tobago", type "other". Never match a place name inside a different country's name (Trinidad and Tobago is not Trinidad, Cuba). (3) For all other events use the named city, else the capital of the country where it happened. country = the country where it happened (common English name). conflict = short stable name such as "Russia-Ukraine war", "Gaza war", "Sudan civil war", "US-Cuba conflict"; keep the same name for the same conflict across headlines; use "" for a power outage that has nothing to do with an armed conflict. power = true when the report is about electricity supply or infrastructure. summary = neutral, max 25 words. severity: 3 mass casualties, nationwide blackout or major escalation such as one country launching military strikes on another; 2 notable; 1 minor. Mark a major military strike, invasion, or attack relevant even if the headline says details are still emerging or it is a live update. (4) If a report says a nuclear weapon was launched, used, detonated or hit somewhere, set relevant true, severity 3 and type "explosion", and put lat/lon on the target or hit place (for example New York City = 40.71, -74.01). Nuclear threats, tests, power plants and policy talks are not a nuclear strike. If not relevant, set relevant false and use 0 / "" for the rest. (5) A story that is only ABOUT a strike is not a strike event: praise, thanks, condemnation, criticism, statements, warnings, threats, plans, questions, analysis, opinion, protests, aid, flights, prices and reactions after a strike must never get type "airstrike", "explosion", "shelling" or "naval". If such a story is saved at all, use type "other" and put lat/lon where the statement or reaction happened. Reserve airstrike/explosion/shelling/naval for reports that a strike, bombing, shelling or explosion actually happened and hit a place or people.
Headlines in any language other than English are never relevant: set relevant false for them.
Headlines:
`;

// Triage types that claim a strike happened. Reactions saved with one of these become "other".
const STRIKE_LIKE_TYPE = /^(?:air\s*\/?\s*drone\s*strike|air\s*strike|airstrike|drone\s*strike|missile\s*strike|missile|strike|strikes|explosion|shelling|naval|bombing|artillery)$/i;
// Clear reaction or opinion wording. A backup in case the shared strike check ever lets one through.
const STRIKE_REACTION_TITLE = /\b(?:prais(?:e|es|ed|ing)|hail(?:s|ed|ing)?|laud(?:s|ed|ing)?|applaud\w*|congratulat\w*|commend\w*|denounc\w*|condemn\w*|criticis\w*|criticiz\w*|endors\w*|welcom\w*|reacts?|reaction\w*|responds?|response)\b/i;

// A report needs a place and a country. A missing conflict name is filled in from the country below.
const valid = (o: any) =>
  Number.isFinite(o.lat) && Number.isFinite(o.lon) && Math.abs(o.lat) <= 90 && Math.abs(o.lon) <= 180 &&
  !(o.lat === 0 && o.lon === 0) && !!String(o.country ?? '').trim();

async function news() {
  const results = await Promise.allSettled([
    ...FEEDS.map(async (u) => parseRss(await (await get(u)).text())),
    ...GOOGLE_NEWS.map(async (u): Promise<Item[]> => parseGoogleNews(await (await get(u)).text())),
    (async (): Promise<Item[]> => {
      const j: any = await (await get(GDELT)).json();
      return (j.articles ?? []).filter((a: any) => !a.language || /english/i.test(a.language)).map((a: any) => ({ title: a.title, url: a.url, ts: gdeltTs(a.seendate) }));
    })(),
    ...BSKY.map(async (h): Promise<Item[]> =>
      parseBsky(await (await get(`https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${h}&limit=20&filter=posts_no_replies`)).json()),
    ),
  ]);
  const items = results.flatMap((r) => {
    if (r.status === 'fulfilled') return r.value;
    console.warn('source failed:', r.reason?.message);
    return [];
  });

  // One small doc remembers recent ids so we don't re-bill Gemini or re-read Firestore for old headlines.
  // A new PROMPT_VERSION ignores the old list once, so missed headlines get a second look.
  const seenRef = db.doc('meta/seen');
  const seenDoc = (await seenRef.get()).data();
  const upgraded = Number(seenDoc?.v ?? 0) !== PROMPT_VERSION;
  if (upgraded) console.log(`seen list: re-checking current headlines (prompt v${PROMPT_VERSION})`);
  const seen = new Set<string>(upgraded ? [] : ((seenDoc?.ids ?? []) as string[]));
  const tries: Record<string, number> = upgraded ? {} : { ...(seenDoc?.tries ?? {}) };
  const fresh = new Map<string, Item>();
  const freshKeys = new Set<string>();
  for (const it of items) {
    if (!isEnglish(it.title) || (!CONFLICT_RE.test(it.title) && !POWER_RE.test(it.title) && !NUCLEAR_NEWS_RE.test(it.title))) continue;
    const id = createHash('sha1').update(it.url).digest('hex').slice(0, 20);
    if (seen.has(id)) continue;
    // The same headline from two outlets goes to the AI once; fewer copies leave more room for fresh stories.
    const key = headlineKey(it.title);
    if (key) {
      if (freshKeys.has(key)) continue;
      freshKeys.add(key);
    }
    fresh.set(id, it);
  }
  // One Gemini batch per run. At one run every 5 minutes that is at most 288 calls/day, leaving room in
  // Gemini's free tier (~500 requests/day) for the daily summary and aircraft type names.
  const todo = [...fresh]
    .sort((a, b) => Number(MAJOR_STORY_RE.test(b[1].title)) - Number(MAJOR_STORY_RE.test(a[1].title)) || b[1].ts - a[1].ts)
    .slice(0, 30);
  const done: string[] = [];
  const attempted = new Set<string>();
  const savedEvents: Ev[] = [];
  let written = 0;
  try {
    for (let i = 0; i < todo.length; i += 30) {
      const batch = todo.slice(i, i + 30);
      const out = await gemini(PROMPT + batch.map(([, it], n) => `${n}. ${it.title} - ${(it.summary ?? '').slice(0, 200)}`).join('\n'));
      if (!Array.isArray(out)) throw new Error('Gemini did not return an array');
      for (const [id] of batch) attempted.add(id);
      const handled = new Set<number>();
      const w = db.batch();
      for (const o of out) {
        if (!o || !Number.isInteger(o.i) || !batch[o.i] || handled.has(o.i)) continue;
        handled.add(o.i);
        const [id, it] = batch[o.i];
        if (!o.relevant || !valid(o)) continue;
        let country = String(o.country).trim();
        const power = o.power === true;
        const conflict = String(o.conflict ?? '').trim() || (power ? '' : `${country} conflict`);
        const severity = [1, 2, 3].includes(o.severity) ? o.severity : 1;
        let type = String(o.type ?? 'other');
        const summary = String(o.summary ?? '');
        // Pin clear cases: US reactions in Florida/US cities and strikes on named Cuban ports.
        const fix = placementFix({ title: it.title, summary: `${it.summary ?? ''} ${summary}`.trim(), lat: o.lat, lon: o.lon, country, conflict, type });
        const lat = fix ? fix.lat : o.lat;
        const lon = fix ? fix.lon : o.lon;
        if (fix) country = fix.country;
        // A reaction, statement or opinion about a strike is not a strike event. Keep it on the map
        // as type "other" (the missile/"Strike news" symbol), so it never freezes a strike or alerts.
        if (STRIKE_LIKE_TYPE.test(type) && (STRIKE_REACTION_TITLE.test(it.title) || !isStrikeReport({ title: it.title, summary, type, power }))) type = 'other';
        const payload = {
          title: it.title,
          summary,
          lat,
          lon,
          country,
          conflict,
          power,
          type,
          severity: severity as 1 | 2 | 3,
          source: it.source ?? new URL(it.url).hostname.replace(/^www\./, ''),
          url: it.url,
          ts: it.ts,
        };
        w.set(db.collection('events').doc(id), payload);
        savedEvents.push({ id, ...payload });
        console.log(`saved: ${conflict || 'power'} | ${country} | sev ${severity} | ${lat},${lon} | ${it.title.slice(0, 110)}`);
        written++;
      }
      await w.commit();
      // Mark only headlines Gemini actually answered. A skipped answer is retried next run.
      done.push(...batch.filter((_, n) => handled.has(n)).map(([id]) => id));
    }
  } finally {
    const next = { ...tries };
    for (const id of attempted) {
      if (done.includes(id)) delete next[id];
      else next[id] = (next[id] ?? 0) + 1;
    }
    // After two skipped answers, mark the headline seen so one bad batch cannot block the queue.
    for (const [id, n] of Object.entries(next)) {
      if (n >= 2) {
        done.push(id);
        delete next[id];
      }
    }
    if (attempted.size || upgraded) await seenRef.set({ v: PROMPT_VERSION, ids: [...seen, ...done].slice(-2000), tries: next });
  }
  try {
    await repairRecent();
  } catch (e) {
    console.error('repair failed:', e);
  }
  try {
    await updateStrikes(savedEvents);
  } catch (e) {
    console.error('strikes failed:', e);
  }
  try {
    await notifyEvents(savedEvents);
  } catch (e) {
    console.error('notify failed:', e);
  }
  console.log(`news: ${done.length} headlines triaged, ${written} events saved`);
}

/**
 * One-time fix for recently saved events that older rules stored wrong: a reaction or opinion story
 * saved as a strike, or a place pinned to a Cuban port because a country name matched a city name.
 */
const REPAIR_VERSION = 1;
async function repairRecent() {
  const ref = db.doc('meta/repair');
  const cur = (await ref.get()).data();
  if (Number(cur?.v ?? 0) >= REPAIR_VERSION) return;
  const snap = await db.collection('events').where('ts', '>', Date.now() - 14 * 36e5).orderBy('ts', 'desc').limit(500).get();
  const w = db.batch();
  let fixed = 0;
  for (const d of snap.docs) {
    const e = { id: d.id, ...d.data() } as Ev;
    const placed = refineEventPlacement(e);
    const type = STRIKE_LIKE_TYPE.test(String(e.type ?? '')) && (STRIKE_REACTION_TITLE.test(e.title) || !isStrikeReport(placed)) ? 'other' : e.type;
    if (placed === e && type === e.type) continue;
    const { id: _id, ...data } = { ...placed, type };
    w.set(d.ref, data);
    fixed++;
    console.log(`repaired: ${type} | ${placed.country} | ${e.title.slice(0, 110)}`);
  }
  if (fixed) await w.commit();
  await ref.set({ v: REPAIR_VERSION, ts: Date.now(), fixed });
  console.log(`repair: ${fixed} recent events fixed`);
}

/**
 * Keep saved strikes frozen until the expiry setting ends them (default 3 days). On the first run this
 * seeds the list from recent events; after that, copies of an active strike are ignored and only
 * genuinely new strikes are added. Changing the expiry setting in Settings updates existing strikes too.
 */
const STRIKES_VERSION = 2;


async function updateStrikes(fresh: Ev[]) {
  const ref = db.doc('strikes/latest');
  const [snap, cfgSnap] = await Promise.all([ref.get(), db.doc('config/app').get()]);
  const now = Date.now();
  const data = snap.data();
  const hours = normalizeExpiryHours(cfgSnap.data()?.hours);
  let items: Strike[];
  let seeded = false;
  if (snap.exists && data?.v === STRIKES_VERSION) {
    items = ((data.items ?? []) as Strike[]).map(refineStrikePlacement);
  } else {
    const recent = await db.collection('events').where('ts', '>', now - hours * 36e5).orderBy('ts', 'desc').limit(600).get();
    const stored = recent.docs.map((d) => refineEventPlacement({ id: d.id, ...d.data() } as Ev));
    items = cubaStrikes(stored, now, hours);
    seeded = true;
    console.log(`strikes: seeded ${items.length} from ${stored.length} recent events (expire ${hours}h)`);
  }
  const sig = (list: Strike[]) => list.map((s) => `${s.id}:${s.reports}:${s.severity}:${s.expiresAt}:${s.best.lat.toFixed(3)},${s.best.lon.toFixed(3)}`).join('|');
  const before = sig(items);
  const next = mergeStrikes(items, fresh, now, hours);
  const after = sig(next.items);
  const hoursChanged = data?.hours !== hours;
  if (seeded || next.added > 0 || before !== after || hoursChanged) await ref.set({ v: STRIKES_VERSION, ts: now, hours, items: next.items });
  console.log(`strikes: ${next.added} new, ${next.items.length} active, expire after ${hours}h`);
}

/** Landing and strike diagnostics for the Cuba tab. */
function configDiag(rows: any[], hours = 72) {
  const now = Date.now();
  const inside = rows.filter((e) => isCubaEvent(e) && inCuba(e) && now - e.ts <= hours * 36e5);
  const land = cubaLanding(rows as any, now, hours);
  console.log(`diag: ${inside.length} Cuba events in ${hours}h; landing: ${land ? `${land.id} | sev ${land.severity} | ${land.title}` : 'none'}`);
  const strikes = cubaStrikes(rows as any, now, hours);
  console.log(`diag strikes: ${strikes.length}`);
  for (const s of strikes) console.log(`diag strike: sev ${s.severity} | ${s.reports} reports | first ${new Date(s.firstTs).toISOString()} | expires ${new Date(s.expiresAt).toISOString()} | ${s.best.title}`);
}

/** Manual debug run (`DIAG=true`): compact landing and strike check against stored events. */
async function diagnose() {
  try {
    const cfg = (await db.doc('config/app').get()).data();
    const hours = normalizeExpiryHours(cfg?.hours);
    console.log(`diag config: dots expire after ${hours}h`);
    const snap = await db.collection('events').where('ts', '>', Date.now() - Math.max(hours, 72) * 36e5).orderBy('ts', 'desc').limit(400).get();
    const rows = snap.docs.map((d) => refineEventPlacement({ id: d.id, ...d.data() } as Ev));
    configDiag(rows, hours);
    const inv = (await db.doc('invasion/latest').get()).data() as any;
    if (!inv) console.log('diag invasion: none');
    else {
      console.log(`diag invasion: ts ${new Date(inv.ts).toISOString()} | 12h ${inv.h12?.p}% ${inv.h12?.why} | 24h ${inv.h24?.p}% ${inv.h24?.why} | 3d ${inv.h72?.p}% ${inv.h72?.why} | web ${inv.web} | sources ${inv.sources?.length ?? 0}`);
      for (const s of inv.signals ?? []) console.log(`diag invasion signal: ${s}`);
      for (const s of (inv.sources ?? []).slice(0, 3)) console.log(`diag invasion source: ${s.title} | ${String(s.url).slice(0, 90)}`);
    }
  } catch (e) {
    console.error('diag failed:', e);
  }
}

async function acled() {
  const { ACLED_EMAIL, ACLED_PASSWORD } = process.env;
  if (!ACLED_EMAIL || !ACLED_PASSWORD) return;
  const now = new Date();
  const ts = now.getTime();

  // One small doc remembers which ACLED ids we already stored and when we last checked, so a 3-day
  // window costs 1 read instead of 1500 and a 5-minute schedule does not hammer ACLED's API.
  const seenRef = db.doc('meta/acled');
  const metaDoc = (await seenRef.get()).data();
  const seen = new Set<string>(metaDoc?.ids ?? []);
  // ACLED only updates weekly, so check every 6 hours. FORCE=1 overrides for manual runs.
  if (!process.env.FORCE && ts - Number(metaDoc?.ts ?? 0) < 6 * 36e5) return;

  const tok: any = await (
    await fetch('https://acleddata.com/oauth/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ username: ACLED_EMAIL, password: ACLED_PASSWORD, grant_type: 'password', client_id: 'acled' }),
    })
  ).json();
  if (!tok.access_token) throw new Error('ACLED auth failed (account may still need API access approval)');

  const day = (d: number) => new Date(now.getTime() - d * 864e5).toISOString().slice(0, 10);
  const r = await fetch(
    `https://acleddata.com/api/acled/read?_format=json&event_date=${day(3)}|${day(0)}&event_date_where=BETWEEN&limit=1500`,
    { headers: { authorization: `Bearer ${tok.access_token}` } },
  );
  if (!r.ok) throw new Error(`ACLED read -> ${r.status}`);
  const rows: any[] = ((await r.json()) as any).data ?? [];

  const fresh = rows.filter((x) => !seen.has(String(x.event_id_cnty)) && Number.isFinite(Number(x.latitude)) && Number.isFinite(Number(x.longitude)));
  for (let i = 0; i < fresh.length; i += 450) {
    const w = db.batch(); // a Firestore batch holds at most 500 writes
    for (const x of fresh.slice(i, i + 450)) {
      const f = Number(x.fatalities) || 0;
      w.set(db.collection('events').doc(`acled_${x.event_id_cnty}`), {
        title: `${x.sub_event_type || x.event_type} - ${x.location}, ${x.country}`,
        summary: String(x.notes ?? '').slice(0, 300),
        lat: Number(x.latitude), lon: Number(x.longitude),
        country: x.country,
        conflict: x.country, // shortcut: ACLED has no conflict name, so the app maps country -> listed conflict
        power: false,
        type: acledType(x),
        severity: f >= 10 ? 3 : f > 0 ? 2 : 1,
        source: 'ACLED',
        url: 'https://acleddata.com/',
        ts: Date.parse(x.event_date) || Date.now(),
      });
    }
    await w.commit();
  }
  // Record the check even when there are no new rows, so the next run waits another 6 hours.
  await seenRef.set({ ts, ids: [...seen, ...fresh.map((x) => String(x.event_id_cnty))].slice(-6000) });
  console.log(`acled: ${fresh.length} new events`);
}

/** Map ACLED's event types onto the same small set the map has icons for. */
function acledType(x: any): string {
  const t = `${x.event_type} ${x.sub_event_type}`.toLowerCase();
  if (/air|drone/.test(t)) return 'airstrike';
  if (/shelling|artillery|missile/.test(t)) return 'shelling';
  if (/explosion|remote violence|grenade|ied/.test(t)) return 'explosion';
  if (/battle|armed clash/.test(t)) return 'battle';
  if (/violence against civilians|attack/.test(t)) return 'civilians';
  if (/protest|riot/.test(t)) return 'protest';
  return 'other';
}

const BOXES = [
  [[10, 32], [30, 50]], // Red Sea / Gulf of Aden
  [[22, 48], [30, 60]], // Persian Gulf / Hormuz
  [[40, 27], [47, 42]], // Black Sea
  [[31, 29], [37, 37]], // Eastern Mediterranean
  [[21, 117], [27, 123]], // Taiwan Strait
  [[19, -87], [31, -77]], // Cuba / Florida Straits / Key West
];
async function vessels() {
  const key = process.env.AISSTREAM_KEY;
  if (!key) return;
  const ships = new Map<number, any>();
  await new Promise<void>((resolve) => {
    const ws = new WebSocket('wss://stream.aisstream.io/v0/stream');
    const done = () => { try { ws.close(); } catch {} resolve(); };
    setTimeout(done, 45_000);
    ws.onopen = () => ws.send(JSON.stringify({ APIKey: key, BoundingBoxes: BOXES, FilterMessageTypes: ['PositionReport', 'ShipStaticData'] }));
    ws.onerror = done;
    ws.onclose = done;
    ws.onmessage = async (m) => {
      try {
        const txt = typeof m.data === 'string' ? m.data : Buffer.from(await (m.data as Blob).arrayBuffer()).toString();
        const j = JSON.parse(txt);
        const md = j.MetaData;
        if (!md?.MMSI) return;
        const v = ships.get(md.MMSI) ?? { mmsi: md.MMSI };
        Object.assign(v, { name: String(md.ShipName ?? '').trim(), lat: md.latitude, lon: md.longitude });
        // TrueHeading 511 means "not available"; course over ground is the fallback so ship icons can point the right way.
        const pr = j.Message?.PositionReport;
        if (pr) v.hdg = pr.TrueHeading >= 0 && pr.TrueHeading < 360 ? pr.TrueHeading : pr.Cog >= 0 && pr.Cog < 360 ? pr.Cog : undefined;
        // The type only arrives in static messages, so it is cached below and name prefixes cover warships meanwhile.
        if (j.MessageType === 'ShipStaticData') v.type = j.Message?.ShipStaticData?.Type;
        ships.set(md.MMSI, v);
      } catch {}
    };
  });
  // AIS only sends a ship's type now and then, so remember it across runs (MMSI -> type) to name more ships each time.
  const typesRef = db.doc('meta/ais');
  const known: Record<string, number> = (await typesRef.get()).data()?.types ?? {};
  for (const v of ships.values()) if (typeof v.type === 'number') known[v.mmsi] = v.type;
  const items = [...ships.values()]
    .filter((v) => Number.isFinite(v.lat) && Number.isFinite(v.lon))
    .map((v) => {
      const kind = vesselKind(known[v.mmsi], v.name);
      return { mmsi: v.mmsi, name: v.name, lat: v.lat, lon: v.lon, navy: kind === 'navy', kind, hdg: Math.round(v.hdg ?? 0) };
    })
    .sort((a, b) => Number(b.navy) - Number(a.navy))
    .slice(0, 400);
  // shortcut: numeric keys sort by MMSI, so past 4000 ships the cap drops by number, not age; fine for 5 small sea areas.
  await typesRef.set({ types: Object.fromEntries(Object.entries(known).slice(-4000)) });
  if (items.length) await db.doc('vessels/latest').set({ ts: Date.now(), items });
  console.log(`vessels: ${items.length} (${items.filter((v) => v.navy).length} naval)`);
}

async function planes() {
  // Fetched here, not in the browser: adsb.lol sends no CORS header, so web pages can't read it.
  const j: any = await (await get('https://api.adsb.lol/v2/mil')).json();
  const ac = (j.ac ?? []).filter((a: any) => typeof a.lat === 'number' && typeof a.lon === 'number').slice(0, 800);

  // The feed gives ICAO type codes ("C17"); Gemini names each new code once and Firestore remembers it.
  const typesRef = db.doc('meta/types');
  const names: Record<string, string> = (await typesRef.get()).data() ?? {};
  const fresh = [...new Set<string>(ac.map((a: any) => a.t).filter((t: any) => t && !(t in names)))].slice(0, 60);
  if (fresh.length) {
    try {
      const out = await gemini(
        `Map each ICAO aircraft type designator to the aircraft's common full name, e.g. "C17" -> "Boeing C-17 Globemaster III". Return a JSON object {code: name}. Use "" if you are not sure.\nCodes: ${fresh.join(', ')}`,
      );
      for (const c of fresh) names[c] = typeof out?.[c] === 'string' ? out[c] : '';
      await typesRef.set(names);
    } catch (e) {
      console.warn('type names failed:', (e as Error).message);
    }
  }
  const items = ac.map((a: any) => ({
    hex: a.hex, flight: a.flight?.trim() ?? '', t: a.t ?? '', desc: a.desc || names[a.t] || '',
    lat: a.lat, lon: a.lon, alt: typeof a.alt_baro === 'number' ? a.alt_baro : 0, trk: Math.round(a.track ?? 0),
  }));
  if (items.length) await db.doc('planes/latest').set({ ts: Date.now(), items });
  console.log(`planes: ${items.length}`);
}

const SYMBOLS: [string, string, string][] = [
  ['LMT', 'Lockheed Martin', 'Defense'], ['RTX', 'RTX', 'Defense'], ['NOC', 'Northrop Grumman', 'Defense'],
  ['GD', 'General Dynamics', 'Defense'], ['BA', 'Boeing', 'Defense'],
  ['CL=F', 'WTI Crude', 'Commodities'], ['BZ=F', 'Brent Crude', 'Commodities'], ['NG=F', 'Natural Gas', 'Commodities'], ['GC=F', 'Gold', 'Commodities'],
  ['EURUSD=X', 'EUR/USD', 'Forex'], ['USDJPY=X', 'USD/JPY', 'Forex'], ['USDRUB=X', 'USD/RUB', 'Forex'], ['USDCNY=X', 'USD/CNY', 'Forex'],
];

async function markets() {
  // Unofficial Yahoo chart endpoint: no key, delayed prices. It can change without notice.
  const res = await Promise.allSettled(
    SYMBOLS.map(async ([sym, label, group]) => {
      const j: any = await (await get(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=5d`)).json();
      const m = j.chart.result[0].meta;
      return { sym, label, group, price: m.regularMarketPrice, pct: (m.regularMarketPrice / m.chartPreviousClose - 1) * 100 };
    }),
  );
  const items = res.flatMap((r) => (r.status === 'fulfilled' && Number.isFinite(r.value.price) && Number.isFinite(r.value.pct) ? [r.value] : []));
  if (items.length) await db.doc('markets/latest').set({ ts: Date.now(), items });
  console.log(`markets: ${items.length}/${SYMBOLS.length} quotes`);
}

async function airspace() {
  const features = await fetchAirspaceFeatures(get);
  await db.doc('airspace/latest').set({ ts: Date.now(), features });
  const count = (f: (kind: string) => boolean) => features.filter((x) => f(String(x.properties.kind))).length;
  console.log(`airspace: ${features.length} areas (${count((k) => k === 'tfr')} TFR, ${count((k) => k.startsWith('sua'))} special use, ${count((k) => k === 'cuba-ban')} Cuba ban)`);
}

const tasks = { news, acled, invasion: runInvasionRisk, vessels, planes, markets, airspace };
const mode = process.argv[2] ?? 'all';
if (mode !== 'all' && mode !== 'news' && mode !== 'tracking') {
  console.error('usage: tsx scripts/ingest.ts [all|news|tracking]');
  process.exit(2);
}
if (process.env.DIAG === 'true' || process.env.DIAG === '1') await diagnose();
const selected: (keyof typeof tasks)[] =
  mode === 'news' ? ['news', 'acled', 'invasion'] : mode === 'tracking' ? ['vessels', 'planes', 'markets', 'airspace'] : ['news', 'acled', 'invasion', 'vessels', 'planes', 'markets', 'airspace'];
for (const name of selected) {
  try {
    await tasks[name]();
  } catch (e) {
    if (e instanceof Transient) console.warn(`${name} skipped: ${e.message}`); // unfinished headlines stay unseen and are retried next run
    else { console.error(`${name} failed:`, e); process.exitCode = 1; }
  }
}
