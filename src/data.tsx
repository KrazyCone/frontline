import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db } from './firebase';
import type { AirspaceNotice, Ev, InvasionRisk, Plane, Quote, Strike, Summary, Vessel, Word, Zone, ZoneStyle } from './types';

type Data = {
  events: Ev[]; vessels: Vessel[]; planes: Plane[]; quotes: Quote[]; words: Word[]; zones: Zone[]; zoneStyles: ZoneStyle[]; airspace: AirspaceNotice[]; strikes: Strike[];
  invasion?: InvasionRisk; latest?: Summary; err: string;
};
const Ctx = createContext<Data>(null as never);
export const useData = () => useContext(Ctx);

/** One set of live Firestore listeners shared by every tab. */
export function DataProvider({ children }: { children: ReactNode }) {
  const [d, setD] = useState<Data>({ events: [], vessels: [], planes: [], quotes: [], words: [], zones: [], zoneStyles: [], airspace: [], strikes: [], err: '' });
  useEffect(() => {
    const set = (p: Partial<Data>) => setD((x) => ({ ...x, ...p }));
    // Name the failing source so a permissions or index problem is easy to pin down.
    const err = (name: string) => (e: Error) => { console.error(`Firestore ${name}:`, e); set({ err: `${name}: ${e.message}` }); };
    const since = Date.now() - 3 * 864e5;
    const offs = [
      onSnapshot(query(collection(db, 'events'), where('ts', '>', since), orderBy('ts', 'desc'), limit(800)),
        (s) => set({ events: s.docs.map((x) => ({ id: x.id, ...x.data() }) as Ev) }), err('events')),
      onSnapshot(doc(db, 'vessels', 'latest'), (s) => set({ vessels: s.data()?.items ?? [] }), err('vessels')),
      onSnapshot(doc(db, 'planes', 'latest'), (s) => set({ planes: s.data()?.items ?? [] }), err('planes')),
      onSnapshot(doc(db, 'markets', 'latest'), (s) => set({ quotes: s.data()?.items ?? [] }), err('markets')),
      onSnapshot(doc(db, 'markets', 'keywords'), (s) => set({ words: s.data()?.items ?? [] }), err('keywords')),
      onSnapshot(collection(db, 'zones'), (s) => set({ zones: s.docs.map((x) => ({ id: x.id, ...x.data() }) as Zone) }), err('zones')),
      onSnapshot(collection(db, 'zoneStyles'), (s) => set({ zoneStyles: s.docs.map((x) => ({ id: x.id, ...x.data() }) as ZoneStyle) }), err('zoneStyles')),
      onSnapshot(doc(db, 'airspace', 'latest'), (s) => set({ airspace: (s.data()?.features ?? []) as AirspaceNotice[] }), err('airspace')),
      onSnapshot(doc(db, 'strikes', 'latest'), (s) => set({ strikes: (s.data()?.items ?? []) as Strike[] }), err('strikes')),
      onSnapshot(doc(db, 'invasion', 'latest'), (s) => set({ invasion: s.data() as InvasionRisk | undefined }), err('invasion')),
      onSnapshot(query(collection(db, 'summaries'), orderBy('ts', 'desc'), limit(1)),
        (s) => set({ latest: s.docs[0]?.data() as Summary | undefined }), err('summaries')),
    ];
    return () => offs.forEach((f) => f());
  }, []);
  return <Ctx.Provider value={d}>{children}</Ctx.Provider>;
}
