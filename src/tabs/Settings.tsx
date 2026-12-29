import { addDoc, collection, deleteDoc, doc, setDoc } from 'firebase/firestore';
import { signOut, type User } from 'firebase/auth';
import { useEffect, useState, type FormEvent } from 'react';
import Notifications, { NukeSim, PushSetup } from '../components/Notifications';
import { useData } from '../data';
import { auth, db, isAdminEmail } from '../firebase';
import { MAX_EXPIRY_HOURS, MIN_EXPIRY_HOURS, expiryLabel, normalizeExpiryHours } from '../lib/cuba';
import { usePrefs } from '../lib/prefs';

export default function Settings({ user }: { user: User }) {
  const { pref, setPref } = usePrefs();
  return (
    <>
      <h2>Settings</h2>
      <Notifications user={user} />
      {isAdminEmail(user.email) && <Admin user={user} />}
      <label className="field">Theme
        <select value={pref} onChange={(e) => setPref(e.target.value as never)}>
          <option value="auto">Automatic (match device)</option>
          <option value="dark">Dark</option>
          <option value="light">Light</option>
        </select>
      </label>
      <p className="muted">Signed in as {user.email}</p>
      <button onClick={() => signOut(auth)}>Sign out</button>
    </>
  );
}

const num = (s: FormDataEntryValue | null) => Number(s);

/** Admin control for how long news dots and strike headlines stay before they expire. */
function ExpiryForm() {
  const { expiryHours } = useData();
  const [hours, setHours] = useState(String(expiryHours));
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => setHours(String(expiryHours)), [expiryHours]);

  const save = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const n = normalizeExpiryHours(hours);
    setBusy(true); setMsg('');
    try {
      await setDoc(doc(db, 'config', 'app'), { hours: n, ts: Date.now() }, { merge: true });
      setHours(String(n));
      setMsg(`Saved. Dots and strike headlines now expire after ${expiryLabel(n)}.`);
    } catch (err) {
      setMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={save}>
      <h4>How long dots stay</h4>
      <p className="muted">Each news dot and strike headline stays on the map until it expires. New reports of the same strike do not replace it. The current setting is {expiryLabel(expiryHours)} ({expiryHours} hours).</p>
      <label className="field">Expire after (hours)
        <input type="number" min={MIN_EXPIRY_HOURS} max={MAX_EXPIRY_HOURS} step="1" value={hours} onChange={(e) => setHours(e.target.value)} required />
      </label>
      <div className="zone-actions expiry-presets">
        {[24, 72, 168].map((h) => <button key={h} type="button" onClick={() => setHours(String(h))}>{expiryLabel(h)}</button>)}
      </div>
      <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save expiry'}</button>
      {msg && <p className="accent">{msg}</p>}
    </form>
  );
}

function Admin({ user }: { user: User }) {
  const { zones } = useData();
  const [msg, setMsg] = useState('');

  const addEvent = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const lat = num(f.get('lat')), lon = num(f.get('lon'));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return setMsg('Latitude/longitude look wrong.');
    try {
      await addDoc(collection(db, 'events'), {
        title: f.get('title'), summary: f.get('summary'), country: f.get('country'), conflict: f.get('conflict'),
        lat, lon, severity: num(f.get('severity')), type: 'manual', source: 'manual', ts: Date.now(),
      });
      e.currentTarget.reset();
      setMsg('Event posted.');
    } catch (err) { setMsg(String(err)); }
  };

  const addZone = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    try {
      JSON.parse(String(f.get('geojson')));
      await addDoc(collection(db, 'zones'), { name: f.get('name'), color: f.get('color'), description: f.get('description') ?? '', geojson: f.get('geojson') });
      e.currentTarget.reset();
      setMsg('Zone added.');
    } catch (err) { setMsg(`Zone not saved: ${err}`); }
  };

  return (
    <section className="admin">
      <h3>Admin</h3>
      <p className="muted">To edit a zone: open the Map, tap the zone, then tap <b>Edit zone</b>. Automatic zones keep updating from the news. You can rename them, recolor them, change fill opacity and the report threshold, or reset them to automatic defaults.</p>
      {msg && <p className="accent">{msg}</p>}
      <ExpiryForm />
      <NukeSim />
      <PushSetup user={user} />
      <form onSubmit={addEvent}>
        <h4>Post an event</h4>
        <input name="title" placeholder="Headline" required />
        <input name="summary" placeholder="One-line summary" />
        <input name="country" placeholder="Country (e.g. Ukraine)" required />
        <input name="conflict" placeholder="Conflict (e.g. Russia-Ukraine war)" required />
        <div className="two"><input name="lat" placeholder="Latitude" required /><input name="lon" placeholder="Longitude" required /></div>
        <select name="severity" defaultValue="2"><option value="1">Minor</option><option value="2">Notable</option><option value="3">Major</option></select>
        <button>Post</button>
      </form>
      <form onSubmit={addZone}>
        <h4>Add / override a territory zone</h4>
        <input name="name" placeholder="Zone name" required />
        <input name="description" placeholder="Description (optional; shown when the zone is tapped)" />
        <input name="color" type="color" defaultValue="#ff3b30" />
        <textarea name="geojson" rows={4} placeholder='GeoJSON Polygon, e.g. {"type":"Polygon","coordinates":[[[30,48],[31,48],[31,49],[30,48]]]}' required />
        <button>Add zone</button>
      </form>
      {zones.map((z) => (
        <div key={z.id} className="row quote">
          <span style={{ color: z.color }}>■ {z.name}</span>
          <button onClick={() => deleteDoc(doc(db, 'zones', z.id))}>Delete</button>
        </div>
      ))}
    </section>
  );
}
