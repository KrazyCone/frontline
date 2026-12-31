import type { Ev, Strike } from '../types';
import { conflictFor } from './conflicts';
import { bestEvent, bestPerDot } from './ranking';

/** Rough box around the Cuban island and its keys. Used for map dots and for Cuba-only strike reports. */
export const CUBA_BBOX = { south: 19.4, north: 23.7, west: -85.6, east: -73.4 };
/** The camera may not leave North and South America. */
export const AMERICAS_BOUNDS: [[number, number], [number, number]] = [[-170, -58], [-28, 72]];
/** Opening view: Florida, the Gulf, the Caribbean and Cuba. */
export const CUBA_HOME_BOUNDS: [[number, number], [number, number]] = [[-88.5, 18.8], [-73.2, 31.6]];
/** Default time a news dot and its headline stay before they expire. The admin can change it in Settings. */
export const STRIKE_HOURS = 72;
export const MIN_EXPIRY_HOURS = 1;
/** Events are deleted after 14 days, so dots cannot stay longer than that. */
export const MAX_EXPIRY_HOURS = 336;

/** Clamp an expiry setting to whole hours. Bad or missing values fall back to 3 days. */
export function normalizeExpiryHours(v: unknown, fallback = STRIKE_HOURS): number {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MIN_EXPIRY_HOURS, Math.min(MAX_EXPIRY_HOURS, Math.round(n)));
}

/** "3 days", "12 hours", "1 day" for an expiry setting in hours. */
export function expiryLabel(hours: number): string {
  const h = normalizeExpiryHours(hours);
  if (h % 24 === 0) {
    const d = h / 24;
    return `${d} day${d === 1 ? '' : 's'}`;
  }
  return `${h} hour${h === 1 ? '' : 's'}`;
}

