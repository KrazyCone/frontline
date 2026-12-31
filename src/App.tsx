import { onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import { useEffect, useRef, useState } from 'react';
import ErrorBoundary from './components/ErrorBoundary';
import type { Sel } from './components/Sheet';
import { DataProvider, useData } from './data';
import { auth, isAdminEmail, provider } from './firebase';
import { AlertsProvider, useAlerts } from './lib/alerts';
import { PrefsProvider } from './lib/prefs';
import CubaTab from './tabs/Cuba';
import Home from './tabs/Home';
import MapTab, { type MapFocus } from './tabs/MapTab';
import Settings from './tabs/Settings';
import SummaryTab from './tabs/Summary';

const TABS = [
  ['home', 'Home', '⌂'],
  ['summary', 'Daily', '☰'],
  ['map', 'Map', '◎'],
  ['cuba', 'Cuba', '🇨🇺'],
  ['settings', 'Settings', '⚙'],
] as const;

export default function App() {
  return (
    <PrefsProvider>
      <Gate />
    </PrefsProvider>
  );
}

function Gate() {
  const [user, setUser] = useState<User | null | undefined>();
  const [err, setErr] = useState('');
  useEffect(() => onAuthStateChanged(auth, setUser), []);
  if (user === undefined) return <div className="center">Loading…</div>;
  if (!user)
    return (
      <div className="center">
        <img src="/icon.svg" width={72} height={72} alt="" />
        <h1>Frontline</h1>
        <p className="muted">Live global conflict tracking and daily briefings.</p>
        <button className="primary" onClick={() => signInWithPopup(auth, provider).catch((e) => setErr(e.message))}>Sign in with Google</button>
        {err && <p className="accent">{err}</p>}
      </div>
    );
  return (
    <DataProvider>
      <AlertsProvider uid={user.uid}>
        <Shell user={user} />
      </AlertsProvider>
    </DataProvider>
  );
}

/** Read the place from a notification link such as /?ev=abc&lat=23.14&lon=-82.36. */
function pointFromLink(href: string): MapFocus['point'] | null {
  try {
    const u = new URL(href, window.location.origin);
    if (!u.searchParams.has('lat') || !u.searchParams.has('lon')) return null;
    const lat = Number(u.searchParams.get('lat'));
    const lon = Number(u.searchParams.get('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat, lon, id: u.searchParams.get('ev') || undefined };
  } catch {
    return null;
  }
}

function Shell({ user }: { user: User }) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('map');
  // A conflict tapped on Home, or a place from a phone notification: open the map tab and fly there.
  const [focus, setFocus] = useState<MapFocus | null>(null);
  const openLink = (href: string) => {
    const point = pointFromLink(href);
    if (!point) return;
    setFocus((p) => ({ point, n: (p?.n ?? 0) + 1 }));
    setTab('map');
  };
  // A tap on a phone notification opens this page at the report's place. Clear the link after use.
  useEffect(() => {
    openLink(window.location.href);
    if (window.location.search) {
      try { window.history.replaceState(null, '', window.location.pathname + window.location.hash); } catch { /* keep the address */ }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // If the app is already open, the service worker can ask it to open the place without a reload.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const onMessage = (e: MessageEvent) => {
      const d = e.data as { type?: string; url?: string } | null;
      if (d?.type === 'open' && typeof d.url === 'string') openLink(d.url);
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onMessage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const { err } = useData();
  const { alert, ack } = useAlerts();
  const seenAlert = useRef('');
  // A new nuclear alert (or the admin test) opens the map so the mushroom cloud is in view.
  useEffect(() => {
    if (!alert) { seenAlert.current = ''; return; }
    if (seenAlert.current !== alert.id) {
      seenAlert.current = alert.id;
      setTab('map');
    }
  }, [alert]);
  const go = (t: string, sel?: Sel) => {
    if (sel) setFocus((p) => ({ sel, n: (p?.n ?? 0) + 1 }));
    setTab(t as never);
  };

  return (
    <>
      {err && <div className="banner">Data error: {err}</div>}
      {alert && (
        <div className="nuke-alert" role="alertdialog" aria-live="assertive" aria-label={alert.sim ? 'Nuclear alert simulation' : 'Nuclear alert'}>
          <div className="nuke-alert-box">
            <small>☢ {alert.sim ? 'SIMULATION — EXAMPLE ONLY' : 'NUCLEAR ALERT'}</small>
            <b>{alert.title}</b>
            {alert.summary && <p>{alert.summary}</p>}
            <span>{alert.place ? `${alert.place} · ` : ''}{alert.sim ? 'Admin test, not a real report' : 'Press OK to stop the repeated alerts'}</span>
            <button className="nuke-ok" onClick={ack}>OK</button>
          </div>
        </div>
      )}
      <main>
        <section className="tab" hidden={tab !== 'home'}><Home go={go} /></section>
        <section className="tab" hidden={tab !== 'summary'}><SummaryTab /></section>
        <section className="tab map" hidden={tab !== 'map'}><ErrorBoundary label="map"><MapTab active={tab === 'map'} canEdit={isAdminEmail(user.email)} focus={focus} /></ErrorBoundary></section>
        <section className="tab map" hidden={tab !== 'cuba'}><ErrorBoundary label="cuba"><CubaTab active={tab === 'cuba'} /></ErrorBoundary></section>
        <section className="tab" hidden={tab !== 'settings'}><Settings user={user} /></section>
      </main>
      <nav>
        {TABS.map(([id, label, icon]) => (
          <button key={id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}>
            <span>{icon}</span>{label}
          </button>
        ))}
      </nav>
    </>
  );
}
