import type { Ev, Strike } from '../types';
import { conflictFor } from './conflicts';
import { bestEvent } from './ranking';

/** Rough box around the Cuban island and its keys. Used for map dots and for Cuba-only strike reports. */
export const CUBA_BBOX = { south: 19.4, north: 23.7, west: -85.6, east: -73.4 };
/** The camera may not leave North and South America. */
export const AMERICAS_BOUNDS: [[number, number], [number, number]] = [[-170, -58], [-28, 72]];
/** Opening view: Florida, the Gulf, the Caribbean and Cuba. */
export const CUBA_HOME_BOUNDS: [[number, number], [number, number]] = [[-88.5, 18.8], [-73.2, 31.6]];
/** A strike stays in the ticker for this long after it was first reported. */
export const STRIKE_HOURS = 72;

export const inCuba = (p: { lat: number; lon: number }) =>
  p.lat >= CUBA_BBOX.south && p.lat <= CUBA_BBOX.north && p.lon >= CUBA_BBOX.west && p.lon <= CUBA_BBOX.east;

export const inAmericas = (lon: number, lat: number) =>
  lon >= AMERICAS_BOUNDS[0][0] && lon <= AMERICAS_BOUNDS[1][0] && lat >= AMERICAS_BOUNDS[0][1] && lat <= AMERICAS_BOUNDS[1][1];

/** True for events in the US–Cuba conflict (Cuba itself, or a reaction to it elsewhere). */
export function isCubaEvent(e: Pick<Ev, 'country' | 'title'> & { conflict?: string }) {
  return conflictFor(e)?.id === 'cuba' || /cuba|havana|guant[aá]namo/i.test(`${e.country} ${e.conflict ?? ''}`);
}

type StrikeInput = Pick<Ev, 'title' | 'type' | 'ts' | 'lat' | 'lon' | 'severity' | 'power'> & { country: string; conflict: string };

