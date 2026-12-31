import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCubaFlightBan, parseSuaFeatures, parseTfrDetail } from '../scripts/airspace';
import { CUBA_SUA_FALLBACK } from '../scripts/cuba-sua';
import { mixByCountry, parseCsv, readPlants } from '../scripts/csv';
import { POWER_RE, isEnglish, parseBsky, vesselKind } from '../scripts/util';
import { CONFLICTS, conflictFor, conflictStats, levelOf } from '../src/lib/conflicts';
import { normCountry } from '../src/lib/countries';
import { cubaLanding, cubaStrikes, dotsWithFrozenStrikes, expiryLabel, mergeStrikes, normalizeExpiryHours, strikeExpiry } from '../src/lib/cuba';
import { placementFix, refineEventPlacement, refineStrikePlacement } from '../src/lib/place';
import { HORIZONS, RISK_LABEL, cleanWebItems, describeRegion, horizonLabel, isRiskDue, nextHorizon, normalizeRisk, parseRiskJson, riskLevel, summarizeKeyWest } from '../src/lib/invasion';
import { eventKind, planeKind, planeRank, shortType, vesselKindOf } from '../src/lib/kinds';
import { bestEvent, bestPerDot } from '../src/lib/ranking';
import { tensionIndex, tensionLevel, tensionSeries } from '../src/lib/tension';
import { activityZones, adminZones, clusters, hull, smooth } from '../src/lib/zones';
import type { Ev } from '../src/types';

const ev = (n: number, lat = 48.5, lon = 37.5, ts = Date.now(), o: Partial<Ev> = {}): Ev => ({
  id: `e${n}`, title: `t${n}`, lat, lon, country: 'Ukraine', conflict: 'Russia-Ukraine war', type: 'battle', severity: 2, source: 'x', ts, ...o,
});

test('bluesky feed becomes news items, skipping reposts, short posts and bad rows', () => {
  const post = (text: string, extra = {}) => ({
    post: { uri: 'at://did:plc:abc/app.bsky.feed.post/3kxyz', author: { handle: 'apnews.com' }, record: { text, createdAt: '2026-11-05T12:00:00Z' } },
    ...extra,
  });
  const items = parseBsky({
    feed: [post('Missile strike hits   Kyiv\nresidential block'), post('Repost of something long enough', { reason: {} }), post('short'), {}],
  });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, 'Missile strike hits Kyiv residential block');
  assert.equal(items[0].url, 'https://bsky.app/profile/apnews.com/post/3kxyz');
  assert.equal(items[0].ts, Date.parse('2026-11-05T12:00:00Z'));
  assert.equal(items[0].source, '@apnews.com on Bluesky');
  assert.deepEqual(parseBsky(undefined), []);
});

test('hull keeps outer points only and smoothing rounds it', () => {
  const h = hull([[0, 0], [4, 0], [4, 4], [0, 4], [2, 2], [1, 1]]);
  assert.equal(h.length, 4);
  assert.equal(smooth(h, 2).length, 16);
});

test('clusters link events through neighbours and keep distant ones apart', () => {
  // ~111 km between neighbours, so A-B and B-C link but C is ~222 km from A; D is on another continent.
  const g = clusters([ev(1, 48, 37), ev(2, 49, 37), ev(3, 50, 37), ev(4, 10, 100)], 150);
  assert.deepEqual(g.map((x) => x.length).sort(), [1, 3]);
});

test('a zone is one closed ring per cluster of 3+', () => {
  const now = Date.now();
  const z = activityZones([ev(1), ev(2, 48.7, 37.6), ev(3, 48.6, 37.9), ev(4, 55, 60), ev(5, 55.1, 60.1)], now);
  assert.equal(z.features.length, 1);
  const ring = (z.features[0].geometry as any).coordinates[0];
  assert.deepEqual(ring[0], ring[ring.length - 1]);
});

test('country names normalise across spellings', () => {
  assert.equal(normCountry('Dem. Rep. Congo'), normCountry('Democratic Republic of the Congo'));
  assert.equal(normCountry('S. Sudan'), normCountry('South Sudan'));
  assert.equal(normCountry('Russian Federation'), 'russia');
  assert.notEqual(normCountry('Sudan'), normCountry('South Sudan'));
});

test('events map to the right listed conflict', () => {
  const f = (country: string, title = 'x', conflict = '') => conflictFor({ country, title, conflict })?.id;
  assert.equal(f('Ukraine', 'x', 'Russia-Ukraine war'), 'ukraine');
  assert.equal(f('Gaza Strip', 'Strike on Gaza City', 'Gaza war'), 'israel-palestine');
  assert.equal(f('South Sudan'), 'south-sudan');
  assert.equal(f('Sudan', 'x', 'Sudan civil war'), 'sudan');
  assert.equal(f('Democratic Republic of Congo', 'x', 'M23 offensive'), 'drc');
  assert.equal(f('Cuba', 'US strikes on Havana', 'US-Cuba conflict'), 'cuba');
  assert.equal(f('United States', 'US strikes Cuba', 'US-Cuba strikes'), 'cuba');
  assert.equal(f('Atlantis'), undefined);
  assert.equal(new Set(CONFLICTS.map((c) => c.id)).size, CONFLICTS.length);
});

test('conflict stats count 24h activity, ignore power-only reports, keep unlisted conflicts', () => {
  const now = Date.now();
  const { byId, other } = conflictStats(
    [ev(1, 48.5, 37.5, now), ev(2, 48.5, 37.5, now - 2 * 864e5, { severity: 3 }), ev(3, 48.5, 37.5, now, { conflict: '', power: true }), ev(4, 1, 1, now, { country: 'Atlantis', conflict: 'Atlantis war' })],
    now,
  );
  const u = byId.get('ukraine')!;
  assert.deepEqual([u.day, u.total, u.major], [1, 2, 1]);
  assert.equal(other.get('Atlantis war')!.total, 1);
  assert.deepEqual([levelOf(10), levelOf(3), levelOf(2)], ['high', 'active', 'low']);
});