/** When a saved strike expires with the current expiry setting. */
export const strikeExpiry = (s: Pick<Strike, 'firstTs'>, hours = STRIKE_HOURS) => s.firstTs + normalizeExpiryHours(hours) * 36e5;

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
// Stories about the aftermath, reactions, praise, official statements or summaries are not a new strike or a real attack report.
const NOT_A_STRIKE = /\b(?:families living|told to avoid|embassy|consulate|celebrat\w*|flooded|hail|condemn\w*|sever\w*|diplomatic relations|justif\w*|shifting|defen[ds]\w*|protest\w*|rally|live updates|what we know|what to know|here'?s what|explain\w*|maps? and charts|analysis|opinion|situation on the ground|concern(?:s|ed)?|violation|aggression|sanctions?|evacuat\w*|shelter|urges?|calls? (?:for|on)|demands?|warns?|threatens?|reaction\w*|responds?|response|prais(?:e|es|ed|ing)|hail(?:s|ed|ing)?|laud(?:s|ed|ing)?|applaud(?:s|ed|ing)?|congratulat\w*|commend\w*|endors\w*|thanks?|thanked|honou?r\w*|cheer\w*|tribute|welcom\w*|backs?|backed|backing|supports?|supported|vows?|vowed|pledges?|promises?|swears?)\b|\b(?:for|over|against)\s+(?:\w+\s+){0,2}(?:military\s+|recent\s+|deadly\s+|aerial\s+)?(?:strikes?|airstrikes?|attacks?|bombing)\b|\b(?:prime minister|foreign minister|defen[cs]e minister|health minister|interior minister|minister|premier|chancellor|vice president|president|spokes(?:man|woman|person)|official|leaders?|lawmakers?|senators?|diplomat|envoy|ambassador)\b[^.]{0,80}\b(?:says?|said|tells?|told|calls?|called|urges?|urged|vows?|vowed|warns?|warned|condemns?|condemned|slams?|slammed|accuses?|accused|denies|denied|defends?|defended|prais(?:e|es|ed|ing)|hail(?:s|ed|ing)?|laud(?:s|ed|ing)?|welcom\w*|rejects?|rejected|dismiss\w*|criticiz\w*|criticis\w*|reacts?|reacted|responds?|responded|announces?|announced|questions?|questioned)\b/i;
// Statements, denials, fact checks and aftermath stories that older rules let freeze as a strike.
const NOT_A_STRIKE_MORE = /\b(?:violat\w*|international law|not involved|not consulted|not part of|reject\w*|denounc\w*|fact[- ]?check|claims? about|footage|aftermath|marches?|marched|marching|gathers?|gathered|gathering|oppos\w*|downed|shot down|shoot(?:s|ing)? down|intercept\w*|repel\w*|tourists?|travel\w*|tourism|prices?|oil prices?|markets?|stocks?|shares?|(?:are|is|were|was)\s+possible|stuck|pray\w*|question\w*|legality|embargo|what happens next|what'?s next|full coverage|latest news|latest updates?|in maps|watch:|misinformation|old video|video|photos?|blackout|power restored|general assembly|debate\w*|probe\w*|criticiz\w*|criticis\w*|discuss\w*|describes?|described)\b|\bden(?:y|ies|ied)\s+reports?\b|\b(?:calls?|called|describes?|described)\b[^.]{0,60}\bescalat\w*|\b(?:says?|said|claims?|claimed|discuss\w*|describes?|described)\b[^.]{0,30}\b(?:strikes?|airstrikes?|attacks?|bombing|shelling)\b[^.]{0,50}\b(?:were|was|are|is)\b|\bofficials?\b[^.]{0,80}\b(?:says?|said|tells?|told|calls?|called|urges?|urged|vows?|vowed|warns?|warned|condemns?|condemned|slams?|slammed|accuses?|accused|denies|denied|defends?|defended|prais(?:e|es|ed|ing)|rejects?|rejected|dismiss\w*|criticiz\w*|criticis\w*|reacts?|reacted|responds?|responded|describe\w*|discuss\w*)\b|\b(?:flights?|airlines?)\s+(?:resume\w*|return\w*|normal)\b|\bairlines?\s+(?:cancel\w*|suspend\w*|halt\w*|divert\w*)\b|\b(?:slams?|slammed|blasts?|accuses?|accused)\b\s+(?:the\s+)?(?:US|U\.S\.?|American|Trump|Washington|Israel|Israeli|Russia|Russian|strikes?|airstrikes?|attacks?|bombing|decision|plan)\b/i;
const NOT_AN_ATTACK = /\b(?:after|following|amid|ahead of|families|embassy|consulate|warns?|urges?|condemn\w*|says|said|claims?|denies|denied|celebrat\w*|hail|reacts?|protests?|rally|live updates|what we know|explainer|analysis|opinion|situation on the ground|justify|defends?|threat|talks?|diplomatic|relations|evacuat\w*|shelter|drills?|rehearsals?|exercises?|training)\b/i;
// Conditional, planned or speculative wording anywhere is never a strike or a landing.
const SPECULATION = /\b(?:would|could|might|may|if|whether|weighs?|weighing|mulls?|considers?|considering|plans?|planned|planning|prepares?|preparing|expected|poised|ready to|set to|fears?|braces?|threatens?|urges?|urged|should|must|what if|possible|possibly|potential|speculat\w*|analysis|explainer|opinion|preview|hypothetical|scenario|simulation|war games?)\b/i;
const OPENING_WARN = /^[^,.]{0,80}?\b(?:warns?|warning)\b/i;

/** True when one event reports an attack on Cuba. Plans, quotes and reactions do not count. */
export function isCubaStrike(e: StrikeInput, now = Date.now(), hours = STRIKE_HOURS): boolean {
  if (e.power || now - e.ts > hours * 36e5) return false;
  if (!isCubaEvent(e) || !inCuba(e)) return false;
  const t = e.title;
  if (QUESTION_LEAD.test(t.trim()) || /\?\s*$/.test(t)) return false;
  if (NOT_A_STRIKE.test(t) || NOT_A_STRIKE_MORE.test(t) || SPECULATION.test(t) || OPENING_WARN.test(t)) return false;
  if (ATTACK_TYPES.has(e.type)) return true;
  return EXPLICIT_ATTACK.test(t) && !NOT_AN_ATTACK.test(t);
}

const cellOf = (e: Pick<Ev, 'lat' | 'lon'>) => `${Math.round(e.lat * 10)}|${Math.round(e.lon * 10)}`;

/** Group attack reports at one place into one strike for the whole expiry window. */
function strikeGroups(events: Ev[], now = Date.now(), hours = STRIKE_HOURS): Ev[][] {
  const byCell = new Map<string, Ev[]>();
  for (const e of events) {
    if (!isCubaStrike(e, now, hours)) continue;
    const key = cellOf(e);
    const list = byCell.get(key);
    if (list) list.push(e);
    else byCell.set(key, [e]);
  }
  const out: Ev[][] = [];
  for (const list of byCell.values()) {
    list.sort((a, b) => a.ts - b.ts);
    out.push(list);
  }
  return out;
}

/** Freeze one strike from the reports known when it is first recorded. */
export function strikeFromReports(list: Ev[], _now = Date.now(), hours = STRIKE_HOURS): Strike {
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
    expiresAt: firstTs + normalizeExpiryHours(hours) * 36e5,
  };
}

/**
 * Build strike snapshots from stored events. Used once to seed the saved strike list.
 * A group is red when its highest importance score is 3, yellow when it is 1 or 2.
 */
export function cubaStrikes(events: Ev[], now = Date.now(), hours = STRIKE_HOURS): Strike[] {
  const windowed = events.filter((e) => now - e.ts <= hours * 36e5);
  return strikeGroups(windowed, now, hours)
    .map((list) => strikeFromReports(list, now, hours))
    .filter((s) => s.expiresAt > now)
    .sort((a, b) => b.firstTs - a.firstTs);
}

const kmBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(x)));
};

