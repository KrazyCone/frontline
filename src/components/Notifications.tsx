import type { User } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from '../firebase';
import { useAlerts } from '../lib/alerts';
import { DEFAULT_NOTIFY_PREFS, type NotifyPrefs } from '../lib/notify';
import {
  disablePush, enablePush, generateVapidKeys, getPushPublicKey, loadPushState, needsHomeScreen, pushSupported, savePushPrefs, saveVapidKeys,
} from '../lib/push';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Settings for push notifications on this device, plus the three alert switches. */
export default function Notifications({ user }: { user: User }) {
  const [supported, setSupported] = useState(true);
  const [homeScreen, setHomeScreen] = useState(false);
  const [key, setKey] = useState<string | null | undefined>(undefined);
  const [subscribed, setSubscribed] = useState(false);
  const [prefs, setPrefs] = useState<NotifyPrefs>(DEFAULT_NOTIFY_PREFS);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    setSupported(pushSupported());
    setHomeScreen(needsHomeScreen());
    getPushPublicKey().then(setKey);
    loadPushState(user.uid).then((s) => { setSubscribed(s.subscribed); setPrefs(s.prefs); });
  }, [user.uid]);

  const turnOn = async () => {
    setBusy(true); setMsg('');
    try {
      await enablePush(user.uid, prefs);
      setSubscribed(true);
      setMsg('Notifications are on for this device.');
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };

  const turnOff = async () => {
    setBusy(true); setMsg('');
    try {
      await disablePush(user.uid);
      setSubscribed(false);
      setMsg('Notifications are off for this device.');
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };

  const change = async (next: NotifyPrefs) => {
    setPrefs(next);
    try { await savePushPrefs(user.uid, next, subscribed); } catch (e) { setMsg(errText(e)); }
  };

  return (
    <section className="notify-settings">
      <h3>Notifications</h3>
      <p className="muted">Get alerts on this phone when Frontline is closed. On iPhone, add Frontline to your Home Screen first (Share → Add to Home Screen) and open it from there.</p>
      {homeScreen && <p className="accent">On iPhone, notifications work only in the Home Screen app. Tap Share → Add to Home Screen, then open Frontline from there.</p>}
      {!supported && !homeScreen && <p className="accent">This browser cannot show notifications here. Use Chrome on Android, or the Home Screen app on iPhone.</p>}
      {key === null && <p className="accent">Notifications are not set up yet. Ask the admin to make the keys in Settings → Admin.</p>}
      {supported && key && (
        <>
          {!subscribed
            ? <button className="primary" onClick={turnOn} disabled={busy}>{busy ? 'Turning on…' : 'Turn on notifications'}</button>
            : <button onClick={turnOff} disabled={busy}>{busy ? 'Turning off…' : 'Turn off notifications on this device'}</button>}
          <div className="notify-prefs">
            <label><input type="checkbox" checked={prefs.cuba} onChange={(e) => change({ ...prefs, cuba: e.target.checked })} /> New strikes on the US and Cuba</label>
            <label><input type="checkbox" checked={prefs.world} onChange={(e) => change({ ...prefs, world: e.target.checked })} /> New strikes in the rest of the world</label>
            <label><input type="checkbox" checked={prefs.invasion} onChange={(e) => change({ ...prefs, invasion: e.target.checked })} /> Ground invasion of Cuba or the USA</label>
            <p className="muted small">☢ Nuclear alerts are always on for every device with notifications turned on.</p>
          </div>
        </>
      )}
      {msg && <p className="muted">{msg}</p>}
    </section>
  );
}

/** Admin only, once: make the browser push key pair and save it in Firestore for the sender. */
export function PushSetup({ user }: { user: User }) {
  const [exists, setExists] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    getDoc(doc(db, 'config', 'push'))
      .then((s) => setExists(!!s.data()?.privateKey))
      .catch(() => setExists(false));
  }, []);

  const create = async () => {
    if (!user.email) return;
    setBusy(true); setMsg('');
    try {
      const keys = await generateVapidKeys();
      await saveVapidKeys(keys.publicKey, keys.privateKey, user.email);
      setExists(true);
      setMsg('Notification keys created. Now every phone can turn on notifications in Settings.');
    } catch (e) { setMsg(errText(e)); } finally { setBusy(false); }
  };

  return (
    <div className="admin-push">
      <h4>Notification keys</h4>
      <p className="muted">One-time setup. It makes the key that lets the free server send phone notifications. No paid service is needed.</p>
      {exists === null ? <p className="muted">Checking…</p> : exists
        ? <p className="muted">Notification keys are ready.</p>
        : <button className="primary" onClick={create} disabled={busy}>{busy ? 'Creating…' : 'Create notification keys'}</button>}
      {msg && <p className="accent">{msg}</p>}
    </div>
  );
}

/** Admin only, this device only: start a fake nuclear alert 20 seconds after the button is pressed. */
export function NukeSim() {
  const { simulate, simCountdown } = useAlerts();
  return (
    <div className="admin-nuke">
      <h4>Simulate a nuclear alert</h4>
      <p className="muted">
        Admin device only. 20 seconds after you press the button, this device gets an example alert: Russia launched a nuclear strike on New York City.
        It sends 3 notifications, then 1 every 30 seconds until you press OK, and shows the mushroom cloud on the map. No other phone gets it.
        It still arrives if you close Frontline: the free server checks every few seconds while it is awake, so a closed-app test can come up to a minute or two late.
        Turn on notifications above to see the notifications.
      </p>
      <button className="nuke-sim-btn" onClick={simulate} disabled={simCountdown !== null}>
        {simCountdown !== null ? `Starts in ${simCountdown}s…` : 'Simulate nuclear alert'}
      </button>
    </div>
  );
}
