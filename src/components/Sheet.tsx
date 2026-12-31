import { addDoc, collection, deleteDoc, doc, updateDoc } from 'firebase/firestore';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { db } from '../firebase';
import { CONFLICTS, colorFor, conflictFor, conflictStats, levelOf } from '../lib/conflicts';
import { sameCountry } from '../lib/countries';
import { EVENT_LABEL, VESSEL_LABEL, eventKind, vesselKindOf } from '../lib/kinds';
import { strikeLook } from '../lib/notify';
import { FUEL, accessColor, type Power } from '../lib/power';
import { bestEvent } from '../lib/ranking';
import { EASTERN_TZ, ago, agoText } from '../lib/time';
import { wikiLookup, type Wiki } from '../lib/wiki';
import { isZoneColor } from '../lib/zones';
import type { Ev, Plane, Plant, Vessel, ZoneStyle } from '../types';

export type Sel =
  | { kind: 'country'; title: string; iso: string; names: string[] }
  | { kind: 'conflict'; id: string; other?: string }
  | { kind: 'event'; e: Ev }
  | { kind: 'plane'; p: Plane }
  | { kind: 'vessel'; v: Vessel }
  | { kind: 'plant'; p: Plant }
  | { kind: 'airspace'; props: Record<string, unknown> }
  | { kind: 'zone'; props: Record<string, unknown> };

type Props = {
  sel: Sel;
  events: Ev[];
  power: Power | null;
  zoneStyles: ZoneStyle[];
  canEdit: boolean;
  close: () => void;
  pick: (s: Sel, fly?: { lon: number; lat: number; zoom: number }) => void;
};

function WikiCard({ q }: { q: string }) {
  const [w, setW] = useState<Wiki | null | undefined>();
  useEffect(() => { setW(undefined); wikiLookup(q).then(setW); }, [q]);
  if (w === undefined) return <p className="muted">Loading…</p>;
  if (!w) return <p className="muted">No Wikipedia entry found.</p>;
  return (
    <div className="wiki">
      {w.img && <img src={w.img} alt={w.title} />}
      <h4>{w.title}</h4>
      <p>{w.extract}</p>
      <a href={w.url} target="_blank" rel="noreferrer">Wikipedia ↗</a>
    </div>
  );
}

function Tabs({ names, children }: { names: string[]; children: (tab: string) => ReactNode }) {
  const [picked, setTab] = useState(names[0]);
  const tab = names.includes(picked) ? picked : names[0]; // a different sheet may not have the tab that was open
  return (
    <>
      <div className="stabs">
        {names.map((n) => <button key={n} className={n === tab ? 'on' : ''} onClick={() => setTab(n)}>{n}</button>)}
      </div>
      {children(tab)}
    </>
  );
}

/** Label under a headline. Talk about a strike says "Strike news" to match its missile symbol. */
function typeLabel(e: Ev): string {
  const k = eventKind(e.type, e.power);
  const look = strikeLook(e);
  if (look === 'missile') return EVENT_LABEL.missile;
  if (look === 'explosion' && !['airstrike', 'explosion', 'shelling', 'naval', 'civilians'].includes(k)) return 'Strike';
  return EVENT_LABEL[k];
}

function EventList({ list, pick, limit = 60 }: { list: Ev[]; pick: Props['pick']; limit?: number }) {
  if (!list.length) return <p className="muted">No events in the last 3 days.</p>;
  return (
    <>
      {list.slice(0, limit).map((e) => (
        <article key={e.id} className="row click" onClick={() => pick({ kind: 'event', e }, { lon: e.lon, lat: e.lat, zoom: 7 })}>
          <b>{e.title}</b>
          <small className="muted">{typeLabel(e)} · {e.source} · {ago(e.ts)}</small>
        </article>
      ))}
    </>
  );
}

/** One report only: the most important and up-to-date headline for a place or zone. */
function TopReport({ e, pick }: { e?: Ev; pick: Props['pick'] }) {
  if (!e) return <p className="muted">No reports in the last 3 days.</p>;
  return (
    <article className="row click top-report" onClick={() => pick({ kind: 'event', e }, { lon: e.lon, lat: e.lat, zoom: 7 })}>
      <small className="muted">{typeLabel(e)} · {e.source} · {ago(e.ts)}</small>
      <b>{e.title}</b>
      {e.summary && <p>{e.summary}</p>}
    </article>
  );
}