const samePlaceAsStrike = (s: Strike, p: { lat: number; lon: number }) => cellOf(p) === s.cell || kmBetween(p, s.best) <= 15;

/**
 * Add genuinely new strikes to the saved list and keep existing ones exactly as they were.
 * More reports at the same place are ignored for the frozen bar and dot (they stay in events for the conflict list).
 * Changing the expiry setting updates when every kept strike expires.
 */
export function mergeStrikes(existing: Strike[], fresh: Ev[], now = Date.now(), hours = STRIKE_HOURS): { items: Strike[]; added: number } {
  const keepMs = normalizeExpiryHours(hours) * 36e5;
  // Re-check saved strikes against the current rules: a false strike frozen by an older rule set
  // (for example a reaction or praise story) is dropped right away instead of staying for 3 days.
  const items = existing
    .filter((s) => s.firstTs + keepMs > now && isCubaStrike(s.best, now, hours))
    .map((s) => (s.expiresAt === s.firstTs + keepMs ? s : { ...s, expiresAt: s.firstTs + keepMs }));
  let added = 0;
  for (const list of strikeGroups(fresh, now, hours)) {
    const place = list[0];
    const copy = items.some((s) => samePlaceAsStrike(s, place));
    if (copy) continue;
    items.push(strikeFromReports(list, now, hours));
    added++;
  }
  items.sort((a, b) => b.firstTs - a.firstTs);
  return { items, added };
}

/** True when an event is another report of a saved strike at the same place while the strike is active. */
export function strikeCaptures(s: Strike, e: Pick<Ev, 'lat' | 'lon' | 'ts' | 'title' | 'type' | 'country' | 'conflict' | 'power' | 'severity'>, now = Date.now(), hours = STRIKE_HOURS): boolean {
  if (strikeExpiry(s, hours) <= now) return false;
  if (!samePlaceAsStrike(s, e)) return false;
  return isCubaStrike(e as Ev, now, hours);
}

/**
 * Map dots with frozen strike headlines. Already saved strikes always show their first frozen report
 * (never replaced by newer reports); those newer reports stay in events and show in the conflict list.
 */
export function dotsWithFrozenStrikes(events: Ev[], strikes: Strike[], conflictKey: (e: Ev) => string, now = Date.now(), hours = STRIKE_HOURS): Ev[] {
  const keepMs = normalizeExpiryHours(hours) * 36e5;
  const active = strikes.filter((s) => strikeExpiry(s, hours) > now);
  const frozen = active.map((s) => s.best);
  const live = events.filter((e) => now - e.ts < keepMs && !active.some((s) => strikeCaptures(s, e, now, hours)));
  const dotKey = (e: Ev) => `${conflictKey(e)}|${Math.round(e.lat * 100)}|${Math.round(e.lon * 100)}`;
  const frozenKeys = new Set(frozen.map(dotKey));
  const regular = bestPerDot(live, conflictKey, now).filter((e) => !frozenKeys.has(dotKey(e)));
  return [...regular, ...frozen];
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
