import type { Ev, Plane, Vessel } from '../types';
import { inCuba, isCubaEvent } from './cuba';
import { planeRank, shortType, vesselKindOf } from './kinds';

export type Horizon = 12 | 24 | 72;
export const HORIZONS: readonly Horizon[] = [12, 24, 72];
export const nextHorizon = (h: Horizon): Horizon => (h === 12 ? 24 : h === 24 ? 72 : 12);
export const horizonLabel = (h: Horizon) => (h === 12 ? '12 hours' : h === 24 ? '24 hours' : '3 days');

export type RiskLevel = 'low' | 'guarded' | 'elevated' | 'high' | 'severe';
export function riskLevel(p: number): RiskLevel {
  const n = Number.isFinite(p) ? Math.max(0, Math.min(100, p)) : 100;
  return n < 10 ? 'low' : n < 25 ? 'guarded' : n < 50 ? 'elevated' : n < 75 ? 'high' : 'severe';
}
export const RISK_LABEL: Record<RiskLevel, string> = { low: 'Low', guarded: 'Guarded', elevated: 'Elevated', high: 'High', severe: 'Severe' };

/** A new two-hour slot makes a new check due. Ingest ticks every 5 minutes, so checks land just after every even hour. */
export function isRiskDue(lastTs: number, now = Date.now()) {
  const slot = 2 * 60 * 60 * 1000;
  return !lastTs || Math.floor(now / slot) > Math.floor(lastTs / slot);
}

export type RiskCore = {
  h12: { p: number; why: string };
  h24: { p: number; why: string };
  h72: { p: number; why: string };
  signals: string[];
};

const pct = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v.replace('%', '').trim()) : Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.max(0, Math.min(100, Math.round(n)));
};

/** Clean the model output: whole percentages, 12h <= 24h <= 3d, short text. Returns null when numbers are missing. */
export function normalizeRisk(raw: unknown): RiskCore | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const p12 = pct(o.p12), p24raw = pct(o.p24), p72raw = pct(o.p72);
  if (p12 === null || p24raw === null || p72raw === null) return null;
  const p24 = Math.max(p12, p24raw);
  const p72 = Math.max(p24, p72raw);
  const reason = (v: unknown, p: number) => {
    const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
    return (s || `AI estimate of ${p}% for this window.`).slice(0, 220);
  };
  const signals = Array.isArray(o.signals)
    ? o.signals
        .filter((x): x is string => typeof x === 'string')
        .map((x) => x.replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .slice(0, 6)
        .map((x) => x.slice(0, 150))
    : [];
  return {
    h12: { p: p12, why: reason(o.why12, p12) },
    h24: { p: p24, why: reason(o.why24, p24) },
    h72: { p: p72, why: reason(o.why72, p72) },
    signals,
  };
}