test('power headlines are recognised', () => {
  assert.ok(POWER_RE.test('Millions without power after grid failure'));
  assert.ok(POWER_RE.test('Russian strike hits power plant near Kyiv'));
  assert.ok(POWER_RE.test('Nationwide blackout hits Cuba'));
  assert.ok(!POWER_RE.test('Prime minister wins power struggle'));
});

test('csv parser handles quotes, commas, escaped quotes and CRLF', () => {
  assert.deepEqual(parseCsv('a,b\r\n"x, y","say ""hi"""\n'), [['a', 'b'], ['x, y', 'say "hi"']]);
});

test('plant csv is read by column name and grouped by country and fuel', () => {
  const csv = '﻿country,name,capacity_mw,latitude,longitude,primary_fuel\nUKR,Zaporizhia,5700,47.51,34.58,Nuclear\nUKR,Kyiv CHP,500,50.4,30.6,Gas\nUKR,Bad,x,1,2,Coal\nUSA,Solar farm,150,35,-117,Solar\n';
  const p = readPlants(csv);
  assert.equal(p.length, 3);
  assert.deepEqual(p[0], { n: 'Zaporizhia', x: 34.58, y: 47.51, m: 5700, f: 'nuclear', c: 'UKR' });
  assert.deepEqual(mixByCountry(p).UKR, { mw: 6200, mix: { nuclear: 5700, gas: 500 } });
  assert.throws(() => readPlants('country,name\nUKR,x'), /capacity_mw/);
});

test('admin zones use the saved doc name, description and colour and keep extra fields', () => {
  const fc = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { name: 'Donbas', description: 'Contested front', fill: '#00ff00', controlled_by: 'Russia', nested: { a: 1 } }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } },
      { type: 'Feature', properties: { stroke: 'not a colour!' }, geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] } },
    ],
  };
  const [a, b] = adminZones([{ id: 'z', name: 'Fallback', color: '#ff0000', description: 'Doc text', opacity: 0.5, geojson: JSON.stringify(fc) }]);
  const pa = a.properties as Record<string, unknown>, pb = b.properties as Record<string, unknown>;
  assert.deepEqual([pa.name, pa.description, pa.color, pa.zoneId, pa.controlled_by, pa.admin, pa.opacity], ['Fallback', 'Doc text', '#ff0000', 'z', 'Russia', true, 0.5]);
  assert.equal('nested' in pa, false);
  assert.deepEqual([pb.name, pb.description, pb.color, pb.opacity], ['Fallback', 'Doc text', '#ff0000', 0.5]);
});

test('automatic zones accept admin name, colour, opacity and minimum report overrides', () => {
  const now = Date.now();
  const one = ev(1);
  const key = () => ({ key: 'ukraine', name: 'Eastern front', color: '#00ff88', opacity: 0.4, minReports: 1 });
  const z = activityZones([one], now, key);
  assert.equal(z.features.length, 1);
  const p = z.features[0].properties as Record<string, unknown>;
  assert.deepEqual([p.key, p.name, p.color, p.opacity, p.minReports, p.count], ['ukraine', 'Eastern front', '#00ff88', 0.4, 1, 1]);
  assert.equal(activityZones([one], now).features.length, 0);
  assert.equal(activityZones([one], now, () => ({ key: 'ukraine', name: 'x', color: '#fff', minReports: 5 })).features.length, 0);
});

test('icons: event, aircraft and vessel kinds', () => {
  assert.equal(eventKind('airstrike'), 'airstrike');
  assert.equal(eventKind('explosions/remote violence'), 'explosion');
  assert.equal(eventKind('battles'), 'battle');
  assert.equal(eventKind('violence against civilians'), 'civilians');
  assert.equal(eventKind('battle', true), 'power');
  assert.equal(eventKind(undefined), 'other');
  assert.equal(planeKind({ t: 'H60', desc: 'Sikorsky UH-60 Black Hawk' }), 'helo');
  assert.equal(planeKind({ t: 'C17', desc: 'Boeing C-17 Globemaster III' }), 'plane');
  assert.equal(vesselKindOf({ kind: 'tanker' }), 'tanker');
  assert.equal(vesselKindOf({ navy: true }), 'navy');
  assert.equal(vesselKindOf({ kind: 'bogus' }), 'other');
});

test('AIS ship types group into vessel kinds', () => {
  assert.deepEqual([70, 75, 80, 84, 60, 30, 31, 36, 35, 99].map((t) => vesselKind(t)), ['cargo', 'cargo', 'tanker', 'tanker', 'passenger', 'fishing', 'tug', 'sail', 'navy', 'other']);
  assert.equal(vesselKind(undefined, 'USS Gerald R. Ford'), 'navy');
  assert.equal(vesselKind(undefined, 'MSC ANNA'), 'other');
});

test('only English headlines pass', () => {
  assert.ok(isEnglish('Missile strike hits residential block in Kyiv'));
  assert.ok(isEnglish('Gaza ceasefire'));
  assert.ok(!isEnglish('Ataque con misiles deja diez muertos en Kiev'));
  assert.ok(!isEnglish('Frappes russes sur Kharkiv, plusieurs blessés'));
  assert.ok(!isEnglish('Russland greift Kiew mit Raketen an'));
  assert.ok(!isEnglish('Удар по Харькову: есть погибшие'));
  assert.ok(!isEnglish('غارة جوية على غزة'));
  assert.ok(!isEnglish('12345 !!!'));
});

test('bluesky posts tagged with another language are skipped', () => {
  const post = (langs?: string[]) => ({ post: { uri: 'at://d/app.bsky.feed.post/k1', author: { handle: 'x.com' }, record: { text: 'A long enough post about something', createdAt: '2026-11-05T12:00:00Z', langs } } });
  assert.equal(parseBsky({ feed: [post(['en']), post(['es']), post(undefined), post(['en', 'es'])] }).length, 3);
});

