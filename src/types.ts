export type Ev = {
  id: string;
  title: string;
  summary?: string;
  lat: number;
  lon: number;
  country: string;
  /** Empty for pure power/outage reports that aren't conflict-related. */
  conflict: string;
  type: string;
  severity: 1 | 2 | 3;
  source: string;
  url?: string;
  ts: number;
  /** True when the report is about a blackout or damage to electricity infrastructure. */
  power?: boolean;
};
/** One frozen strike on Cuba. It is saved once and kept until expiresAt, 3 days after it was first reported. */
export type Strike = {
  id: string;
  cell: string;
  severity: 1 | 2 | 3;
  best: Ev;
  reports: number;
  firstTs: number;
  expiresAt: number;
};
/** One time-window estimate from the two-hour AI ground-invasion risk check. p is 0-100. */
export type RiskHorizon = { p: number; why: string };
/** Likelihood that a US ground invasion of Cuba starts in the next 12 hours, 24 hours or 3 days. */
export type InvasionRisk = {
  ts: number;
  h12: RiskHorizon;
  h24: RiskHorizon;
  h72: RiskHorizon;
  signals: string[];
  sources: { title: string; url: string }[];
  /** False only when the web search failed and the estimate used live data alone. */
  web: boolean;
  model?: string;
};
/** A nuclear strike report that shows the full-screen alert and the mushroom cloud. `sim` is the admin-only test. */
export type NuclearAlert = {
  id: string;
  kind: 'nuclear';
  ts: number;
  title: string;
  summary?: string;
  place?: string;
  country?: string;
  lat: number;
  lon: number;
  source?: string;
  url?: string;
  sim?: boolean;
};
export type Plane = { hex: string; flight?: string; t?: string; desc?: string; lat: number; lon: number; alt?: number; trk?: number };
export type Vessel = { mmsi: number; name: string; lat: number; lon: number; navy: boolean; hdg?: number; kind?: string };
export type Quote = { sym: string; label: string; group: string; price: number; pct: number };
export type Word = { word: string; count: number };
export type Summary = { ts: number; overall: string; conflicts: { name: string; text: string }[] };
/** One FAA temporary flight restriction or the Cuba flight ban, stored as a GeoJSON feature. */
export type AirspaceNotice = Feature;
export type Zone = { id: string; name: string; color: string; geojson: string; description?: string; opacity?: number };
/** Admin changes to an automatic activity zone. `key` is a conflict id or a conflict name from the news. */
export type ZoneStyle = { id: string; key: string; name?: string; color?: string; opacity?: number; minReports?: number };
/**
 * Electricity facts for one country. access/kwh/loss come from the World Bank (yr = the year each value is from);
 * mw/mix are installed megawatts (total and per fuel group) summed from the plant database.
 */
export type PowerStat = { access?: number; kwh?: number; loss?: number; yr?: Record<string, number>; mw?: number; mix?: Record<string, number> };
/** One power plant: name, lon, lat, megawatts, fuel group, ISO3 country. */
export type Plant = { n: string; x: number; y: number; m: number; f: string; c: string };
// Minimal GeoJSON shape so we don't depend on @types/geojson.
export type Feature = { type: 'Feature'; properties: Record<string, unknown>; geometry: unknown };
export type FC = { type: 'FeatureCollection'; features: Feature[] };