/** Read the first JSON object from model text, even if it is wrapped in prose or a code fence. */
export function parseRiskJson(text: string): unknown | null {
  const s = text.replace(/```(?:json)?/gi, '').trim();
  try {
    return JSON.parse(s);
  } catch {}
  const start = s.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try {
        return JSON.parse(s.slice(start, i + 1));
      } catch {
        return null;
      }
    }
  }
  return null;
}

export type WebItem = { title: string; url: string; ts: number; source: string };

/** Keep fresh web-search results, drop duplicates and bad links, newest first. */
export function cleanWebItems(items: WebItem[], now = Date.now(), max = 24): WebItem[] {
  const cutoff = now - 48 * 36e5;
  const seen = new Set<string>();
  const out: WebItem[] = [];
  for (const it of Array.isArray(items) ? items : []) {
    if (!it || typeof it.title !== 'string' || typeof it.url !== 'string') continue;
    const title = it.title.replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!title || !/^https?:\/\//i.test(it.url)) continue;
    const key = title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!key || seen.has(key) || !Number.isFinite(it.ts) || it.ts < cutoff || it.ts > now + 6 * 36e5) continue;
    seen.add(key);
    out.push({ title, url: it.url, ts: it.ts, source: String(it.source || 'web').replace(/\s+/g, ' ').trim().slice(0, 60) });
  }
  return out.sort((a, b) => b.ts - a.ts).slice(0, max);
}

export const KEY_WEST = { lat: 24.556, lon: -81.76 };
export const HAVANA = { lat: 23.1136, lon: -82.3666 };
export const RISK_REGION = { south: 18, north: 32, west: -92, east: -72 };

export const inRiskRegion = (lat: number, lon: number) =>
  lat >= RISK_REGION.south && lat <= RISK_REGION.north && lon >= RISK_REGION.west && lon <= RISK_REGION.east;

const rad = (d: number) => (d * Math.PI) / 180;
export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number) {
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.min(1, Math.sqrt(a)));
}
export function bearingDeg(lat1: number, lon1: number, lat2: number, lon2: number) {
  const y = Math.sin(rad(lon2 - lon1)) * Math.cos(rad(lat2));
  const x = Math.cos(rad(lat1)) * Math.sin(rad(lat2)) - Math.sin(rad(lat1)) * Math.cos(rad(lat2)) * Math.cos(rad(lon2 - lon1));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
const angleDiff = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);

export type KeyWestAircraft = { flight: string; type: string; lat: number; lon: number; altFt: number; track: number | null; distKm: number; inbound: boolean };
export type KeyWestTraffic = { total: number; inbound: number; aircraft: KeyWestAircraft[] };

/** Summarize a snapshot of all aircraft near Key West and mark the ones heading toward the island. */
export function summarizeKeyWest(ac: any[]): KeyWestTraffic {
  const rows: KeyWestAircraft[] = [];
  for (const a of Array.isArray(ac) ? ac : []) {
    const lat = Number(a?.lat), lon = Number(a?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const distKm = distanceKm(lat, lon, KEY_WEST.lat, KEY_WEST.lon);
    if (distKm > 150) continue;
    const altFt = typeof a?.alt_baro === 'number' ? a.alt_baro : 0;
    const track = a?.track !== undefined && a?.track !== null && Number.isFinite(Number(a.track)) ? Number(a.track) : null;
    const brg = bearingDeg(lat, lon, KEY_WEST.lat, KEY_WEST.lon);
    const inbound = track !== null && altFt > 50 && distKm > 8 && angleDiff(track, brg) <= 60;
    rows.push({ flight: String(a?.flight ?? '').trim() || String(a?.hex ?? 'unknown'), type: String(a?.t ?? '').trim(), lat, lon, altFt, track, distKm, inbound });
  }
  rows.sort((a, b) => Number(b.inbound) - Number(a.inbound) || a.distKm - b.distKm);
  return { total: rows.length, inbound: rows.filter((r) => r.inbound).length, aircraft: rows.slice(0, 12) };
}

/** Turn live planes, ships, Key West traffic and headlines into a compact factual block for the AI prompt. */
export function describeRegion(input: { planes?: Plane[]; vessels?: Vessel[]; events?: Ev[]; keyWest?: KeyWestTraffic | null }, now = Date.now()): string {
  const lines: string[] = [];
  const fmtAlt = (alt?: number) => (alt && alt > 0 ? `${Math.round(alt).toLocaleString('en-US')} ft` : 'altitude unknown');

  const planes = (input.planes ?? [])
    .filter((p) => inRiskRegion(p.lat, p.lon))
    .map((p) => {
      const kw = distanceKm(p.lat, p.lon, KEY_WEST.lat, KEY_WEST.lon);
      const tag = kw < 80 ? 'near Key West' : inCuba(p) || distanceKm(p.lat, p.lon, HAVANA.lat, HAVANA.lon) < 350 ? 'near Cuba' : 'Gulf/Florida area';
      return { p, kw, tag, score: planeRank(p) + (tag === 'near Key West' ? 4 : tag === 'near Cuba' ? 2 : 0) };
    })
    .sort((a, b) => b.score - a.score || a.kw - b.kw)
    .slice(0, 18);
  lines.push(`Military aircraft in the Gulf/Florida/Cuba region (live ADS-B military feed, ${planes.length} shown):`);
  if (!planes.length) lines.push('- None visible in this feed right now.');
  for (const { p, tag } of planes) {
    lines.push(`- ${p.flight?.trim() || 'no callsign'} | ${shortType(p) || p.t || 'unknown type'} | ${p.lat.toFixed(1)}, ${p.lon.toFixed(1)} | ${fmtAlt(p.alt)} | ${tag}`);
  }

  const kw = input.keyWest;
  if (kw) {
    lines.push(`Key West area air traffic (all aircraft within 80 miles, one ADS-B snapshot): ${kw.total} aircraft; ${kw.inbound} heading toward Key West.`);
    for (const a of kw.aircraft.slice(0, 8)) {
      lines.push(`- ${a.flight} | ${a.type || 'unknown type'} | ${fmtAlt(a.altFt)} | ${Math.round(a.distKm)} km from Key West | ${a.inbound ? 'INBOUND toward Key West' : 'not inbound'}`);
    }
  } else lines.push('Key West area air traffic feed was unavailable for this check.');

  const local = (input.vessels ?? []).filter((v) => inRiskRegion(v.lat, v.lon));
  const navy = local
    .filter((v) => v.navy || vesselKindOf(v) === 'navy')
    .sort((a, b) => distanceKm(a.lat, a.lon, KEY_WEST.lat, KEY_WEST.lon) - distanceKm(b.lat, b.lon, KEY_WEST.lat, KEY_WEST.lon));
  const other = local.length - navy.length;
  lines.push(`Ships in the Cuba/Key West region (live AIS snapshot): ${local.length} total, ${navy.length} naval, ${other} other.`);
  if (!navy.length) lines.push('- No naval ships are broadcasting AIS in this region right now.');
  for (const v of navy.slice(0, 10)) {
    const d = Math.round(distanceKm(v.lat, v.lon, KEY_WEST.lat, KEY_WEST.lon));
    lines.push(`- ${v.name || `MMSI ${v.mmsi}`} | naval | ${v.lat.toFixed(1)}, ${v.lon.toFixed(1)} | ${d} km from Key West | heading ${Math.round(v.hdg ?? 0)}`);
  }

  const recent = (input.events ?? []).filter((e) => isCubaEvent(e) && now - e.ts <= 24 * 36e5).sort((a, b) => b.ts - a.ts).slice(0, 12);
  lines.push(`Recent Cuba headlines from Frontline (last 24 hours, ${recent.length} shown):`);
  if (!recent.length) lines.push('- No recent Cuba headlines in the feed.');
  for (const e of recent) lines.push(`- ${new Date(e.ts).toISOString().slice(11, 16)} UTC | ${e.source} | ${e.title.slice(0, 140)}`);
  return lines.join('\n');
}