test('tension index rises with severity and the number of conflicts, not the number of reports', () => {
  const now = Date.now();
  const mk = (n: number, sev: 1 | 2 | 3, ageH: number, o: Partial<Ev> = {}) => Array.from({ length: n }, (_, i) => ev(i, 48.5, 37.5, now - ageH * 36e5, { severity: sev, ...o }));
  assert.equal(tensionIndex([], now), 0);
  const quiet = tensionIndex(mk(10, 1, 1), now), busy = tensionIndex(mk(10, 3, 1), now);
  assert.ok(busy > quiet && busy < 100);
  assert.equal(tensionIndex(mk(10, 3, 30), now), 0); // older than 24h
  assert.equal(tensionIndex(mk(10, 3, 1, { conflict: '', power: true }), now), 0);
  // 30 reports about the same fighting still count as one conflict, the same as one report.
  assert.equal(tensionIndex(mk(1, 2, 1), now), 2);
  assert.equal(tensionIndex(mk(30, 2, 1), now), 2);
  // A second conflict adds points.
  const sudan = mk(1, 2, 1, { conflict: 'Sudan civil war', country: 'Sudan', lat: 15.5, lon: 30 });
  assert.ok(tensionIndex([...mk(1, 2, 1), ...sudan], now) > tensionIndex(mk(1, 2, 1), now));
  // More separate major sites inside one conflict add a little more, up to a cap: 3 + 1.5 = 4.5 of 80 -> 6.
  const sites = [0, 1, 2, 3, 4].map((i) => ev(i, 48.5 + i * 0.5, 37.5, now - 36e5, { severity: 3 }));
  assert.equal(tensionIndex(sites, now), 6);
});

test('tension index is 0 at world peace and 100 only at an all-out world war', () => {
  const now = Date.now();
  // 20 conflicts, each with major escalation at 4 separate sites = 90 points, past the world-war mark of 80.
  const wars = Array.from({ length: 20 }, (_, c) =>
    Array.from({ length: 4 }, (_, s) => ev(c * 10 + s, 10, 20, now - 36e5, { conflict: `World war front ${c}`, country: `Land ${c}`, severity: 3, lat: 10 + c + s, lon: 20 + s })),
  ).flat();
  assert.equal(tensionIndex(wars, now), 100);
  assert.equal(tensionIndex(wars.slice(0, 4), now), 6); // one conflict alone stays low
});

test('tension series is oldest-first with 17 points and sees an earlier spike', () => {
  const now = Date.now();
  const spike = Array.from({ length: 40 }, (_, i) => ev(i, 48.5, 37.5, now - 40 * 36e5, { severity: 3, conflict: `Spike war ${i}`, country: 'Atlantis' }));
  const s = tensionSeries(spike, now);
  assert.equal(s.length, 17);
  assert.ok(s[3] > 0 && s[0] === 0 && s[16] === 0); // the spike enters the 24h window at -40h and ages out by now
  assert.deepEqual([tensionLevel(10), tensionLevel(30), tensionLevel(50), tensionLevel(70), tensionLevel(90)], ['Calm', 'Elevated', 'High', 'Severe', 'Critical']);
});

test('the most notable aircraft is ranked first', () => {
  assert.ok(planeRank({ desc: 'Boeing E-3 Sentry', flight: 'SENTRY1' }) > planeRank({ desc: 'Boeing C-17 Globemaster III', flight: 'RCH123' }));
  assert.ok(planeRank({ desc: 'Boeing C-17 Globemaster III' }) > planeRank({ desc: 'Cessna 172' }));
  assert.ok(planeRank({ flight: 'ABC1' }) > planeRank({}));
});

test('aircraft type is shortened for the map label', () => {
  assert.equal(shortType({ desc: 'Boeing C-17 Globemaster III', t: 'C17' }), 'C-17');
  assert.equal(shortType({ desc: 'Sikorsky UH-60 Black Hawk', t: 'H60' }), 'UH-60');
  assert.equal(shortType({ desc: 'BOEING 737-800', t: 'B738' }), 'B738');
  assert.equal(shortType({}), '');
});

test('the best report mixes importance and freshness', () => {
  const now = Date.parse('2026-12-28T18:00:00Z');
  const make = (id: string, severity: 1 | 2 | 3, ageH: number) => ev(0, 0, 0, now - ageH * 36e5, { id, severity });
  const oldMajor = make('old3', 3, 60), freshNotable = make('fresh2', 2, 1), recentMajor = make('recent3', 3, 6), freshMinor = make('fresh1', 1, 0);
  assert.equal(bestEvent([make('oldest', 3, 70), make('newer', 3, 2)], now)?.id, 'newer');
  assert.equal(bestEvent([oldMajor, freshNotable], now)?.id, 'fresh2');
  assert.equal(bestEvent([recentMajor, freshNotable], now)?.id, 'recent3');
  assert.equal(bestEvent([recentMajor, freshMinor], now)?.id, 'recent3');
});

test('reports on the same dot keep one best report', () => {
  const now = Date.parse('2026-12-28T18:00:00Z');
  const key = (e: Ev) => e.conflict;
  const oldMajor = ev(1, 23.1136, -82.3666, now - 60 * 36e5, { severity: 3, conflict: 'US-Cuba conflict' });
  const newMajor = ev(2, 23.11, -82.37, now - 2 * 36e5, { severity: 3, conflict: 'US-Cuba conflict' });
  const freshMinor = ev(3, 23.114, -82.367, now, { severity: 1, conflict: 'US-Cuba conflict' });
  const otherConflict = ev(4, 23.11, -82.37, now, { severity: 3, conflict: 'Russia-Ukraine war' });
  const farAway = ev(5, 23.6, -82.4, now, { severity: 3, conflict: 'US-Cuba conflict' });
  const port = ev(6, 23.1383, -82.3556, now, { severity: 2, conflict: 'US-Cuba conflict' });
  const kept = bestPerDot([oldMajor, newMajor, freshMinor, otherConflict, farAway, port], key, now);
  assert.deepEqual(kept.map((e) => e.id).sort(), ['e2', 'e4', 'e5', 'e6']);
});

