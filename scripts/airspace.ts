// Free FAA feeds for the Cuba tab: temporary flight restrictions near Florida/Puerto Rico,
// Cuba-focused special use airspace, and the current Cuba (Havana FIR) flight prohibition.
import { CUBA_SUA_FALLBACK } from './cuba-sua';

export type AirspaceFeature = {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry:
    | { type: 'Polygon'; coordinates: number[][][] }
    | { type: 'MultiPolygon'; coordinates: number[][][][] };
};

export type TfrItem = {
  notam_id: string;
  type?: string;
  facility?: string;
  state?: string;
  description?: string;
  creation_date?: string;
};

const REGION = new Set(['FL', 'PR', 'VI']);
const TFR_LIST = 'https://tfr.faa.gov/tfrapi/exportTfrList';
const usRestrictions = 'https://www.faa.gov/air_traffic/publications/us_restrictions';
// FAA Special Use Airspace (official ADS-B/ArcGIS feed). The Cuba-focused warning and restricted areas
// are the same airspace complexes shown around Cuba and the Florida Straits on Cuba Sitrep.
const SUA_QUERY = 'https://services6.arcgis.com/ssFJjBXIUyZDrSYZ/arcgis/rest/services/Special_Use_Airspace/FeatureServer/0/query';
const SUA_WHERE = "NAME LIKE 'W-174%' OR NAME LIKE 'W-465%' OR NAME LIKE 'R-2914%' OR NAME LIKE 'R-2916%'";
const SUA_FIELDS = 'NAME,TYPE_CODE,LOWER_VAL,LOWER_UOM,UPPER_VAL,UPPER_UOM,TIMESOFUSE';
const SUA_URL = 'https://adds-faa.opendata.arcgis.com/datasets/dd0d1b726e504137ab3c41b21835d05b_0/about';
const SUA_LABELS: Record<string, string> = {
  R: 'Restricted area', P: 'Prohibited area', W: 'Warning area', MOA: 'Military operations area',
  A: 'Alert area', D: 'Danger area', NSA: 'National security area',
};

// Approximate outline of the Havana Flight Information Region (MUFH) for display only.
// The FAA notice covers the whole FIR; exact boundaries should be read on the official notice.
const HAVANA_FIR: number[][] = [
  [-85.4, 23.6], [-84.6, 24.2], [-82.5, 24.3], [-79.5, 24.2], [-76.0, 23.8], [-73.6, 22.2],
  [-73.8, 20.3], [-75.5, 19.4], [-78.5, 19.6], [-81.5, 20.6], [-84.0, 21.2], [-85.4, 22.4], [-85.4, 23.6],
];

const unescapeHtml = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();

/** "27.15316953N" / "080.24079733W" (or degrees:minutes:seconds) to a decimal degree. */
export function parseCoord(raw: string): number {
  const s = raw.trim();
  const dir = s.slice(-1).toUpperCase();
  const body = s.slice(0, -1);
  let v: number;
  if (body.includes(':')) {
    const [d, m = '0', sec = '0'] = body.split(':');
    v = Number(d) + Number(m) / 60 + Number(sec) / 3600;
  } else {
    v = Number(body);
  }
  if (!Number.isFinite(v)) return NaN;
  return dir === 'S' || dir === 'W' ? -v : v;
}

