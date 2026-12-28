import * as maplibregl from 'maplibre-gl';
// MapLibre 6 needs its worker as a separate file. Vite bundles it and gives us the URL.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { useEffect, useMemo, useRef, useState } from 'react';
import Sheet, { type Sel } from '../components/Sheet';
import { useData } from '../data';
import { conflictFor } from '../lib/conflicts';
import { AMERICAS_BOUNDS, CUBA_HOME_BOUNDS, checkedEt, cubaLanding, inAmericas, isCubaEvent } from '../lib/cuba';
import { addIcons } from '../lib/icons';
import { RISK_LABEL, horizonLabel, nextHorizon, riskLevel, type Horizon } from '../lib/invasion';
import { eventKind, planeKind, planeRank, shortType, vesselKindOf } from '../lib/kinds';
import { usePrefs } from '../lib/prefs';
import { bestEvent, bestPerDot } from '../lib/ranking';
import { agoText } from '../lib/time';

maplibregl.setWorkerUrl(workerUrl);

const STYLES = {
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
};
const EMPTY = { type: 'FeatureCollection', features: [] };
const GROUPS: Record<string, string[]> = {
  Events: ['cuba-ev-glow', 'cuba-events'],
  'Military aircraft': ['cuba-planes', 'cuba-plane-labels'],
  Vessels: ['cuba-vessels'],
  'Restricted airspace': ['cuba-airspace-fill', 'cuba-airspace-line', 'cuba-airspace-labels'],
};
const DEFAULT_ON = new Set(Object.keys(GROUPS));
const CLICKABLE = ['cuba-events', 'cuba-planes', 'cuba-vessels', 'cuba-airspace-fill'];
const sevColor = ['match', ['get', 'severity'], 3, '#ff453a', 2, '#ff9f0a', '#ffd60a'] as never;
const airspaceColor = ['match', ['get', 'kind'], 'cuba-ban', '#ff453a', 'sua-restricted', '#ff6b6b', 'sua-military', '#4dabf7', '#ffb703'] as never;

const pt = (lon: number, lat: number, properties: object) => ({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [lon, lat] } });
const fc = (features: unknown[]) => ({ type: 'FeatureCollection', features });

/** Small strike logo: an explosion with a missile above it. */
function StrikeIcon() {
  return (
    <span className="strike-icon" aria-hidden="true">
      <svg viewBox="0 0 20 22" width="16" height="18" focusable="false">
        <path d="M10 .8c1.4 1.6 2 3.5 1.8 5.6l-.2 2.1H8.4l-.2-2.1C8 4.3 8.6 2.4 10 .8Z" fill="currentColor" />
        <path d="M8.3 6.2 6.2 8.5l2.2-.4M11.7 6.2l2.1 2.3-2.2-.4" fill="currentColor" />
        <path d="m10 9.6 1.2 1.8 2-.8-.6 2.1 2.1.7-1.7 1.4.7 2-2.2-.4-.9 2-.9-2-2.2.4.7-2-1.7-1.4 2.1-.7-.6-2.1 2 .8Z" fill="currentColor" />
      </svg>
    </span>
  );
}