test('Cuba strikes merge copies at one place and split red from yellow', () => {
  const now = Date.parse('2026-12-28T18:00:00Z');
  const cuba = { country: 'Cuba', conflict: 'US-Cuba conflict' };
  const havana = (n: number, o: Partial<Ev>) => ev(n, 23.1136, -82.3666, now - 2 * 36e5, { ...cuba, type: 'airstrike', ...o });
  const items = [
    havana(1, { title: 'US strikes Havana port', severity: 2, ts: now - 6 * 36e5 }),
    havana(2, { title: 'US airstrike hits Havana shipyard', severity: 3, ts: now - 2 * 36e5 }),
    havana(3, { title: 'Explosions heard in Havana', type: 'explosion', severity: 1, ts: now - 36e5 }),
    ev(4, 20.02, -75.83, now - 3 * 36e5, { ...cuba, title: 'Explosion reported near Guantanamo', type: 'explosion', severity: 2 }),
    ev(5, 21.5, -77.9, now - 4 * 36e5, { ...cuba, title: 'US could strike Cuba, officials say', severity: 3 }),
    ev(6, 25.76, -80.19, now - 36e5, { conflict: 'US-Cuba conflict', country: 'United States', title: 'Cubans in Miami celebrate US strikes on Cuba', severity: 3 }),
    havana(7, { title: 'Old strike report', severity: 3, ts: now - 80 * 36e5 }),
  ];
  const groups = cubaStrikes(items, now);
  assert.equal(groups.length, 2);
  const havanaStrike = groups.find((g) => g.best.id === 'e2')!;
  const guantanamoStrike = groups.find((g) => g.best.id === 'e4')!;
  assert.equal(havanaStrike.severity, 3);
  assert.equal(havanaStrike.reports, 3);
  assert.equal(guantanamoStrike.severity, 2);
});

test('Cuba strikes stay fixed for 3 days and ignore later copies and false alarms', () => {
  const t0 = Date.parse('2026-12-28T07:00:00Z');
  const cuba = { country: 'Cuba', conflict: 'US-Cuba conflict' };
  const rep = (id: string, title: string, ts: number, severity: 1 | 2 | 3, type = 'airstrike') =>
    ev(0, 23.1136, -82.3666, ts, { ...cuba, id, title, severity, type });
  const first = [
    rep('a', 'US strikes Havana port', t0, 2),
    rep('b', 'US airstrikes hit Havana shipyard', t0 + 36e5, 3),
    rep('c', 'Explosions heard in Havana', t0 + 2 * 36e5, 1, 'explosion'),
  ];
  const initial = cubaStrikes(first, t0 + 3 * 36e5);
  assert.equal(initial.length, 1);
  assert.equal(initial[0].severity, 3);
  assert.equal(initial[0].reports, 3);
  assert.equal(initial[0].best.id, 'b');
  assert.equal(initial[0].expiresAt, t0 + 72 * 36e5);

  // A new copy of the same strike does not change the saved bar.
  const copy = mergeStrikes(initial, [rep('d', 'Dozens of explosions heard in Havana', t0 + 8 * 36e5, 1, 'explosion')], t0 + 8 * 36e5);
  assert.equal(copy.added, 0);
  assert.deepEqual(copy.items, initial);

  // It stays until 72 hours after the first report, then expires.
  assert.equal(mergeStrikes(initial, [], initial[0].expiresAt - 6e4).items.length, 1);
  assert.equal(mergeStrikes(initial, [], initial[0].expiresAt + 6e4).items.length, 0);

  // A later report of the same strike at the same place does not add a bar or replace the frozen one.
  const later = mergeStrikes(initial, [rep('e', 'US launches new strikes on Havana', t0 + 25 * 36e5, 3)], t0 + 25 * 36e5);
  assert.equal(later.added, 0);
  assert.equal(later.items.length, 1);
  assert.equal(later.items[0].best.id, 'b');
  assert.equal(later.items[0].reports, 3);
  // A strike at a different place gets its own bar.
  const elsewhereEv = ev(0, 20.02, -75.83, t0 + 25 * 36e5, { ...cuba, id: 'g', title: 'US strikes Guantanamo', severity: 3, type: 'airstrike' });
  const elsewhere = mergeStrikes(initial, [elsewhereEv], t0 + 25 * 36e5);
  assert.equal(elsewhere.added, 1);
  assert.equal(elsewhere.items.length, 2);

  // Reactions, quotes, plans and general "situation on the ground" stories are not strikes.
  const bad = [
    rep('fam', 'U.S. military families living on the naval base at Guantanamo Bay, Cuba, have been told to avoid trips following U.S. strikes in Havana', t0, 2, 'other'),
    rep('quote', "Cuban President says any attack by the U.S. would be unjustifiable", t0, 3, 'airstrike'),
    rep('sit', 'US strikes on Cuba: The situation on the ground', t0, 2, 'airstrike'),
    rep('just', 'Trump gives shifting justifications for Cuba strikes', t0, 3, 'airstrike'),
    rep('concern', "UK expresses 'concern' over US strike on Cuba without condemning Trump's actions", t0, 3, 'airstrike'),
    rep('possible', 'Trump says more strikes on Cuba are possible', t0, 3, 'airstrike'),
  ];
  assert.equal(cubaStrikes(bad, t0 + 3 * 36e5).length, 0);
});

