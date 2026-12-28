import type { Ev } from '../types';
import { conflictFor } from './conflicts';

/**
 * World tension index, 0 to 100.
 * 0 = world peace. 100 = an all-out world war (peak World War II / World War III level).
 * It is anchored to the state of the world, not the number of news reports: many reports about the same
 * fighting count once. Each conflict active in the last 24 hours adds points for its worst recent report
 * (minor 0.5, notable 1.5, major escalation 3) plus up to 1.5 more for separate major escalation sites.
 * WORLD_WAR is the total that reads 100. A rough, non-scientific estimate.
 */
const SEVERITY_POINTS = { 1: 0.5, 2: 1.5, 3: 3 } as const;
const EXTRA_MAJOR = 0.5;
const EXTRA_MAJOR_MAX = 1.5;
const WORLD_WAR = 80;

export const tensionIndex = (evs: Ev[], to: number, hours = 24) => {
  const since = to - hours * 36e5;
  const conflicts = new Map<string, { worst: 1 | 2 | 3; majors: Set<string> }>();
  for (const e of evs) {
    if (!e.conflict || e.ts > to || e.ts <= since) continue; // no conflict name = not a conflict event
    const key = conflictFor(e)?.id ?? e.conflict;
    const c = conflicts.get(key) ?? { worst: 1 as const, majors: new Set<string>() };
    if (e.severity > c.worst) c.worst = e.severity;
    if (e.severity === 3) c.majors.add(`${Math.round(e.lat * 10)}:${Math.round(e.lon * 10)}`);
    conflicts.set(key, c);
  }
  let points = 0;
  for (const c of conflicts.values()) {
    points += SEVERITY_POINTS[c.worst] + Math.min(EXTRA_MAJOR_MAX, EXTRA_MAJOR * Math.max(0, c.majors.size - 1));
  }
  return Math.min(100, Math.round((100 * points) / WORLD_WAR));
};

/** The index at 3-hour steps, oldest first, ending now. 17 points = the last 48 hours. */
export const tensionSeries = (evs: Ev[], now = Date.now(), points = 17, stepH = 3) =>
  Array.from({ length: points }, (_, i) => tensionIndex(evs, now - (points - 1 - i) * stepH * 36e5));

export const tensionLevel = (v: number) => (v < 20 ? 'Calm' : v < 40 ? 'Elevated' : v < 60 ? 'High' : v < 80 ? 'Severe' : 'Critical');
export const tensionColor = (v: number) => (v < 20 ? '#32d74b' : v < 40 ? '#ffd60a' : v < 60 ? '#ff9f0a' : v < 80 ? '#ff6b35' : '#ff453a');
