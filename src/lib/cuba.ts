import type { Ev } from '../types';
import { conflictFor } from './conflicts';
import { bestEvent } from './ranking';

/** Rough box around the Cuban island and its keys. Used for map dots and for Cuba-only strike reports. */
export const CUBA_BBOX = { south: 19.4, north: 23.7, west: -85.6, east: -73.4 };
/** The camera may not leave North and South America. */
export const AMERICAS_BOUNDS: [[number, number], [number, number]] = [[-170, -58], [-28, 72]];
/** Opening view: Florida, the Gulf, the Caribbean and Cuba. */
export const CUBA_HOME_BOUNDS: [[number, number], [number, number]] = [[-88.5, 18.8], [-73.2, 31.6]];

export const inCuba = (p: { lat: number; lon: number }) =>
  p.lat >= CUBA_BBOX.south && p.lat <= CUBA_BBOX.north && p.lon >= CUBA_BBOX.west && p.lon <= CUBA_BBOX.east;

export const inAmericas = (lon: number, lat: number) =>
  lon >= AMERICAS_BOUNDS[0][0] && lon <= AMERICAS_BOUNDS[1][0] && lat >= AMERICAS_BOUNDS[0][1] && lat <= AMERICAS_BOUNDS[1][1];

/** True for events in the US–Cuba conflict (Cuba itself, or a reaction to it elsewhere). */
export function isCubaEvent(e: Pick<Ev, 'country' | 'title'> & { conflict?: string }) {
  return conflictFor(e)?.id === 'cuba' || /cuba|havana|guant[aá]namo/i.test(`${e.country} ${e.conflict ?? ''}`);
}

export type StrikeGroup = {
  id: string;
  /** Highest importance score in the group. 3 is a major strike. */
  severity: 1 | 2 | 3;
  /** Best report in the group: newest of the most severe reports. */
  best: Ev;
  latestTs: number;
  reports: number;
};

const ATTACK_TYPES = new Set(['airstrike', 'explosion', 'shelling']);
const ATTACK_WORDS = /\b(airstrikes?|air strikes?|missiles?|drones?|strikes?|struck|bomb(?:s|ed|ing)?|explosions?|shelling|attacks?|hit|hits|killed|destroyed)\b/i;
// Plans, threats and exercises are not strikes. Looking only at the opening clause keeps real
// strike reports that later say "...warns against retaliation" or mention a "direct threat".
const LEAD_SPECULATION = /^[^,.]{0,80}?\b(weighs?|weighing|mulls?|considers?|considering|could|might|may|plans?|planned|planning|prepares?|preparing|expected|threatens?|warns?|warning|fears?|braces? for|readiness|drills?|rehearsals?|exercises?|training)\b/i;

const easternDay = (ts: number) => new Date(ts).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

/**
 * Attacks on Cuba in the news window, merged into one group per place and Eastern day.
 * A group is red when its highest importance score is 3, yellow when it is 1 or 2.
 */
export function cubaStrikes(events: Ev[], now = Date.now(), hours = 72): StrikeGroup[] {
  const groups = new Map<string, Ev[]>();
  for (const e of events) {
    if (e.power || now - e.ts > hours * 36e5) continue;
    if (!isCubaEvent(e) || !inCuba(e)) continue;
    if (!ATTACK_TYPES.has(e.type) && !ATTACK_WORDS.test(e.title)) continue;
    if (LEAD_SPECULATION.test(e.title)) continue;
    // Same place (about 11 km) and same Eastern day: repeated headlines about one strike become one bar.
    const key = `${Math.round(e.lat * 10)}|${Math.round(e.lon * 10)}|${easternDay(e.ts)}`;
    const list = groups.get(key);
    if (list) list.push(e);
    else groups.set(key, [e]);
  }
  return [...groups.entries()]
    .map(([id, list]) => {
      const severity = Math.max(...list.map((e) => e.severity)) as 1 | 2 | 3;
      const best = bestEvent(list.filter((e) => e.severity === severity)) ?? bestEvent(list)!;
      return { id, severity, best, latestTs: Math.max(...list.map((e) => e.ts)), reports: list.length };
    })
    .sort((a, b) => b.latestTs - a.latestTs);
}

const LANDING_WORDS = /\b(landed|lands?|landing|ashore|on (?:the )?ground|beachhead|ground incursion|invades?|invaded|invasion)\b/i;
const NOT_LANDING = /\b(no|not|never|without|den(?:y|ies|ied)|false|rumou?rs?|unconfirmed|if|would|could|might|may|expected|plans?|planned|planning|weighs?|weighing|consider(?:s|ing)?|threat(?:s|ens|ened|ening)?|fears?|drills?|rehearsals?|exercises?|training|warn(?:s|ed|ing)?)\b/i;

/**
 * A report that US troops are actually on the ground in Cuba. Plans, threats and drills do not count.
 * Returns the best matching report, or undefined when no landing is reported.
 */
export function cubaLanding(events: Ev[], now = Date.now(), hours = 72): Ev | undefined {
  const hits = events.filter((e) => {
    if (now - e.ts > hours * 36e5 || e.power) return false;
    if (!isCubaEvent(e) || !inCuba(e)) return false;
    const t = e.title;
    return /\b(cuba|cuban|havana|guant[aá]namo)\b/i.test(t)
      && /\b(us|u\.s\.|united states|american|marines?|troops?|soldiers?|forces?)\b/i.test(t)
      && LANDING_WORDS.test(t) && !NOT_LANDING.test(t);
  });
  return bestEvent(hits);
}

/** "Checked 5:55 PM ET" time text for the top status banner. */
export function checkedEt(now = new Date()) {
  return `Checked ${now.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET`;
}