function setup(m: maplibregl.Map) {
  addIcons(m);
  // Shaded areas go under the basemap's labels; icons go on top of everything.
  const before = m.getStyle().layers.find((l) => l.type === 'symbol')?.id;
  for (const id of ['cuba-airspace', 'cuba-events', 'cuba-planes', 'cuba-vessels']) m.addSource(id, { type: 'geojson', data: EMPTY as never });

  m.addLayer({ id: 'cuba-airspace-fill', type: 'fill', source: 'cuba-airspace', paint: { 'fill-color': airspaceColor, 'fill-opacity': ['match', ['get', 'kind'], 'cuba-ban', 0.18, 'sua-restricted', 0.15, 'sua-military', 0.1, 0.1] as never } }, before);
  m.addLayer({ id: 'cuba-airspace-line', type: 'line', source: 'cuba-airspace', paint: { 'line-color': airspaceColor, 'line-width': ['match', ['get', 'kind'], 'cuba-ban', 2, 'sua-restricted', 1.6, 1.3] as never, 'line-opacity': 0.9, 'line-dasharray': [2, 1.6] } }, before);
  const font = m.getStyle().layers.map((l) => (l as { layout?: Record<string, unknown> }).layout?.['text-font']).find(Boolean);
  if (font) {
    m.addLayer({
      id: 'cuba-airspace-labels', type: 'symbol', source: 'cuba-airspace', minzoom: 4,
      layout: {
        'text-field': ['get', 'label'], 'text-font': font as never, 'text-size': 9.5, 'text-offset': [0, 0.4], 'text-optional': true,
        'symbol-sort-key': ['match', ['get', 'kind'], 'cuba-ban', 0, 'tfr', 1, 2] as never,
      },
      paint: { 'text-color': '#fff3cd', 'text-halo-color': 'rgba(0,0,0,.85)', 'text-halo-width': 1.3 },
    }, before);
  }

  const size = ['interpolate', ['linear'], ['zoom'], 2, 0.55, 6, 0.82, 10, 1.1] as never;
  m.addLayer({ id: 'cuba-ev-glow', type: 'circle', source: 'cuba-events', paint: { 'circle-radius': 15, 'circle-color': sevColor, 'circle-blur': 0.9, 'circle-opacity': 0.3 } });
  m.addLayer({
    id: 'cuba-vessels', type: 'symbol', source: 'cuba-vessels',
    layout: { 'icon-image': ['concat', 'ship-', ['get', 'kind']], 'icon-rotate': ['get', 'hdg'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-size': size },
  });
  m.addLayer({
    id: 'cuba-planes', type: 'symbol', source: 'cuba-planes',
    layout: { 'icon-image': ['get', 'kind'], 'icon-rotate': ['get', 'trk'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-size': size },
  });
  if (font) {
    m.addLayer({
      id: 'cuba-plane-labels', type: 'symbol', source: 'cuba-planes', minzoom: 4.5,
      layout: { 'text-field': ['concat', ['get', 'label'], '\n', ['get', 'ty']], 'text-font': font as never, 'text-size': 10, 'text-anchor': 'left', 'text-justify': 'left', 'text-offset': [1.2, 0], 'text-ignore-placement': true, 'text-optional': true },
      paint: { 'text-color': '#e8f9ff', 'text-halo-color': 'rgba(0,0,0,.85)', 'text-halo-width': 1.3 },
    });
  }
  m.addLayer({
    id: 'cuba-events', type: 'symbol', source: 'cuba-events',
    layout: { 'icon-image': ['concat', 'ev-', ['get', 'kind'], '-', ['to-string', ['get', 'severity']]], 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-size': size, 'symbol-sort-key': ['get', 'rank'] },
  });
}

export default function CubaTab({ active }: { active: boolean }) {
  const { events, planes, vessels, airspace, zoneStyles, strikes: savedStrikes, invasion } = useData();
  const { theme } = usePrefs();
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | undefined>(undefined);
  const firstTheme = useRef(true);
  const [vis, setVis] = useState<Record<string, boolean>>(() => Object.fromEntries(Object.keys(GROUPS).map((k) => [k, DEFAULT_ON.has(k)])));
  const [sel, setSel] = useState<Sel | null>(null);
  const [horizon, setHorizon] = useState<Horizon>(12);
  const [now, setNow] = useState(() => Date.now());
  const live = useRef({ events, planes, vessels, airspace, theme, vis });
  live.current = { events, planes, vessels, airspace, theme, vis };

  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  // Saved strikes are frozen when first recorded, so they stay the same until their 3-day expiry.
  const strikes = useMemo(() => savedStrikes.filter((s) => s.expiresAt > now).sort((a, b) => b.firstTs - a.firstTs), [savedStrikes, now]);
  const landing = useMemo(() => cubaLanding(events), [events]);
  const checked = useMemo(() => checkedEt(), [events]);
  const riskKey = horizon === 12 ? 'h12' : horizon === 24 ? 'h24' : 'h72';
  const risk = invasion?.[riskKey];
  const riskLvl = risk ? riskLevel(risk.p) : null;
  const next = nextHorizon(horizon);
  const sources = (invasion?.sources ?? []).filter((s) => /^https?:\/\//i.test(s.url));
  const signals = invasion?.signals ?? [];

  const pick = (s: Sel | null, fly?: { lon: number; lat: number; zoom: number }) => {
    setSel(s);
    if (fly && map.current) map.current.flyTo({ center: [fly.lon, fly.lat], zoom: Math.max(map.current.getZoom(), fly.zoom), essential: true });
  };

  const push = () => {
    const m = map.current;
    if (!m || !m.getSource('cuba-events')) return;
    const L = live.current;
    const nowMs = Date.now();
    const set = (id: string, data: unknown) => (m.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(data as never);

    const evs = L.events.filter((e) => nowMs - e.ts < 72 * 36e5 && isCubaEvent(e) && inAmericas(e.lon, e.lat));
    const dots = bestPerDot(evs, (e) => conflictFor(e)?.id ?? e.conflict, nowMs);
    set('cuba-events', fc(dots.map((e) => pt(e.lon, e.lat, { id: e.id, severity: e.severity, kind: eventKind(e.type, e.power), rank: e.severity * 1e13 + e.ts }))));
    set('cuba-planes', fc(L.planes.filter((p) => inAmericas(p.lon, p.lat)).map((p) => pt(p.lon, p.lat, {
      id: p.hex, kind: planeKind(p), trk: p.trk ?? 0, rank: planeRank(p), label: p.flight?.trim() || p.t || p.hex, ty: shortType(p),
    }))));
    set('cuba-vessels', fc(L.vessels.filter((v) => inAmericas(v.lon, v.lat)).map((v) => pt(v.lon, v.lat, { id: v.mmsi, kind: vesselKindOf(v), hdg: v.hdg ?? 0 }))));
    set('cuba-airspace', { type: 'FeatureCollection', features: L.airspace });
  };

  const applyVis = () => {
    const m = map.current;
    if (!m) return;
    const v = live.current.vis;
    for (const [g, layers] of Object.entries(GROUPS)) for (const l of layers) if (m.getLayer(l)) m.setLayoutProperty(l, 'visibility', v[g] ? 'visible' : 'none');
  };

  useEffect(() => {
    if (!active || map.current || !box.current) return;
    const m = new maplibregl.Map({
      container: box.current, style: STYLES[live.current.theme], center: [-80.4, 24.6], zoom: 4.7,
      maxBounds: AMERICAS_BOUNDS, renderWorldCopies: false, minZoom: 2, maxZoom: 11, attributionControl: { compact: true },
    });
    map.current = m;
    m.fitBounds(CUBA_HOME_BOUNDS, { padding: 16, duration: 0 });
    m.on('style.load', () => { setup(m); push(); applyVis(); });
    m.on('error', (e: { error?: unknown }) => console.warn('cuba map:', e.error ?? e));
    m.on('mousemove', (e: maplibregl.MapMouseEvent) => {
      const layers = CLICKABLE.filter((l) => m.getLayer(l));
      m.getCanvas().style.cursor = layers.length && m.queryRenderedFeatures(e.point, { layers }).length ? 'pointer' : '';
    });
    m.on('click', (e: maplibregl.MapMouseEvent) => {
      const L = live.current;
      const qa = (layers: string[]) => m.queryRenderedFeatures(e.point, { layers: layers.filter((l) => m.getLayer(l)) });
      const evHits = qa(['cuba-events']);
      if (evHits.length) {
        const ids = new Set(evHits.map((f) => String((f.properties as Record<string, unknown>).id)));
        const best = bestEvent(L.events.filter((x) => ids.has(x.id)));
        if (best) return pick({ kind: 'event', e: best });
      }
      const hit = qa(['cuba-planes', 'cuba-vessels', 'cuba-airspace-fill'])[0];
      if (hit) {
        const p = hit.properties as Record<string, unknown>;
        const id = String(p.id);
        if (hit.layer.id === 'cuba-planes') { const x = L.planes.find((v) => v.hex === id); if (x) return pick({ kind: 'plane', p: x }); }
        if (hit.layer.id === 'cuba-vessels') { const x = L.vessels.find((v) => String(v.mmsi) === id); if (x) return pick({ kind: 'vessel', v: x }); }
        if (hit.layer.id === 'cuba-airspace-fill') return pick({ kind: 'airspace', props: p });
      }
      pick(null);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  useEffect(() => () => { map.current?.remove(); map.current = undefined; }, []);
  useEffect(() => {
    if (firstTheme.current) { firstTheme.current = false; return; }
    map.current?.setStyle(STYLES[theme], { diff: false });
  }, [theme]);
  useEffect(() => { if (active) setTimeout(() => map.current?.resize(), 0); }, [active]);
  useEffect(() => { push(); applyVis(); }, [events, planes, vessels, airspace]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { applyVis(); }, [vis]); // eslint-disable-line react-hooks/exhaustive-deps

  const resetView = () => {
    setSel(null);
    map.current?.fitBounds(CUBA_HOME_BOUNDS, { padding: 16, duration: 800 });
  };

  const secs = Math.min(90, Math.max(24, strikes.length * 12));
  return (
    <div className="cuba-wrap">
      {landing ? (
        <button type="button" className="cuba-banner danger" onClick={() => pick({ kind: 'event', e: landing }, { lon: landing.lon, lat: landing.lat, zoom: 7 })}>
          <div>
            <b>US landing in Cuba reported</b>
            <small>{checked} · from Frontline headlines</small>
          </div>
          <span className="go">View report ›</span>
        </button>
      ) : (
        <div className="cuba-banner ok" role="status">
          <div>
            <b>No US landing in Cuba reported</b>
            <small>{checked} · from Frontline headlines</small>
          </div>
        </div>
      )}

      {invasion && risk && riskLvl && (
        <div className="risk-box">
          <button
            type="button"
            className={`risk-card ${riskLvl}`}
            onClick={() => setHorizon(next)}
            aria-label={`US ground invasion risk of Cuba: ${risk.p} percent in the next ${horizonLabel(horizon)}. Tap to switch to ${horizonLabel(next)}.`}
          >
            <div className="risk-head">
              <span>US ground invasion risk</span>
              <em>Next {horizonLabel(horizon)}</em>
            </div>
            <div className="risk-main">
              <b>{risk.p}%</b>
              <span>{RISK_LABEL[riskLvl]}</span>
              <small>Tap for {horizonLabel(next)} ›</small>
            </div>
            <div className="risk-progress" aria-hidden="true"><i style={{ width: `${risk.p}%` }} /></div>
            <p className="risk-why">{risk.why}</p>
            <small className="risk-meta">
              {invasion.web === false ? 'AI estimate · web search unavailable' : 'AI web scan'} · updated {agoText(invasion.ts)}
              {sources.length ? ` · ${sources.length} sources` : ''}
            </small>
          </button>
          {(signals.length > 0 || sources.length > 0) && (
            <details className="risk-more">
              <summary>What the AI looked at</summary>
              {signals.length > 0 && <ul>{signals.map((s, i) => <li key={i}>{s}</li>)}</ul>}
              {sources.length > 0 && (
                <div className="risk-sources">
                  {sources.map((s, i) => <a key={i} href={s.url} target="_blank" rel="noreferrer">{s.title} ↗</a>)}
                </div>
              )}
            </details>
          )}
        </div>
      )}

      {strikes.length > 0 && (
        <div className="strike-ticker" aria-label="Recent strikes on Cuba">
          <div className="strike-track" style={{ animationDuration: `${secs}s` }}>
            {[0, 1].map((copy) => (
              <div key={copy} className="strike-group" aria-hidden={copy === 1}>
                {strikes.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    tabIndex={copy === 1 ? -1 : 0}
                    className={`strike-bar ${s.severity >= 3 ? 'red' : 'yellow'}`}
                    onClick={() => pick({ kind: 'event', e: s.best }, { lon: s.best.lon, lat: s.best.lat, zoom: 7 })}
                  >
                    <StrikeIcon />
                    <b>{s.severity >= 3 ? 'MAJOR STRIKE' : 'STRIKE'}</b>
                    <span>{s.best.title}</span>
                    <em>{s.reports > 1 ? `${s.reports} reports · ` : ''}{agoText(s.firstTs)}</em>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="cuba-map">
        <div ref={box} className="mapbox" />
        <button type="button" className="cuba-reset" onClick={resetView}>⟲ Reset view</button>
        <details className="layers cuba-layers">
          <summary>Layers</summary>
          {Object.keys(GROUPS).map((g) => (
            <label key={g}>
              <input type="checkbox" checked={vis[g]} onChange={() => setVis({ ...vis, [g]: !vis[g] })} /> {g}
            </label>
          ))}
          <small className="muted">{planes.length} aircraft · {vessels.length} vessels · {airspace.length} airspace areas</small>
          <small><a href="https://cubasitrep.com" target="_blank" rel="noreferrer">Layout based on Cuba Sitrep ↗</a></small>
        </details>
        {!sel && <button type="button" className="cuba-news-btn" onClick={() => pick({ kind: 'conflict', id: 'cuba' })}>☰ Cuba headlines</button>}
        {sel && <Sheet sel={sel} events={events} power={null} zoneStyles={zoneStyles} canEdit={false} close={() => setSel(null)} pick={pick} />}
      </div>
    </div>
  );
}