test('the landing banner only flips for an actual ground landing report', () => {
  const now = Date.parse('2026-12-28T18:00:00Z');
  const cuba = { country: 'Cuba', conflict: 'US-Cuba conflict', lat: 23.1136, lon: -82.3666, ts: now };
  const report = (id: string, title: string) => ev(0, 23.1136, -82.3666, now, { ...cuba, id, title });
  const others = [
    report('no', 'No US landing in Cuba reported'),
    report('plan', 'Pentagon weighs landing in Cuba'),
    report('drill', 'US Marines land in Cuba for drills'),
    report('guant', 'US confirms sea and landing drills near Guantanamo, Cuba'),
    report('situation', 'US strikes on Cuba: The situation on the ground'),
    report('situation2', 'US airstrikes on Cuba: what we know about the situation on the ground'),
    report('quote', 'Cuban president says any US attack would be unjustifiable'),
    report('could', 'Trump says US troops could land in Cuba'),
    report('gtmo', 'US troops on the ground at Guantanamo Bay remain on alert'),
    report('urge', 'A war is not the answer: Trump urged not to invade Cuba'),
    report('question', 'Did US troops land in Cuba?'),
    report('history', "The U.S. military, using F-35 fighter jets, launched a precision strike against Cuba. It's the most direct military confrontation with Cuba since the failed Bay of Pigs invasion 65 years ago."),
  ];
  assert.equal(cubaLanding(others, now), undefined);
  for (const [id, title] of [
    ['land', 'US Marines land in Cuba, officials say'],
    ['ground', 'US troops are on the ground in Cuba'],
    ['invasion', 'US launches ground invasion of Cuba'],
    ['invade', 'US troops invade Cuba'],
  ]) {
    assert.equal(cubaLanding([...others, report(id, title)], now)?.id, id, title);
  }
});

test('FAA special use airspace merges altitude bands into one area', () => {
  const gj = {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { NAME: 'W-174B', TYPE_CODE: 'W', LOWER_VAL: '0', LOWER_UOM: 'FT', UPPER_VAL: '700', UPPER_UOM: 'FL', TIMESOFUSE: 'INTERMITTENT, 0700 - 2300 EASTERN TIME, DAILY' }, geometry: { type: 'Polygon', coordinates: [[[-82.5, 25.2], [-82.0, 25.2], [-82.0, 25.8], [-82.5, 25.2]]] } },
      { type: 'Feature', properties: { NAME: 'W-174B', TYPE_CODE: 'W', LOWER_VAL: '18000', LOWER_UOM: 'FT', UPPER_VAL: '70000', UPPER_UOM: 'FT', TIMESOFUSE: 'INTERMITTENT, 0700 - 2300 EASTERN TIME, DAILY' }, geometry: { type: 'Polygon', coordinates: [[[-82.5, 25.2], [-82.0, 25.2], [-82.0, 25.8], [-82.5, 25.2]]] } },
      { type: 'Feature', properties: { NAME: 'R-2916', TYPE_CODE: 'R', LOWER_VAL: '0', LOWER_UOM: 'FT', UPPER_VAL: '14000', UPPER_UOM: 'FT', TIMESOFUSE: 'CONTINUOUS' }, geometry: { type: 'Polygon', coordinates: [[[-81.51, 24.67], [-81.5, 24.67], [-81.5, 24.73], [-81.51, 24.67]]] } },
    ],
  };
  const fs = parseSuaFeatures(gj);
  assert.equal(fs.length, 2);
  const w = fs.find((f) => f.properties.label === 'W-174B')!;
  assert.equal(w.properties.kind, 'sua-military');
  assert.equal(w.properties.name, 'Warning area W-174B');
  assert.match(String(w.properties.detail), /surface–700 ft/);
  assert.match(String(w.properties.detail), /18,000 ft–70,000 ft/);
  assert.equal(w.geometry.type, 'Polygon');
  const r = fs.find((f) => f.properties.label === 'R-2916')!;
  assert.equal(r.properties.kind, 'sua-restricted');
  assert.equal(r.properties.name, 'Restricted area R-2916');
  assert.equal(parseSuaFeatures(null).length, 0);
  const saved = parseSuaFeatures(CUBA_SUA_FALLBACK);
  assert.equal(saved.length, 15);
  assert.equal(saved.filter((f) => f.properties.kind === 'sua-restricted').length, 3);
  assert.equal(saved.filter((f) => f.properties.kind === 'sua-military').length, 12);
});

test('FAA TFR detail XML becomes a map polygon', () => {
  const xml = `<XNOTAM-Update><Group><Add><Not><dateEffective>2026-12-28T13:00:00</dateEffective><dateExpire>2026-12-31T09:00:00</dateExpire><AffLocGroup><txtNameCity>MAYPORT</txtNameCity><txtNameUSState>FLORIDA</txtNameUSState></AffLocGroup><codeFacility>ZJX</codeFacility><TfrNot><TFRAreaGroup><abdMergedArea><Avx><geoLat>30.0N</geoLat><geoLong>081.0W</geoLong></Avx><Avx><geoLat>30.1N</geoLat><geoLong>081.0W</geoLong></Avx><Avx><geoLat>30.1N</geoLat><geoLong>080.9W</geoLong></Avx></abdMergedArea></TFRAreaGroup></TfrNot></Not></Add></Group></XNOTAM-Update>`;
  const now = Date.parse('2026-12-28T14:00:00Z');
  const f = parseTfrDetail(xml, { notam_id: '6/5169', type: 'SECURITY', description: 'MAYPORT, FL, Monday' }, now);
  assert.ok(f);
  assert.equal(f.properties.kind, 'tfr');
  assert.equal(f.properties.facility, 'ZJX');
  assert.equal(f.properties.active, true);
  assert.equal(f.geometry.type, 'Polygon');
  const ring = f.geometry.coordinates[0];
  assert.equal(ring.length, 4);
  assert.deepEqual(ring[0], ring[3]);
  assert.deepEqual(ring[0], [-81, 30]);
  const old = parseTfrDetail(xml, { notam_id: '6/5169', type: 'SECURITY' }, Date.parse('2027-01-05T00:00:00Z'));
  assert.equal(old, null);
});