/** The most important report first, then every other headline from the area below it. */
function AreaReports({ list, pick }: { list: Ev[]; pick: Props['pick'] }) {
  const all = [...list].sort((a, b) => b.ts - a.ts);
  const top = bestEvent(all);
  if (!top) return <p className="muted">No reports in the last 3 days.</p>;
  const rest = all.filter((e) => e.id !== top.id);
  return (
    <>
      <h4 className="sec-title">Most important</h4>
      <TopReport e={top} pick={pick} />
      {rest.length > 0 && (
        <>
          <h4 className="sec-title sub">More headlines <span>({rest.length})</span></h4>
          <EventList list={rest} pick={pick} limit={rest.length} />
        </>
      )}
    </>
  );
}

const Bar = ({ pct, color }: { pct: number; color: string }) => (
  <div className="bar"><i style={{ width: `${Math.max(2, Math.min(100, pct))}%`, background: color }} /></div>
);
const yr = (y?: number) => (y ? <small className="muted">data from {y}</small> : null);
const mw = (n: number) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)} GW` : `${n} MW`);

function PowerTab({ s, power, events, pick }: { s: Extract<Sel, { kind: 'country' }>; power: Power | null; events: Ev[]; pick: Props['pick'] }) {
  const outages = events.filter((e) => e.power && s.names.some((n) => sameCountry(n, e.country)));
  const st = power?.stats[s.iso];
  const plants = (power?.plants ?? []).filter((p) => p.c === s.iso).sort((a, b) => b.m - a.m).slice(0, 8);
  const mix = Object.entries(st?.mix ?? {}).sort((a, b) => b[1] - a[1]);
  return (
    <>
      {outages.length > 0 && (
        <>
          <h4>Outage and grid reports</h4>
          <EventList list={outages} pick={pick} />
        </>
      )}
      {!power && <p className="muted">Loading power data… If this never loads, run the "power" workflow once on GitHub.</p>}
      {power && !st && <p className="muted">No electricity data for this country.</p>}
      {st && (
        <>
          {st.access !== undefined && (
            <div className="stat">
              <span>People with electricity access</span><b>{st.access}%</b>
              <Bar pct={st.access} color={accessColor(st.access)} />{yr(st.yr?.access)}
            </div>
          )}
          {st.kwh !== undefined && <div className="stat"><span>Electricity use per person</span><b>{Math.round(st.kwh).toLocaleString()} kWh/yr</b>{yr(st.yr?.kwh)}</div>}
          {st.loss !== undefined && <div className="stat"><span>Lost in the grid</span><b>{st.loss}%</b>{yr(st.yr?.loss)}</div>}
          {st.mw !== undefined && <div className="stat"><span>Installed capacity (plants in the database)</span><b>{mw(st.mw)}</b></div>}
          {mix.length > 0 && (
            <>
              <h4>Capacity by fuel</h4>
              {mix.map(([f, m]) => (
                <div key={f} className="stat">
                  <span>{FUEL[f]?.[0] ?? f}</span><b>{mw(m)}</b>
                  <Bar pct={(m / (st.mw || 1)) * 100} color={FUEL[f]?.[1] ?? '#adb5bd'} />
                </div>
              ))}
            </>
          )}
        </>
      )}
      {plants.length > 0 && (
        <>
          <h4>Largest plants</h4>
          {plants.map((p) => (
            <article key={p.n + p.x} className="row click" onClick={() => pick({ kind: 'plant', p }, { lon: p.x, lat: p.y, zoom: 8 })}>
              <b><span style={{ color: FUEL[p.f]?.[1] }}>●</span> {p.n}</b>
              <small className="muted">{FUEL[p.f]?.[0] ?? p.f} · {mw(p.m)}</small>
            </article>
          ))}
        </>
      )}
    </>
  );
}

const hex6 = (c: string, fallback: string) => (/^#[0-9a-f]{6}$/i.test(c) ? c : fallback);
const clampNum = (v: unknown, lo: number, hi: number, fallback: number, round = false) => {
  const n = Number(v);
  if (v === undefined || v === null || v === '' || !Number.isFinite(n)) return fallback;
  const x = Math.max(lo, Math.min(hi, n));
  return round ? Math.round(x) : x;
};

/** Zone info plus, for the admin, inline editing of both saved zones and automatic activity zones. */
function ZonePanel({ z, list, zoneStyles, canEdit, pick, close, embedded = false }: { z: Record<string, unknown>; list: Ev[]; zoneStyles: ZoneStyle[]; canEdit: boolean; pick: Props['pick']; close: () => void; embedded?: boolean }) {
  const adminZone = z.admin === true;
  const key = String(z.key ?? '');
  const override = adminZone ? undefined : zoneStyles.find((s) => s.key === key);
  const conflict = adminZone ? undefined : CONFLICTS.find((c) => c.id === key);
  const defaultName = adminZone ? String(z.name ?? 'Zone') : conflict?.name ?? (key || 'Zone');
  const autoColor = colorFor(key || defaultName);
  const [name, setName] = useState(String(z.name ?? defaultName));
  const [color, setColor] = useState(hex6(String(z.color ?? ''), adminZone ? '#ff3b30' : autoColor));
  const [description, setDescription] = useState(String(z.description ?? ''));
  const [opacity, setOpacity] = useState(clampNum(z.opacity, 0, 1, adminZone ? 0.3 : 0.16));
  const [minReports, setMinReports] = useState(clampNum(override?.minReports ?? z.minReports, 1, 20, 3, true));
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const hidden = new Set(['name', 'description', 'color', 'count', 'admin', 'approx', 'key', 'zoneId', 'opacity', 'minReports']);
  const extra = Object.entries(z).filter(([k, v]) => !hidden.has(k) && v !== '' && v !== null);

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) { setMsg('Enter a zone name.'); return; }
    if (!isZoneColor(color)) { setMsg('Pick a valid color.'); return; }
    setBusy(true); setMsg('');
    try {
      const op = clampNum(opacity, 0, 1, adminZone ? 0.3 : 0.16);
      if (adminZone) {
        const zoneId = String(z.zoneId ?? '');
        if (!zoneId) throw new Error('This zone has no saved id. Reload and try again.');
        await updateDoc(doc(db, 'zones', zoneId), { name: cleanName, color, description: description.trim(), opacity: op });
        setMsg('Zone saved.');
      } else {
        const min = clampNum(minReports, 1, 20, 3, true);
        const data = { key, name: cleanName, color, opacity: op, minReports: min };
        if (override) await updateDoc(doc(db, 'zoneStyles', override.id), data);
        else await addDoc(collection(db, 'zoneStyles'), data);
        setMinReports(min);
        setMsg('Zone saved. It still updates automatically from the news.');
      }
      setName(cleanName);
      setEditing(false);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    if (adminZone || !override) return;
    if (!window.confirm('Reset this automatic zone to its default name, color and settings?')) return;
    setBusy(true); setMsg('');
    try {
      await deleteDoc(doc(db, 'zoneStyles', override.id));
      setName(defaultName); setColor(autoColor); setOpacity(0.16); setMinReports(3);
      setMsg('Reset to automatic defaults.');
      setEditing(false);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const zoneId = String(z.zoneId ?? '');
    if (!adminZone || !zoneId) return;
    if (!window.confirm('Delete this zone?')) return;
    setBusy(true); setMsg('');
    try {
      await deleteDoc(doc(db, 'zones', zoneId));
      close();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  };

  return (
    <>
      {!embedded && (
        <>
          <h3><span style={{ color }}>■</span> {name || 'Zone'}</h3>
          {adminZone ? (
            <p className="muted">Control / territory zone</p>
          ) : (
            <p className="muted">{String(z.count)} reports in the last 72 hours · updates automatically</p>
          )}
          {!editing && !!description && <p>{description}</p>}
          {extra.map(([k, v]) => <div key={k} className="stat"><span>{k.replace(/[_-]/g, ' ')}</span><b>{String(v)}</b></div>)}
        </>
      )}
      {canEdit && (
        <div className="zone-edit">
          {!editing ? (
            <>
              <button type="button" onClick={() => { setMsg(''); setEditing(true); }}>Edit zone</button>
              {msg && <p className="accent">{msg}</p>}
            </>
          ) : (
            <form onSubmit={save}>
              <h4>Zone settings</h4>
              <label className="field">Name
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Zone name" required />
              </label>
              <div className="two">
                <label className="field">Color
                  <input type="color" value={color} onChange={(e) => setColor(e.target.value)} />
                </label>
                <label className="field">Fill opacity: {Math.round(opacity * 100)}%
                  <input type="range" min="0" max="0.8" step="0.02" value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} />
                </label>
              </div>
              {adminZone ? (
                <label className="field">Description
                  <textarea rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Shown when the zone is tapped" />
                </label>
              ) : (
                <label className="field">Show this zone from this many reports
                  <input type="number" min="1" max="20" value={minReports} onChange={(e) => setMinReports(Number(e.target.value))} />
                </label>
              )}
              {msg && <p className="accent">{msg}</p>}
              <div className="zone-actions">
                <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save zone'}</button>
                <button type="button" onClick={() => { setEditing(false); setMsg(''); }} disabled={busy}>Cancel</button>
                {!adminZone && override && <button type="button" onClick={reset} disabled={busy}>Reset automatic</button>}
                {adminZone && <button type="button" onClick={remove} disabled={busy}>Delete zone</button>}
              </div>
              <p className="muted small">The outline still follows the news automatically. Your name, color and opacity are kept.</p>
            </form>
          )}
        </div>
      )}
      {!embedded && !adminZone && <AreaReports list={list} pick={pick} />}
    </>
  );
}

export default function Sheet({ sel, events, power, zoneStyles, canEdit, close, pick }: Props) {
  let body: ReactNode;

  if (sel.kind === 'country') {
    const list = events.filter((e) => sel.names.some((n) => sameCountry(n, e.country)));
    body = (
      <>
        <h3>{sel.title}</h3>
        <Tabs names={['Events', 'Power', 'About']}>
          {(t) => t === 'Events' ? <EventList list={list} pick={pick} /> : t === 'Power' ? <PowerTab s={sel} power={power} events={events} pick={pick} /> : <WikiCard q={sel.title} />}
        </Tabs>
      </>
    );
  } else if (sel.kind === 'conflict') {
    const c = CONFLICTS.find((x) => x.id === sel.id);
    const list = events.filter((e) => (sel.other ? e.conflict === sel.other : conflictFor(e)?.id === sel.id));
    const { byId, other } = conflictStats(list);
    const st = sel.other ? other.get(sel.other) : byId.get(sel.id);
    const lvl = levelOf(st?.day ?? 0);
    const key = sel.other ?? sel.id;
    const style = zoneStyles.find((s) => s.key === key);
    const title = style?.name?.trim() || c?.name || sel.other || 'Conflict';
    const zoneColor = style?.color && isZoneColor(style.color) ? style.color : colorFor(key);
    body = (
      <>
        <h3>{title} <span className={`badge ${lvl}`}>{lvl === 'high' ? 'High activity' : lvl === 'active' ? 'Active' : 'Quiet'}</span></h3>
        <p className="muted">{st?.day ?? 0} reports in 24h · {st?.total ?? 0} in 3 days · {st?.major ?? 0} major{c?.region ? ` · ${c.region}` : ''}</p>
        {canEdit && (
          <ZonePanel
            embedded
            z={{ key, name: title, color: zoneColor, opacity: style?.opacity, minReports: style?.minReports, count: st?.total ?? 0, approx: true }}
            list={[]} zoneStyles={zoneStyles} canEdit={canEdit} pick={pick} close={close}
          />
        )}
        <Tabs names={c ? ['Headlines', 'About'] : ['Headlines']}>
          {(t) => t === 'Headlines' ? <AreaReports list={list} pick={pick} /> : <WikiCard q={c!.wiki} />}
        </Tabs>
      </>
    );
  } else if (sel.kind === 'event') {
    const e = sel.e;
    const c = conflictFor(e);
    const conflictName = c ? zoneStyles.find((s) => s.key === c.id)?.name?.trim() || c.name : '';
    body = (
      <>
        <h3>{e.title}</h3>
        <p className="muted">{typeLabel(e)} · {e.country} · {e.source} · {agoText(e.ts)}</p>
        {e.summary && <p>{e.summary}</p>}
        {c && <button onClick={() => pick({ kind: 'conflict', id: c.id }, { lon: c.lon, lat: c.lat, zoom: c.zoom })}>More on {conflictName}</button>}{' '}
        {e.url && <a href={e.url} target="_blank" rel="noreferrer">Source ↗</a>}
      </>
    );
  } else if (sel.kind === 'plane') {
    const p = sel.p;
    const kind = p.desc || p.t;
    body = (
      <>
        <h3>✈ {p.flight || p.hex}</h3>
        <p className="muted">{kind ?? 'Unidentified type'}{p.alt ? ` · ${p.alt.toLocaleString()} ft` : ''}{p.trk ? ` · heading ${p.trk}°` : ''}</p>
        {kind && <WikiCard q={`${kind} aircraft`} />}
      </>
    );
  } else if (sel.kind === 'vessel') {
    const v = sel.v;
    const k = vesselKindOf(v);
    body = (
      <>
        <h3>{v.name || `MMSI ${v.mmsi}`}</h3>
        <p className="muted">{VESSEL_LABEL[k]} · MMSI {v.mmsi}</p>
        {k === 'navy' && v.name && <WikiCard q={v.name} />}
      </>
    );
  } else if (sel.kind === 'plant') {
    const p = sel.p;
    body = (
      <>
        <h3><span style={{ color: FUEL[p.f]?.[1] }}>●</span> {p.n}</h3>
        <p className="muted">{FUEL[p.f]?.[0] ?? p.f} power plant · {mw(p.m)} · {p.c}</p>
        <WikiCard q={`${p.n} power station`} />
      </>
    );
  } else if (sel.kind === 'airspace') {
    const p = sel.props;
    const start = Number(p.start) || 0, end = Number(p.end) || 0;
    const fmt = (t: number) => `${new Date(t).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: EASTERN_TZ })} ET`;
    const kind = String(p.kind ?? '');
    const isBan = kind === 'cuba-ban';
    const isSua = kind.startsWith('sua');
    const subtitle = isBan
      ? 'US flight prohibition · Havana FIR'
      : isSua
        ? `FAA special use airspace · ${String(p.typeLabel ?? 'Restricted area')}`
        : `Temporary flight restriction${p.facility ? ` · ${p.facility}` : ''}`;
    const status = isSua ? 'Scheduled (see times)' : p.active ? 'Active now' : start > Date.now() ? 'Starts later' : 'Ended';
    body = (
      <>
        <h3>{String(p.name ?? 'Airspace restriction')}</h3>
        <p className="muted">{subtitle}</p>
        {!!p.detail && <p>{String(p.detail)}</p>}
        <div className="stat"><span>{isSua ? 'Active' : 'Status'}</span><b>{status}</b></div>
        {!isSua && start > 0 && <div className="stat"><span>Starts</span><b>{fmt(start)}</b></div>}
        {!isSua && end > 0 && <div className="stat"><span>Ends</span><b>{fmt(end)}</b></div>}
        {!!p.notam && <p className="muted">Notice {String(p.notam)}</p>}
        {!!p.url && <a href={String(p.url)} target="_blank" rel="noreferrer">{isSua ? 'Official FAA source ↗' : 'Official FAA notice ↗'}</a>}
      </>
    );
  } else {
    const z = sel.props;
    const list = z.admin ? [] : events.filter((e) => (conflictFor(e)?.id ?? e.conflict) === z.key);
    body = <ZonePanel z={z} list={list} zoneStyles={zoneStyles} canEdit={canEdit} pick={pick} close={close} />;
  }

  return (
    <div className="sheet">
      <button className="x" onClick={close} aria-label="Close">×</button>
      {body}
    </div>
  );
}