/** ISO time in a TFR XML file (always UTC there, even when the notice text says Local). */
const xmlTime = (s: string | undefined) => {
  if (!s) return 0;
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`);
  return Number.isFinite(t) ? t : 0;
};

/**
 * Turn one FAA TFR detail XML into a polygon feature. Returns null when the XML has no usable outline.
 * The merged area points are the full outer boundary; excluded holes are left out on purpose.
 */
export function parseTfrDetail(xml: string, item: TfrItem, now = Date.now()): AirspaceFeature | null {
  const polygons: number[][][][] = [];
  for (const block of xml.matchAll(/<abdMergedArea>([\s\S]*?)<\/abdMergedArea>/g)) {
    const ring: number[][] = [];
    for (const avx of block[1].matchAll(/<Avx>([\s\S]*?)<\/Avx>/g)) {
      const latRaw = avx[1].match(/<geoLat>([^<]+)<\/geoLat>/)?.[1];
      const lonRaw = avx[1].match(/<geoLong>([^<]+)<\/geoLong>/)?.[1];
      if (!latRaw || !lonRaw) continue;
      const lat = parseCoord(latRaw), lon = parseCoord(lonRaw);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      ring.push([Number(lon.toFixed(5)), Number(lat.toFixed(5))]);
    }
    if (ring.length < 3) continue;
    const first = ring[0], last = ring[ring.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) ring.push([...first]);
    polygons.push([ring]);
  }
  if (!polygons.length) return null;

  const start = xmlTime(xml.match(/<dateEffective>([^<]+)<\/dateEffective>/)?.[1]);
  const end = xmlTime(xml.match(/<dateExpire>([^<]+)<\/dateExpire>/)?.[1]);
  if (end && end < now - 36e5) return null; // already over
  const city = unescapeHtml(xml.match(/<txtNameCity>([^<]+)<\/txtNameCity>/)?.[1] ?? item.description?.split(',')[0] ?? '');
  const state = unescapeHtml(xml.match(/<txtNameUSState>([^<]+)<\/txtNameUSState>/)?.[1] ?? '');
  const facility = (xml.match(/<codeFacility>([^<]+)<\/codeFacility>/)?.[1] ?? item.facility ?? '').trim();
  const low = xml.match(/<valDistVerLower>([^<]+)<\/valDistVerLower>/)?.[1];
  const high = xml.match(/<valDistVerUpper>([^<]+)<\/valDistVerUpper>/)?.[1];
  const unit = xml.match(/<uomDistVerUpper>([^<]+)<\/uomDistVerUpper>/)?.[1] ?? 'FT';
  const alt = low !== undefined && high !== undefined ? `${low}–${high} ${unit}` : '';
  const active = (!start || start <= now + 5 * 60e3) && (!end || end >= now);
  const label = `TFR ${item.notam_id}`;
  const kind = unescapeHtml(String(item.type ?? 'TFR'));
  const place = [city, state].filter(Boolean).join(', ');
  return {
    type: 'Feature',
    properties: {
      id: `tfr-${item.notam_id.replace('/', '-')}`,
      kind: 'tfr',
      name: `Temporary flight restriction · ${place || kind}`,
      label,
      detail: [unescapeHtml(String(item.description ?? '')), alt ? `Altitude ${alt}` : '', active ? 'Active now' : start > now ? 'Starts later' : 'Ended'].filter(Boolean).join(' · '),
      notam: `FAA ${item.notam_id}`,
      facility, state, alt, start: start || null, end: end || null, active,
      url: `https://tfr.faa.gov/tfr3/?page=detail_${item.notam_id.replace('/', '_')}`,
    },
    geometry: polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons },
  };
}

/** Current Cuba flight prohibition from the FAA "Prohibitions, Restrictions and Notices" page. */
export function parseCubaFlightBan(html: string): AirspaceFeature | null {
  const m = html.match(/<a[^>]+href="([^"]*KICZ_NOTAM_[^"]*MUFH[^"]*\.pdf)"[^>]*>([\s\S]*?)<\/a>/i);
  if (!m) return null;
  const href = m[1];
  const text = unescapeHtml(m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '));
  const code = href.match(/KICZ_NOTAM_([A-Z]\d+)_(\d+)_MUFH/i);
  const notam = code ? `KICZ ${code[1]}/${code[2]}` : 'KICZ';
  const url = href.startsWith('http') ? href : `https://www.faa.gov${href.startsWith('/') ? '' : '/air_traffic/publications/us_restrictions/'}${href}`;
  return {
    type: 'Feature',
    properties: {
      id: 'cuba-flight-ban',
      kind: 'cuba-ban',
      name: 'US flight ban over Cuba',
      label: 'US flight ban',
      detail: `${text}. US airlines, commercial operators and US-registered aircraft are prohibited in the Havana Flight Information Region (MUFH) at all altitudes while military activity continues. The shaded boundary is approximate.`,
      notam,
      active: true,
      url,
    },
    geometry: { type: 'Polygon', coordinates: [HAVANA_FIR] },
  };
}

/** "0" / "700" / "18000" and unit to a short height text. Values under 1,000 marked FL are feet, not flight levels. */
function fmtAlt(val: unknown, uom: unknown): string {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 'unlimited';
  if (n === 0) return 'surface';
  if (String(uom ?? '').toUpperCase() === 'FL' && n >= 1000) return `FL${n}`;
  return `${n.toLocaleString('en-US')} ft`;
}

/**
 * Turn FAA Special Use Airspace GeoJSON into map areas. Altitude bands with the same name
 * (for example W-174B at several heights) become one clickable area.
 */