test('FAA Cuba flight ban becomes a map polygon', () => {
  const html = `<ul><li><a href="/air_traffic/publications/us_restrictions/KICZ_NOTAM_A0060_26_MUFH.pdf">KICZ NOTAM A0060/26 - Security - Prohibition Against Certain Flights in the Habana Flight Information Region (MUFH)</a></li></ul>`;
  const f = parseCubaFlightBan(html);
  assert.ok(f);
  assert.equal(f.properties.kind, 'cuba-ban');
  assert.equal(f.properties.notam, 'KICZ A0060/26');
  assert.match(String(f.properties.url), /KICZ_NOTAM_A0060_26_MUFH\.pdf$/);
  assert.equal(f.geometry.type, 'Polygon');
  assert.equal(parseCubaFlightBan('<p>No notices</p>'), null);
});

test('invasion risk output clamps, orders horizons and parses wrapped JSON', () => {
  assert.equal(parseRiskJson('no json here'), null);
  assert.equal(parseRiskJson('{broken'), null);
  const wrapped = 'Here is the estimate:\n```json\n{"p12":"4%","p24":3,"p72":120,"why12":"Quiet so far","why24":"","why72":"High alert","signals":["a","b","c","d","e","f","g"]}\n```';
  const raw = parseRiskJson(wrapped);
  assert.ok(raw);
  const r = normalizeRisk(raw)!;
  assert.deepEqual([r.h12.p, r.h24.p, r.h72.p], [4, 4, 100]);
  assert.equal(r.h12.why, 'Quiet so far');
  assert.equal(r.h24.why, 'AI estimate of 4% for this window.');
  assert.equal(r.signals.length, 6);
  assert.equal(normalizeRisk({ p12: 1, p24: 2 }), null);
  assert.equal(normalizeRisk(null), null);
  assert.equal(normalizeRisk([1, 2, 3]), null);
});

test('invasion risk card cycles 12 hours, 24 hours and 3 days and maps levels', () => {
  assert.deepEqual(HORIZONS.map(horizonLabel), ['12 hours', '24 hours', '3 days']);
  assert.deepEqual([nextHorizon(12), nextHorizon(24), nextHorizon(72)], [24, 72, 12]);
  assert.deepEqual([0, 9, 10, 24, 25, 49, 50, 74, 75, 100].map(riskLevel), ['low', 'low', 'guarded', 'guarded', 'elevated', 'elevated', 'high', 'high', 'severe', 'severe']);
  assert.equal(RISK_LABEL.severe, 'Severe');
});

test('invasion risk scan is due once in each two-hour slot', () => {
  const t = Date.parse('2026-12-28T19:00:00Z'); // 19:00 UTC is inside the 18:00-20:00 slot
  assert.equal(isRiskDue(0, t), true);
  assert.equal(isRiskDue(t + 5 * 60e3, t + 59 * 60e3), false); // still the same slot
  assert.equal(isRiskDue(t + 5 * 60e3, t + 60 * 60e3), true); // 20:00 UTC starts a new slot
  const last = Date.parse('2026-12-28T20:05:00Z');
  assert.equal(isRiskDue(last, Date.parse('2026-12-28T21:59:00Z')), false);
  assert.equal(isRiskDue(last, Date.parse('2026-12-28T22:00:00Z')), true);
});

test('Key West traffic and live regional data reach the AI prompt', () => {
  const kw = summarizeKeyWest([
    { flight: 'RCH123', t: 'C17', lat: 23.9, lon: -81.76, alt_baro: 8000, track: 0 }, // south of Key West, heading north: inbound
    { flight: 'UAL592', t: 'B737', lat: 25.4, lon: -81.76, alt_baro: 21000, track: 0 }, // north of Key West, heading north: away
    { flight: 'FAR1', t: 'B738', lat: 28, lon: -81.76, alt_baro: 30000, track: 180 }, // too far away
  ]);
  assert.equal(kw.total, 2);
  assert.equal(kw.inbound, 1);
  assert.equal(kw.aircraft[0].flight, 'RCH123');
  const now = Date.parse('2026-12-28T19:00:00Z');
  const text = describeRegion({
    planes: [
      { hex: 'a', flight: 'RCH123', t: 'C17', desc: 'Boeing C-17 Globemaster III', lat: 24.55, lon: -81.7, alt: 2000, trk: 180 },
      { hex: 'b', flight: 'FAR9', t: 'B52', lat: 40, lon: -100, alt: 30000 },
    ],
    vessels: [
      { mmsi: 1, name: 'USS Iwo Jima', lat: 23.5, lon: -82.5, navy: true, kind: 'navy', hdg: 90 },
      { mmsi: 2, name: 'FAR SHIP', lat: 45, lon: -30, navy: true, hdg: 0 },
    ],
    events: [
      { id: 'e', title: 'US moves Marines toward Key West', lat: 24.5, lon: -81.7, country: 'United States', conflict: 'US-Cuba conflict', type: 'other', severity: 2, source: 'test', ts: now - 3600e3 },
      { id: 'old', title: 'Old Cuba story', lat: 23.1, lon: -82.4, country: 'Cuba', conflict: 'US-Cuba conflict', type: 'other', severity: 1, source: 'test', ts: now - 30 * 36e5 },
    ],
    keyWest: kw,
  }, now);
  assert.match(text, /RCH123/);
  assert.doesNotMatch(text, /FAR9/);
  assert.match(text, /USS Iwo Jima/);
  assert.doesNotMatch(text, /FAR SHIP/);
  assert.match(text, /US moves Marines toward Key West/);
  assert.doesNotMatch(text, /Old Cuba story/);
  assert.match(text, /INBOUND toward Key West/);
  assert.match(text, /1 heading toward Key West/);
  assert.match(text, /1 naval/);
});

