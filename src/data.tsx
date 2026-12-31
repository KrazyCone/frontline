import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from './firebase';
import { STRIKE_HOURS, normalizeExpiryHours } from './lib/cuba';
import { refineEventPlacement, refineStrikePlacement } from './lib/place';
import type { AirspaceNotice, Ev, InvasionRisk, Plane, Quote, Strike, Summary, Vessel, Word, Zone, ZoneStyle } from './types';

type Data = {
  events: Ev[]; vessels: Vessel[]; planes: Plane[]; quotes: Quote[]; words: Word[]; zones: Zone[]; zoneStyles: ZoneStyle[]; airspace: AirspaceNotice[]; strikes: Strike[];
  invasion?: InvasionRisk; latest?: Summary; /** Hours a news dot and strike headline stay before expiring (admin setting). */ expiryHours: number; /** True after the first event list arrives, so a link can wait for it. */ eventsLoaded: boolean; err: string;
};
const Ctx = createContext<Data>(null as never);
export const useData = () => useContext(Ctx);

/** One set of live Firestore listeners shared by every tab. */
export function DataProvider({ children }: { children: ReactNode }) {
  const [d, setD] = useState<Data>({ events: [], vessels: [], planes: [], quotes: [], words: [], zones: [], zoneStyles: [], airspace: [], strikes: [], expiryHours: STRIKE_HOURS, eventsLoaded: false, err: '' });
  const set = (p: Partial<Data>) => setD((x) => ({ ...x, ...p }));
  // Name the failing source so a permissions or index problem is easy to pin down.
  const fail = (name: string) => (e: Error) => { console.error(`Firestore ${name}:`, e); set({ err: `${name}: ${e.message}` }); };

  useEffect(() => {
    const offs = [
      onSnapshot(doc(db, 'vessels', 'latest'), (s) => set({ vessels: s.data()?.items ?? [] }), fail('vessels')),
      onSnapshot(doc(db, 'planes', 'latest'), (s) => set({ planes: s.data()?.items ?? [] }), fail('planes')),
      onSnapshot(doc(db, 'markets', 'latest'), (s) => set({ quotes: s.data()?.items ?? [] }), fail('markets')),
      onSnapshot(doc(db, 'markets', 'keywords'), (s) => set({ words: s.data()?.items ?? [] }), fail('keywords')),
      onSnapshot(collection(db, 'zones'), (s) => set({ zones: s.docs.map((x) => ({ id: x.id, ...x.data() }) as Zone) }), fail('zones')),
      onSnapshot(collection(db, 'zoneStyles'), (s) => set({ zoneStyles: s.docs.map((x) => ({ id: x.id, ...x.data() }) as ZoneStyle) }), fail('zoneStyles')),
      onSnapshot(doc(db, 'airspace', 'latest'), (s) => set({ airspace: (s.data()?.features ?? []) as AirspaceNotice[] }), fail('airspace')),
      onSnapshot(doc(db, 'strikes', 'latest'), (s) => set({ strikes: ((s.data()?.items ?? []) as Strike[]).map(refineStrikePlacement) }), fail('strikes')),
      onSnapshot(doc(db, 'invasion', 'latest'), (s) => set({ invasion: s.data() as InvasionRisk | undefined }), fail('invasion')),
      onSnapshot(doc(db, 'config', 'app'), (s) => set({ expiryHours: normalizeExpiryHours(s.data()?.hours) }), fail('config')),
      onSnapshot(query(collection(db, 'summaries'), orderBy('ts', 'desc'), limit(1)),
        (s) => set({ latest: s.docs[0]?.data() as Summary | undefined }), fail('summaries')),
    ];
    return () => offs.forEach((f) => f());
  }, []);

  // The events window follows the expiry setting, so dots can stay longer when the admin asks for it.
  const hours = d.expiryHours;
  useEffect(() => {
    const since = Date.now() - Math.max(hours, 24) * 36e5;
    return onSnapshot(query(collection(db, 'events'), where('ts', '>', since), orderBy('ts', 'desc'), limit(800)),
      (s) => set({ events: s.docs.map((x) => refineEventPlacement({ id: x.id, ...x.data() } as Ev)), eventsLoaded: true }), fail('events'));
  }, [hours]); // eslint-disable-line react-hooks/exhaustive-deps

  return <Ctx.Provider value={d}>{children}</Ctx.Provider>;
}