const ATTACK_TYPES = new Set(['airstrike', 'explosion', 'shelling']);
// Clear attack wording for reports that were typed as something else.
const EXPLICIT_ATTACK = /\b(?:airstrikes?|air strikes?|missile (?:strikes?|attacks?)|drone (?:strikes?|attacks?)|strikes? (?:on|hit|hits)|struck|bombed|bombing|explosions?|shelling|shelled|hit by|destroyed by|attack on)\b/i;
// Stories about the aftermath, reactions or summaries are not a new strike or a real attack report.
const NOT_A_STRIKE = /\b(?:families living|told to avoid|embassy|consulate|celebrat\w*|flooded|hail|condemn\w*|sever\w*|diplomatic relations|justif\w*|shifting|defen[ds]\w*|protest\w*|rally|live updates|what we know|what to know|here'?s what|explain\w*|maps? and charts|analysis|opinion|situation on the ground|concern(?:s|ed)?|slams?|blasts?|accuses?|violation|aggression|sanctions?|evacuat\w*|shelter|urges?|calls? (?:for|on)|demands?|warns?|threatens?|reaction\w*|responds?|response)\b/i;
const NOT_AN_ATTACK = /\b(?:after|following|amid|ahead of|families|embassy|consulate|warns?|urges?|condemn\w*|says|said|claims?|denies|denied|celebrat\w*|hail|reacts?|protests?|rally|live updates|what we know|explainer|analysis|opinion|situation on the ground|justify|defends?|threat|talks?|diplomatic|relations|evacuat\w*|shelter|drills?|rehearsals?|exercises?|training)\b/i;
// Conditional, planned or speculative wording anywhere is never a strike or a landing.
const SPECULATION = /\b(?:would|could|might|may|if|whether|weighs?|weighing|mulls?|considers?|considering|plans?|planned|planning|prepares?|preparing|expected|poised|ready to|set to|fears?|braces?|threatens?|urges?|urged|should|must|what if|possible|possibly|potential|speculat\w*|analysis|explainer|opinion|preview|hypothetical|scenario|simulation|war games?)\b/i;
const OPENING_WARN = /^[^,.]{0,80}?\b(?:warns?|warning)\b/i;

/** True when one event reports an attack on Cuba. Plans, quotes and reactions do not count. */
export function isCubaStrike(e: StrikeInput, now = Date.now(), hours = STRIKE_HOURS): boolean {
  if (e.power || now - e.ts > hours * 36e5) return false;
  if (!isCubaEvent(e) || !inCuba(e)) return false;
  const t = e.title;
  if (NOT_A_STRIKE.test(t) || SPECULATION.test(t) || OPENING_WARN.test(t)) return false;
  if (ATTACK_TYPES.has(e.type)) return true;
  return EXPLICIT_ATTACK.test(t) && !NOT_AN_ATTACK.test(t);
}

const cellOf = (e: Pick<Ev, 'lat' | 'lon'>) => `${Math.round(e.lat * 10)}|${Math.round(e.lon * 10)}`;
const REPEAT_WINDOW_HOURS = 24;

/** Group attack reports at one place into separate strikes. A new group starts 24 hours after the first report. */
function strikeGroups(events: Ev[], now = Date.now()): Ev[][] {
  const byCell = new Map<string, Ev[]>();
  for (const e of events) {
    if (!isCubaStrike(e, now)) continue;
    const key = cellOf(e);
    const list = byCell.get(key);
    if (list) list.push(e);
    else byCell.set(key, [e]);
  }
  const out: Ev[][] = [];
  for (const list of byCell.values()) {
    list.sort((a, b) => a.ts - b.ts);
    let cur: Ev[] = [];
    let start = 0;
    for (const e of list) {
      if (cur.length && e.ts - start > REPEAT_WINDOW_HOURS * 36e5) {
        out.push(cur);
        cur = [];
      }
      if (!cur.length) start = e.ts;
      cur.push(e);
    }
    if (cur.length) out.push(cur);
  }
  return out;
}

/** Freeze one strike from the reports known when it is first recorded. */
export function strikeFromReports(list: Ev[], _now = Date.now()): Strike {
  const severity = Math.max(...list.map((e) => e.severity)) as 1 | 2 | 3;
  // Anchor the bar to the first report with the strike's top importance, so the wording stays stable.
  const strong = list.filter((e) => e.severity === severity).sort((a, b) => a.ts - b.ts);
  const best = strong[0] ?? [...list].sort((a, b) => a.ts - b.ts)[0];
  const firstTs = Math.min(...list.map((e) => e.ts));
  const cell = cellOf(list[0]);
  return {
    id: `${cell}|${firstTs}`,
    cell,
    severity,
    best,
    reports: list.length,
    firstTs,
    expiresAt: firstTs + STRIKE_HOURS * 36e5,
  };
}

/**
 * Build strike snapshots from stored events. Used once to seed the saved strike list.
 * A group is red when its highest importance score is 3, yellow when it is 1 or 2.
 */
export function cubaStrikes(events: Ev[], now = Date.now(), hours = STRIKE_HOURS): Strike[] {
  const windowed = events.filter((e) => now - e.ts <= hours * 36e5);
  return strikeGroups(windowed, now)
    .map((list) => strikeFromReports(list, now))
    .filter((s) => s.expiresAt > now)
    .sort((a, b) => b.firstTs - a.firstTs);
}

/**
 * Add genuinely new strikes to the saved list and keep existing ones exactly as they were.
 * Copies of a strike already in the list (same place, first 24 hours) are ignored.
 */
export function mergeStrikes(existing: Strike[], fresh: Ev[], now = Date.now()): { items: Strike[]; added: number } {
  const items = existing.filter((s) => s.expiresAt > now);
  let added = 0;
  for (const list of strikeGroups(fresh, now)) {
    const cell = cellOf(list[0]);
    const first = Math.min(...list.map((e) => e.ts));
    const copy = items.some((s) => s.cell === cell && Math.abs(first - s.firstTs) <= REPEAT_WINDOW_HOURS * 36e5);
    if (copy) continue;
    items.push(strikeFromReports(list, now));
    added++;
  }
  items.sort((a, b) => b.firstTs - a.firstTs);
  return { items, added };
}

// A real landing report names US ground troops (not just "US") and says they are on Cuban soil or landing there.
const US_TROOP_ACTOR = /\b(?:(?:us|u\.s\.|united states|american)\s+(?:military\s+)?(?:troops?|soldiers?|marines?|paratroopers?|commandos?|infantry|ground forces?|armed forces?|combat forces?|combat troops?|special forces?|navy seals?|army|military|forces?))\b/i;
const LANDING_VERB = /\b(?:landed|lands?|landing(?!\s*(?:strip|pad|field|gear|zone))|come ashore|comes ashore|came ashore|went ashore|go ashore|ashore|beachhead|ground incursion|ground invasion|amphibious (?:landing|assault|invasion)|invaded|invades?)\b/i;
const ON_GROUND = /\b(?:on (?:the )?ground|boots on the ground|ground troops|ground forces)\b/i;
const GROUND_ACTION = /\b(?:ground (?:operation|offensive|invasion|incursion|assault)|amphibious (?:landing|assault|invasion)|invasion of cuba|invades? cuba|invaded cuba|landing in cuba|landing on cuba|landed in cuba|entered cuba|enter cuba)\b/i;
const NOT_LANDING = /\b(?:no|not|never|without|den(?:y|ies|ied)|false|rumou?rs?|hoax|satire|unconfirmed|reportedly|allegedly|if|would|could|might|may|expected|plans?|planned|planning|weighs?|weighing|mulls?|considers?|considering|threat(?:s|ens|ened|ening)?|fears?|drills?|rehearsals?|exercises?|training|warn(?:s|ed|ing)?|urges?|urged|urge|calls? for|called for|should|must|prepares?|preparing|prepared|poised|ready to|set to|to land|will land|will invade|hypothetical|scenario|simulation|war games?|what if|whether|analysis|explainer|opinion|preview|questions?|debate|speculat\w*|possib(?:le|ly)|potential|situation on the ground|what we know|live updates|takeaways|timeline|bay of pigs|failed\b[^.]{0,30}\binvasion|since\b[^.]{0,60}\binvasion|years ago)\b/i;
const QUESTION_LEAD = /^(?:did|has|have|is|are|was|were|will|would|could|should|can|why|how|what|where|when|who)\b/i;

/**
 * A report that US troops are actually on the ground in Cuba. Plans, threats, drills, quotes
 * and general "situation on the ground" stories do not count.
 * Returns the best matching report, or undefined when no landing is reported.
 */
export function cubaLanding(events: Ev[], now = Date.now(), hours = STRIKE_HOURS): Ev | undefined {
  const hits = events.filter((e) => {
    if (now - e.ts > hours * 36e5 || e.power) return false;
    if (!isCubaEvent(e) || !inCuba(e)) return false;
    const t = e.title;
    if (!/\b(cuba|cuban|havana|guant[aá]namo)\b/i.test(t)) return false;
    if (NOT_LANDING.test(t) || QUESTION_LEAD.test(t) || /\?\s*$/.test(t)) return false;
    const actor = US_TROOP_ACTOR.test(t);
    const verb = LANDING_VERB.test(t);
    if (actor && verb) return true;
    // Troops already based at Guantánamo are not a new landing on the island.
    const guantanamoOnly = /\bguant[aá]namo\b/i.test(t);
    if (actor && ON_GROUND.test(t)) return !guantanamoOnly;
    return GROUND_ACTION.test(t) && /\b(?:us|u\.s\.|united states|american)\b/i.test(t);
  });
  return bestEvent(hits);
}

/** "Checked 5:55 PM ET" time text for the top status banner. */
export function checkedEt(now = new Date()) {
  return `Checked ${now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET`;
}
