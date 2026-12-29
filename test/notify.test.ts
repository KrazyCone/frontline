import assert from 'node:assert/strict';
import test from 'node:test';
import { NUCLEAR_NEWS_RE } from '../scripts/util';
import { classifyEvent, nuclearUse, usaLanding, wantsNotice } from '../src/lib/notify';
import type { Ev } from '../src/types';

const ev = (n: number, o: Partial<Ev> = {}): Ev => ({
  id: `n${n}`, title: `t${n}`, lat: 48.5, lon: 37.5, country: 'Ukraine', conflict: 'Russia-Ukraine war', type: 'airstrike', severity: 2, source: 'x', ts: Date.now(), ...o,
});

test('nuclear alert fires for a reported nuclear launch or hit, not for nuclear talk', () => {
  for (const s of [
    'Russia launches nuclear missile at New York City',
    'Nuclear bomb hits Tehran, officials say',
    'Tactical nuke detonated over border town',
    'Atomic weapon used against military base',
    'Nuke struck a city, witnesses say',
  ]) assert.equal(nuclearUse(s), true, s);
  for (const s of [
    'Iran nuclear talks resume in Geneva',
    'Nuclear power plant shut down after storm',
    'Russia warns of nuclear war as tensions rise',
    'Putin discusses new nuclear weapons program',
    'Nuclear-capable bomber flies near Alaska',
    'Did Russia launch a nuclear weapon?',
    'Nuclear drill simulated in Moscow',
    'US and Russia sign new nuclear arms treaty',
  ]) assert.equal(nuclearUse(s), false, s);
  assert.ok(NUCLEAR_NEWS_RE.test('Nuke launched at New York City'));
});

test('notifications sort new strikes into US-Cuba, world, invasion and nuclear alerts', () => {
  const now = Date.now();
  const cuba = classifyEvent(ev(1, { title: 'US airstrike hits Havana port', country: 'Cuba', conflict: 'US-Cuba conflict', type: 'airstrike', severity: 3, ts: now }), now, 72);
  assert.equal(cuba?.kind, 'cuba');
  assert.match(cuba?.title ?? '', /New strike: Cuba/);
  const world = classifyEvent(ev(2, { title: 'Missile strike hits Kyiv power station', country: 'Ukraine', conflict: 'Russia-Ukraine war', type: 'shelling', severity: 3, ts: now }), now, 72);
  assert.equal(world?.kind, 'world');
  assert.equal(classifyEvent(ev(3, { title: 'Protesters rally in Kyiv', country: 'Ukraine', conflict: 'Russia-Ukraine war', type: 'protest', severity: 2, ts: now }), now, 72), null);
  assert.equal(classifyEvent(ev(4, { title: 'Power outage in Kyiv', conflict: '', type: 'other', power: true, ts: now }), now, 72), null);
  assert.equal(classifyEvent(ev(5, { title: 'Ceasefire talks resume in Kyiv', country: 'Ukraine', conflict: 'Russia-Ukraine war', type: 'ceasefire', severity: 2, ts: now }), now, 72), null);
});

test('ground invasion of Cuba or the USA becomes an invasion notice', () => {
  const now = Date.now();
  const landCuba = classifyEvent(ev(5, { title: 'US Marines land in Cuba near Havana', country: 'Cuba', conflict: 'US-Cuba conflict', lat: 23.1, lon: -82.4, type: 'battle', severity: 3, ts: now }), now, 72);
  assert.equal(landCuba?.kind, 'invasion');
  assert.equal(usaLanding({ title: 'Enemy troops land in Alaska', summary: '', country: 'United States', power: false }), true);
  assert.equal(usaLanding({ title: 'US troops land in Cuba', summary: '', country: 'Cuba', power: false }), false);
  assert.equal(usaLanding({ title: 'Enemy troops could land in Alaska, officials fear', summary: '', country: 'United States', power: false }), false);
  const landUsa = classifyEvent(ev(6, { title: 'Enemy troops land in Alaska', country: 'United States', conflict: 'US invasion', type: 'battle', severity: 3, ts: now }), now, 72);
  assert.equal(landUsa?.kind, 'invasion');
  assert.match(landUsa?.title ?? '', /Ground invasion reported: United States/);
});

test('a nuclear report beats the other kinds and says NUCLEAR ALERT', () => {
  const now = Date.now();
  const nuke = classifyEvent(ev(7, { title: 'Russia launches nuclear missile at New York City', country: 'United States', conflict: 'Russia-NATO war', type: 'explosion', severity: 3, ts: now }), now, 72);
  assert.equal(nuke?.kind, 'nuclear');
  assert.match(nuke?.title ?? '', /NUCLEAR ALERT/);
  assert.equal(nuke?.key, 'nuclear|n7');
});

test('the same strike place is announced only once, different places once each', () => {
  const now = Date.now();
  const a = classifyEvent(ev(8, { id: 'a', title: 'Strike hits Kyiv', ts: now }), now, 72);
  const b = classifyEvent(ev(9, { id: 'b', title: 'Another strike hits Kyiv', ts: now }), now, 72);
  const c = classifyEvent(ev(10, { id: 'c', title: 'Strike hits Lviv', lat: 49.84, lon: 24.03, ts: now }), now, 72);
  assert.equal(a?.key, b?.key);
  assert.notEqual(a?.key, c?.key);
});

test('alert switches filter notices, but nuclear alerts always go to subscribed devices', () => {
  const off = { cuba: false, world: false, invasion: false };
  assert.equal(wantsNotice('cuba', off), false);
  assert.equal(wantsNotice('world', off), false);
  assert.equal(wantsNotice('invasion', off), false);
  assert.equal(wantsNotice('nuclear', off), true);
  assert.equal(wantsNotice('cuba', { cuba: true, world: false, invasion: false }), true);
  assert.equal(wantsNotice('cuba', undefined), true);
});