test('web search items keep fresh unique links and drop old or broken ones', () => {
  const now = Date.parse('2026-12-28T19:00:00Z');
  const items = cleanWebItems([
    { title: 'Night Stalkers Black Hawks at Key West', url: 'https://example.com/a', ts: now - 3600e3, source: 'ClashReport' },
    { title: 'Night Stalkers Black Hawks at Key West!', url: 'https://example.com/b', ts: now - 7200e3, source: 'Other' },
    { title: 'Old story', url: 'https://example.com/old', ts: now - 60 * 36e5, source: 'Old' },
    { title: 'Bad link', url: 'javascript:alert(1)', ts: now - 60e3, source: 'Bad' },
    { title: 'Far future', url: 'https://example.com/future', ts: now + 30 * 36e5, source: 'Future' },
    { title: 'Navy ship spotted off Cuba coast', url: 'https://example.com/c', ts: now - 600e3, source: 'WPBF' },
  ], now);
  assert.equal(items.length, 2);
  assert.equal(items[0].title, 'Navy ship spotted off Cuba coast');
  assert.equal(items[1].source, 'ClashReport');
});

test('Cuba stories go to the US reaction city and strikes go on the named Cuban port', () => {
  const place = (title: string, summary = '', o: Partial<Ev> = {}) =>
    placementFix({ title, summary, lat: 23.1136, lon: -82.3666, country: 'Cuba', conflict: 'US-Cuba conflict', ...o });
  const miami = place('American Cubans celebrate US strikes on Cuba');
  assert.deepEqual([miami?.lat, miami?.lon, miami?.country], [25.7617, -80.1918, 'United States']);
  const hialeah = place('Cubans in Hialeah gather to support relatives after US strikes on Cuba');
  assert.deepEqual([hialeah?.lat, hialeah?.lon, hialeah?.country], [25.8576, -80.2781, 'United States']);
  const havana = place('US strikes Havana port');
  assert.deepEqual([havana?.lat, havana?.lon, havana?.country], [23.1383, -82.3556, 'Cuba']);
  const cubaOnly = place('US strikes Cuba');
  assert.deepEqual([cubaOnly?.lat, cubaOnly?.lon], [23.1383, -82.3556]);
  // "Trinidad and Tobago" is a country, not the Cuban city of Trinidad.
  const trinidad = place('Trinidad and Tobago prime minister praises Trump for military strikes on Cuba');
  assert.deepEqual([trinidad?.lat, trinidad?.lon, trinidad?.country], [10.6667, -61.5167, 'Trinidad and Tobago']);
  const cubanTrinidad = place('US strikes Trinidad port, Cuba');
  assert.deepEqual([cubanTrinidad?.lat, cubanTrinidad?.lon, cubanTrinidad?.country], [21.75, -79.98, 'Cuba']);
  // Statements, fact checks, protests and prices are not placed on a Cuban port.
  for (const title of [
    'China calls US strikes on Cuba a serious escalation',
    'Fact check: Claims about US strikes on Cuba',
    'Cuba releases footage of aftermath of US strike',
    'Protesters march to Mar-a-Lago opposing US strikes on Cuba',
    'Oil prices rise more than 2% after fresh strikes on Cuba',
    'Russia says US strikes on Cuba violate international law',
    'Pope prays for peace after US strikes on Cuba',
    'American couple stuck in Cuba after U.S. strikes',
    "Did the US strike Cuba's main port?",
    'Explainer: Why did the US strike Cuba?',
    'Caribbean tourism fears grow after US strikes on Cuba',
  ]) assert.equal(place(title), null, title);
  const trumpSaysStrike = place('US launches strike against Cuba, Trump says');
  assert.deepEqual([trumpSaysStrike?.lat, trumpSaysStrike?.lon], [23.1383, -82.3556]);
  // US political reactions and plans belong in Washington, not on a Cuban port.
  const democrats = place('House Democrats, who will take control of the chamber, planned an emergency caucus-wide call after US strikes on Cuba');
  assert.deepEqual([democrats?.lat, democrats?.lon, democrats?.country], [38.9072, -77.0369, 'United States']);
  const trumpPlan = place('Trump says more strikes on Cuba are possible');
  assert.deepEqual([trumpPlan?.lat, trumpPlan?.lon, trumpPlan?.country], [38.9072, -77.0369, 'United States']);
  // Miami in the summary alone does not move a strike dot out of Cuba.
  const strikeWithMiami = place('US strikes Cuba', 'Flights from Miami canceled');
  assert.deepEqual([strikeWithMiami?.lat, strikeWithMiami?.lon, strikeWithMiami?.country], [23.1383, -82.3556, 'Cuba']);
  const mariel = place('US airstrikes hit Mariel port, Cuba');
  assert.deepEqual([mariel?.lat, mariel?.lon], [22.99, -82.75]);
  const cienfuegos = place('Explosions reported at Cienfuegos, Cuba');
  assert.deepEqual([cienfuegos?.lat, cienfuegos?.lon], [22.1167, -80.45]);
  const airport = place('US strikes Havana airport');
  assert.deepEqual([airport?.lat, airport?.lon], [23.1136, -82.3666]);
  assert.equal(place('Missile strike hits Kyiv', '', { country: 'Ukraine', conflict: 'Russia-Ukraine war' }), null);
  // Old saved events get the same fix on the client.
  const refined = refineEventPlacement(ev(1, 23.1136, -82.3666, Date.now(), { title: 'American Cubans celebrate US strikes on Cuba', country: 'Cuba', conflict: 'US-Cuba conflict' }));
  assert.equal(refined.country, 'United States');
  assert.ok(Math.abs(refined.lat - 25.7617) < 1e-6);
  // A frozen strike keeps its headline but its dot moves to the port.
  const frozen = cubaStrikes([ev(1, 23.1136, -82.3666, Date.now(), { country: 'Cuba', conflict: 'US-Cuba conflict', title: 'US strikes Havana port', type: 'airstrike', severity: 3 })], Date.now())[0];
  const moved = refineStrikePlacement(frozen);
  assert.equal(moved.best.title, 'US strikes Havana port');
  assert.deepEqual([moved.best.lat, moved.best.lon], [23.1383, -82.3556]);
});

