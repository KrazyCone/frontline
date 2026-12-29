import { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';
import { DEFAULT_NOTIFY_PREFS, type NotifyPrefs, type PushPayload } from './notify';

/** Browser push helpers: turn notifications on for this device, save the settings, and show local alerts. */
const DEVICE_KEY = 'pushDevice';
const PREFS_KEY = 'notifyPrefs';

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** iPhone and iPad only allow web push when the app is opened from the Home Screen. */
export function needsHomeScreen(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
  return ios && !standalone;
}

export function deviceId(): string {
  try {
    let id = localStorage.getItem(DEVICE_KEY);
    if (!id) {
      id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      localStorage.setItem(DEVICE_KEY, id);
    }
    return id;
  } catch {
    return Math.random().toString(36).slice(2);
  }
}

export const pushDocId = (uid: string) => `${uid}__${deviceId()}`;

export function urlBase64ToUint8Array(s: string): Uint8Array {
  const pad = '='.repeat((4 - (s.length % 4)) % 4);
  const b64 = (s + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Make a new VAPID key pair in the browser (admin only). Public key = raw P-256 point, private key = scalar. */
export async function generateVapidKeys(): Promise<{ publicKey: string; privateKey: string }> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const publicKey = b64url(await crypto.subtle.exportKey('raw', pair.publicKey));
  const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
  if (!jwk.d) throw new Error('Could not export the key pair.');
  return { publicKey, privateKey: jwk.d };
}

export async function getPushPublicKey(): Promise<string | null> {
  try {
    const s = await getDoc(doc(db, 'config', 'pushPublic'));
    return (s.data()?.key as string) || null;
  } catch {
    return null;
  }
}

export async function saveVapidKeys(publicKey: string, privateKey: string, email: string): Promise<void> {
  await setDoc(doc(db, 'config', 'push'), { publicKey, privateKey, subject: `mailto:${email}`, ts: Date.now() });
  await setDoc(doc(db, 'config', 'pushPublic'), { key: publicKey, ts: Date.now() });
}

const savedPrefs = (): NotifyPrefs => {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || 'null') as Partial<NotifyPrefs> | null;
    return { ...DEFAULT_NOTIFY_PREFS, ...(p ?? {}) };
  } catch {
    return DEFAULT_NOTIFY_PREFS;
  }
};

/** Current push state for this device: subscribed + saved settings. */
export async function loadPushState(uid: string): Promise<{ subscribed: boolean; prefs: NotifyPrefs }> {
  let prefs = savedPrefs();
  try {
    const snap = await getDoc(doc(db, 'pushSubs', pushDocId(uid)));
    if (snap.exists()) prefs = { ...DEFAULT_NOTIFY_PREFS, ...((snap.data().prefs ?? {}) as Partial<NotifyPrefs>) };
  } catch { /* offline, or the new rules are not deployed yet */ }
  let subscribed = false;
  if (pushSupported() && Notification.permission === 'granted') {
    try {
      const reg = await navigator.serviceWorker.ready;
      subscribed = !!(await reg.pushManager.getSubscription());
    } catch { /* ignore */ }
  }
  return { subscribed, prefs };
}

export async function enablePush(uid: string, prefs: NotifyPrefs): Promise<void> {
  if (!pushSupported()) throw new Error('This browser cannot show notifications. On iPhone, add Frontline to your Home Screen first.');
  if (Notification.permission === 'denied') throw new Error('Notifications are blocked. Allow them for Frontline in your phone settings.');
  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications were not allowed.');
  const key = await getPushPublicKey();
  if (!key) throw new Error('Notifications are not set up yet. Ask the admin to make the keys in Settings → Admin.');
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    const existing = sub.options.applicationServerKey ? b64url(sub.options.applicationServerKey) : '';
    if (existing && existing !== key) {
      await sub.unsubscribe();
      sub = null;
    }
  }
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(key) as BufferSource });
  const j = sub.toJSON();
  await setDoc(doc(db, 'pushSubs', pushDocId(uid)), {
    uid,
    endpoint: j.endpoint,
    keys: { p256dh: j.keys?.p256dh ?? '', auth: j.keys?.auth ?? '' },
    prefs,
    ua: navigator.userAgent.slice(0, 160),
    ts: Date.now(),
  });
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
}

export async function savePushPrefs(uid: string, prefs: NotifyPrefs, subscribed: boolean): Promise<void> {
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
  if (!subscribed) return;
  await updateDoc(doc(db, 'pushSubs', pushDocId(uid)), { prefs });
}

export async function disablePush(uid: string): Promise<void> {
  try {
    if (pushSupported()) {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
      reg.active?.postMessage({ type: 'close-all' });
    }
  } catch { /* ignore */ }
  try { await deleteDoc(doc(db, 'pushSubs', pushDocId(uid))); } catch { /* ignore */ }
}

/** Show a notification right away from this page (used by the admin simulation on this device). */
export async function showLocalNotification(payload: PushPayload, tagSuffix = ''): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    await reg.showNotification(payload.title, {
      body: payload.body,
      tag: `${payload.tag}-${tagSuffix}`,
      renotify: true,
      icon: '/icon-192.png',
      badge: '/icon-192.png',
      vibrate: payload.kind === 'nuclear' ? [260, 110, 260, 110, 520] : [140],
      requireInteraction: payload.kind === 'nuclear',
      data: { url: payload.url ?? '/', alertId: payload.alertId ?? '', kind: payload.kind ?? '' },
    } as unknown as NotificationOptions);
    return true;
  } catch {
    return false;
  }
}
