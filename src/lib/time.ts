export const ago = (ts: number) => {
  const m = Math.round((Date.now() - ts) / 6e4);
  return m < 1 ? 'now' : m < 60 ? `${m}m` : m < 1440 ? `${Math.round(m / 60)}h` : `${Math.round(m / 1440)}d`;
};

/** "8m ago", or "just now". */
export const agoText = (ts: number) => (ago(ts) === 'now' ? 'just now' : `${ago(ts)} ago`);

/** "2d 4h left" or "35m left" until a future timestamp. */
export const leftText = (until: number, now = Date.now()) => {
  const m = Math.max(0, Math.ceil((until - now) / 6e4));
  if (m < 60) return `${m}m left`;
  const h = Math.floor(m / 60);
  const d = Math.floor(h / 24);
  return d > 0 ? `${d}d ${h % 24}h left` : `${h}h left`;
};

export const EASTERN_TZ = 'America/New_York';

const easternDate = (d: Date) => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: EASTERN_TZ, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return { year: get('year'), month: get('month'), day: get('day') };
};

/** 5 PM in New York on a calendar date: 22:00 UTC in EST, 21:00 UTC in EDT. */
const eastern5pm = (year: number, month: number, day: number) => {
  const at22 = new Date(Date.UTC(year, month - 1, day, 22));
  const hour = Number(new Intl.DateTimeFormat('en-US', { timeZone: EASTERN_TZ, hour: 'numeric', hourCycle: 'h23' }).format(at22));
  return hour === 17 ? at22 : new Date(at22.getTime() - 36e5);
};

/** The last n 5 PM Eastern instants that have already passed, newest first. */
export function recent5pms(n: number, now = new Date()) {
  const { year, month, day } = easternDate(now);
  const cursor = new Date(Date.UTC(year, month - 1, day));
  if (eastern5pm(year, month, day) > now) cursor.setUTCDate(cursor.getUTCDate() - 1);
  return Array.from({ length: n }, (_, i) => {
    const x = new Date(cursor);
    x.setUTCDate(cursor.getUTCDate() - i);
    return eastern5pm(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate());
  });
}

/** The next 5 PM Eastern instant. */
export function next5pm(now = new Date()) {
  const { year, month, day } = easternDate(now);
  let d = eastern5pm(year, month, day);
  if (d <= now) {
    const x = new Date(Date.UTC(year, month - 1, day));
    x.setUTCDate(x.getUTCDate() + 1);
    d = eastern5pm(x.getUTCFullYear(), x.getUTCMonth() + 1, x.getUTCDate());
  }
  return d;
}

/** Doc id written by scripts/summarize.ts: the UTC hour of that day's 5 PM Eastern summary. */
export const hourId = (d: Date) => d.toISOString().slice(0, 13);