export function parseSuaFeatures(geojson: unknown): AirspaceFeature[] {
  const raw = (geojson as { features?: unknown[] } | null)?.features;
  if (!Array.isArray(raw)) return [];

  type Acc = { name: string; type: string; typeLabel: string; kind: string; bands: Set<string>; uses: Set<string>; polygons: Map<string, number[][][]> };
  const byName = new Map<string, Acc>();
  for (const item of raw) {
    const f = item as { properties?: Record<string, unknown>; geometry?: { type?: string; coordinates?: unknown } };
    const p = f?.properties ?? {};
    const name = String(p.NAME ?? p.name ?? '').trim();
    const g = f?.geometry;
    if (!name || !g) continue;
    const type = String(p.TYPE_CODE ?? p.type_code ?? '').toUpperCase();
    const acc = byName.get(name) ?? {
      name,
      type,
      typeLabel: SUA_LABELS[type] ?? 'Special use airspace',
      kind: type === 'R' || type === 'P' ? 'sua-restricted' : 'sua-military',
      bands: new Set<string>(),
      uses: new Set<string>(),
      polygons: new Map<string, number[][][]>(),
    };
    byName.set(name, acc);

    const polygons = g.type === 'Polygon' && Array.isArray(g.coordinates)
      ? [g.coordinates as number[][][]]
      : g.type === 'MultiPolygon' && Array.isArray(g.coordinates)
        ? (g.coordinates as number[][][][])
        : [];
    for (const poly of polygons) {
      const rings = poly
        .map((ring) => ring.filter((pt) => Array.isArray(pt) && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1]))).map((pt) => [Number(pt[0]), Number(pt[1])]))
        .filter((ring) => ring.length >= 3);
      if (!rings.length) continue;
      for (const ring of rings) {
        const a = ring[0], b = ring[ring.length - 1];
        if (a[0] !== b[0] || a[1] !== b[1]) ring.push([...a]);
      }
      const key = JSON.stringify(rings);
      if (!acc.polygons.has(key)) acc.polygons.set(key, rings);
    }

    const band = `${fmtAlt(p.LOWER_VAL, p.LOWER_UOM)}–${fmtAlt(p.UPPER_VAL, p.UPPER_UOM)}`;
    if (band !== 'surface–unlimited') acc.bands.add(band);
    const use = unescapeHtml(String(p.TIMESOFUSE ?? '')).replace(/%/g, '').replace(/\s+/g, ' ').trim();
    if (use) acc.uses.add(use);
  }

  const out: AirspaceFeature[] = [];
  for (const acc of byName.values()) {
    const polygons = [...acc.polygons.values()];
    if (!polygons.length) continue;
    const bands = [...acc.bands];
    const uses = [...acc.uses];
    out.push({
      type: 'Feature',
      properties: {
        id: `sua-${acc.name.replace(/[^A-Za-z0-9]+/g, '-')}`,
        kind: acc.kind,
        typeLabel: acc.typeLabel,
        name: `${acc.typeLabel} ${acc.name}`,
        label: acc.name,
        detail: [bands.length ? `Altitude: ${bands.join('; ')}` : '', uses.length ? `Use: ${uses.join(' / ')}` : ''].filter(Boolean).join(' · '),
        alt: bands.join('; '),
        schedule: uses.join(' / '),
        active: true,
        source: 'FAA special use airspace',
        url: SUA_URL,
      },
      geometry: polygons.length === 1 ? { type: 'Polygon', coordinates: polygons[0] } : { type: 'MultiPolygon', coordinates: polygons },
    });
  }
  return out.sort((a, b) => String(a.properties.label).localeCompare(String(b.properties.label)));
}

/** Fetch all airspace features. One failing source does not stop the others. */
export async function fetchAirspaceFeatures(get: (url: string) => Promise<Response>, now = Date.now()): Promise<AirspaceFeature[]> {
  const features: AirspaceFeature[] = [];
  try {
    const list = (await (await get(TFR_LIST)).json()) as TfrItem[];
    const region = (Array.isArray(list) ? list : []).filter((x) => REGION.has(String(x.state ?? '').toUpperCase()));
    await Promise.all(region.map(async (item) => {
      try {
        const xml = await (await get(`https://tfr.faa.gov/download/detail_${item.notam_id.replace('/', '_')}.xml`)).text();
        const f = parseTfrDetail(xml, item, now);
        if (f) features.push(f);
      } catch (e) {
        console.warn(`tfr ${item.notam_id} failed:`, (e as Error).message);
      }
    }));
  } catch (e) {
    console.warn('tfr list failed:', (e as Error).message);
  }
  let sua: AirspaceFeature[] = [];
  try {
    const url = `${SUA_QUERY}?where=${encodeURIComponent(SUA_WHERE)}&outFields=${encodeURIComponent(SUA_FIELDS)}&outSR=4326&maxAllowableOffset=0.002&f=geojson`;
    const gj = await (await get(url)).json();
    sua = parseSuaFeatures(gj);
    if (!sua.length) throw new Error(`empty live answer: ${JSON.stringify((gj as { error?: unknown } | null)?.error ?? gj).slice(0, 180)}`);
  } catch (e) {
    console.warn('FAA special use airspace live feed failed:', (e as Error).message);
  }
  if (!sua.length) {
    sua = parseSuaFeatures(CUBA_SUA_FALLBACK);
    console.warn(`FAA special use airspace: using saved copy (${sua.length} areas)`);
  }
  features.push(...sua);
  try {
    // faa.gov returns 403 to non-browser user agents, so this one page uses a plain browser-style request.
    const res = await fetch(usRestrictions, { headers: { 'user-agent': 'Mozilla/5.0', accept: 'text/html,application/xhtml+xml' } });
    if (!res.ok) throw new Error(`${usRestrictions} -> ${res.status}`);
    const ban = parseCubaFlightBan(await res.text());
    if (ban) features.push(ban);
  } catch (e) {
    console.warn('FAA restrictions page failed:', (e as Error).message);
  }
  return features.sort((a, b) => String(a.properties.kind).localeCompare(String(b.properties.kind)) || String(a.properties.name).localeCompare(String(b.properties.name)));
}
