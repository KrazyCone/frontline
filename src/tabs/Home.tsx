import { useMemo } from 'react';
import type { Sel } from '../components/Sheet';
import { useData } from '../data';
import { conflictFor } from '../lib/conflicts';
import { ago } from '../lib/time';

export default function Home({ go }: { go: (t: string, sel?: Sel) => void }) {
  const { events, latest, zoneStyles } = useData();
  const conflicts = useMemo(() => {
    const now = Date.now();
    const m = new Map<string, { id: string; name: string; sel: Sel; total: number; day: number }>();
    for (const e of events) {
      if (!e.conflict) continue; // pure power/outage reports aren't conflicts
      const c = conflictFor(e);
      const id = c ? c.id : e.conflict;
      const sel: Sel = c ? { kind: 'conflict', id: c.id } : { kind: 'conflict', id, other: id };
      const x = m.get(id) ?? { id, name: c?.name ?? id, sel, total: 0, day: 0 };
      x.total++;
      if (now - e.ts < 864e5) x.day++;
      m.set(id, x);
    }
    const label = (x: { id: string; name: string }) => zoneStyles.find((s) => s.key === x.id)?.name?.trim() || x.name;
    return [...m.values()].map((x) => ({ ...x, name: label(x) })).sort((a, b) => b.day - a.day || b.total - a.total).slice(0, 12);
  }, [events, zoneStyles]);

  return (
    <>
      <h2>Home</h2>
      {latest && (
        <button className="card summary-card" onClick={() => go('summary')}>
          <small className="muted">Latest daily summary</small>
          <p>{latest.overall.split('\n\n')[0]}</p>
          <small className="accent">Read full briefing →</small>
        </button>
      )}

      <h3>Active conflicts</h3>
      {conflicts.length === 0 && <p className="muted">No events yet. Once the background fetcher runs, conflicts appear here (see README).</p>}
      <div className="chips">
        {conflicts.map((c) => (
          <button key={c.id} className="card chip" onClick={() => go('map', c.sel)} title="Open on the map">
            <b>{c.name}</b>
            <span className={`badge ${c.day >= 10 ? 'high' : c.day >= 3 ? 'mid' : ''}`}>{c.day >= 10 ? 'High' : c.day >= 3 ? 'Active' : 'Low'}</span>
            <small className="muted">{c.day} today · {c.total} in 3d</small>
          </button>
        ))}
      </div>
      {conflicts.length > 0 && <p className="muted">Tap a conflict to fly to it on the map and see its most important report.</p>}

      <h3>Top headlines</h3>
      {events.slice(0, 15).map((e) => (
        <article key={e.id} className="row">
          <a href={e.url} target="_blank" rel="noreferrer"><b>{e.title}</b></a>
          <small className="muted">{e.country} · {e.source} · {ago(e.ts)}</small>
        </article>
      ))}
    </>
  );
}