test('expiry setting is editable and frozen strike headlines stay until it ends', () => {
  assert.equal(normalizeExpiryHours(undefined), 72);
  assert.equal(normalizeExpiryHours('bad'), 72);
  assert.equal(normalizeExpiryHours(0), 1);
  assert.equal(normalizeExpiryHours(999), 336);
  assert.equal(normalizeExpiryHours('48'), 48);
  assert.deepEqual([expiryLabel(72), expiryLabel(24), expiryLabel(1), expiryLabel(36)], ['3 days', '1 day', '1 hour', '36 hours']);
  const t0 = Date.parse('2026-12-28T07:00:00Z');
  const cuba = { country: 'Cuba', conflict: 'US-Cuba conflict' };
  const rep = (id: string, title: string, ts: number, severity: 1 | 2 | 3) =>
    ev(0, 23.1136, -82.3666, ts, { ...cuba, id, title, severity, type: 'airstrike' });
  const initial = cubaStrikes([rep('a', 'US strikes Havana port', t0, 2)], t0 + 36e5);
  assert.equal(initial[0].expiresAt, t0 + 72 * 36e5);
  assert.equal(strikeExpiry(initial[0], 24), t0 + 24 * 36e5);
  // Shorten the setting to 1 day: the saved strike ends then.
  assert.equal(mergeStrikes(initial, [], t0 + 25 * 36e5, 24).items.length, 0);
  // Extend it to 7 days: the strike stays with its frozen headline, even after a newer, bigger report.
  const long = mergeStrikes(initial, [rep('b', 'US airstrikes hit Havana shipyard', t0 + 6 * 36e5, 3)], t0 + 7 * 36e5, 168);
  assert.equal(long.added, 0);
  assert.equal(long.items.length, 1);
  assert.equal(long.items[0].best.id, 'a');
  assert.equal(long.items[0].best.title, 'US strikes Havana port');
  assert.equal(long.items[0].reports, 1);
  assert.equal(long.items[0].expiresAt, t0 + 168 * 36e5);
  assert.equal(mergeStrikes(initial, [], t0 + 168 * 36e5 + 6e4, 168).items.length, 0);
  // A reaction story is never frozen as a Cuba strike, and a saved false strike is dropped on re-check.
  const reaction = rep('x', 'Trinidad and Tobago prime minister praises Trump for military strikes on Cuba', t0, 2);
  assert.equal(cubaStrikes([reaction], t0 + 36e5).length, 0);
  for (const title of [
    'China calls US strikes on Cuba a serious escalation',
    'Fact check: Claims about US strikes on Cuba',
    'Cuba releases footage of aftermath of US strike',
    'Oil prices rise more than 2% after fresh strikes on Cuba',
    'US officials deny reports of civilian casualties in Cuba strike',
    'Pentagon says strikes on Cuba were limited and precise',
    'Airline cancels flights to Cuba after US strikes',
    'Cuba blackout after US strikes: power restored',
    'US strikes on Cuba: full coverage',
    'Pope prays for peace after US strikes on Cuba',
    "Did the US strike Cuba's main port?",
    'Human Rights Watch criticizes US strikes on Cuba',
    'China slams US strikes on Cuba',
  ]) assert.equal(cubaStrikes([rep('x', title, t0, 2)], t0 + 36e5).length, 0, title);
  assert.equal(cubaStrikes([rep('x', 'Blast hits Havana port', t0, 2)], t0 + 36e5).length, 1);
  const forged = { ...initial[0], best: { ...initial[0].best, title: reaction.title } };
  assert.equal(mergeStrikes([forged], [], t0 + 36e5, 72).items.length, 0);
});

test('new reports of a strike do not replace its frozen dot but still reach the event list', () => {
  const now = Date.parse('2026-12-28T19:00:00Z');
  const t0 = now - 40 * 36e5;
  const cuba = { country: 'Cuba', conflict: 'US-Cuba conflict' };
  const first = ev(0, 23.1136, -82.3666, t0, { ...cuba, id: 's1', title: 'US strikes Havana port', type: 'airstrike', severity: 2 });
  const saved = cubaStrikes([first], t0 + 36e5);
  // A much newer, bigger report from the same strike (39 hours later) still does not replace the frozen dot.
  const newer = ev(0, 23.12, -82.36, now - 36e5, { ...cuba, id: 's2', title: 'US airstrikes hit Havana shipyard', type: 'airstrike', severity: 3 });
  const otherPlace = ev(0, 20.02, -75.83, now - 2 * 36e5, { ...cuba, id: 's3', title: 'Explosions near Guantanamo', type: 'explosion', severity: 3 });
  const reaction = ev(0, 25.76, -80.19, now - 36e5, { country: 'United States', conflict: 'US-Cuba conflict', id: 'm1', title: 'Cubans in Miami celebrate US strikes on Cuba', type: 'other', severity: 2 });
  const all = [first, newer, otherPlace, reaction];
  const dots = dotsWithFrozenStrikes(all, saved, (e) => conflictFor(e)?.id ?? e.conflict, now, 72);
  assert.deepEqual(dots.map((e) => e.id).sort(), ['m1', 's1', 's3']);
  assert.equal(dots.find((e) => e.id === 's1')!.title, 'US strikes Havana port');
  // The newer report is still stored and listed in the conflict menu.
  assert.ok(all.some((e) => e.id === 's2'));
  // After the expiry setting ends, the frozen dot is gone too.
  const later = dotsWithFrozenStrikes(all, saved, (e) => conflictFor(e)?.id ?? e.conflict, t0 + 73 * 36e5, 72);
  assert.ok(!later.some((e) => e.id === 's1'));
});
