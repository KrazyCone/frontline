import type { Ev } from '../types';

export const RECENCY_HOURS = 72;

/**
 * Score for choosing the one report to show at a map dot or in a zone.
 * Importance (severity 1–3) is the base. Freshness adds up to 1.5 points, so a fresh
 * notable report can beat a major report that is almost 3 days old, while a fresh minor
 * report cannot beat a recent major one.
 */
export function eventScore(e: Pick<Ev, 'severity' | 'ts'>, now = Date.now()) {
  const ageH = Math.max(0, now - e.ts) / 36e5;
  const fresh = Math.max(0, 1 - ageH / RECENCY_HOURS);
  return e.severity + fresh * 1.5;
}

type Ranked = Pick<Ev, 'severity' | 'ts'>;

function better(a: Ranked, b: Ranked, now: number) {
  const d = eventScore(a, now) - eventScore(b, now);
  return d > 1e-9 || (Math.abs(d) <= 1e-9 && a.ts > b.ts);
}

/** The single best report: important and up to date, with the newer report breaking ties. */
export function bestEvent<T extends Ranked>(events: T[], now = Date.now()): T | undefined {
  let best: T | undefined;
  for (const e of events) if (!best || better(e, best, now)) best = e;
  return best;
}

/**
 * One report per map dot. Only reports from the same conflict at the same spot (within about 1 km)
 * share a dot; the best combined important/fresh report represents that dot. Nearby but distinct
 * places keep their own dots, so a city and its port stay separate.
 */
export function bestPerDot<T extends Ranked & Pick<Ev, 'lat' | 'lon'>>(
  events: T[],
  conflictKey: (e: T) => string,
  now = Date.now(),
): T[] {
  const keep = new Map<string, T>();
  for (const e of events) {
    const key = `${conflictKey(e)}|${Math.round(e.lat * 100)}|${Math.round(e.lon * 100)}`;
    const prev = keep.get(key);
    if (!prev || better(e, prev, now)) keep.set(key, e);
  }
  return [...keep.values()];
}
