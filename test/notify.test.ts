import assert from 'node:assert/strict';
import test from 'node:test';
import { NUCLEAR_NEWS_RE } from '../scripts/util';
import { aiConfirmsNuclear, aiConfirmsStrike, classifyEvent, isStrikeReport, mapLink, nuclearUse, pushRepeats, sameStory, storySignature, strikeLook, usaLanding, wantsNotice } from '../src/lib/notify';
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
    'North Korean leader condemns US over Cuba, says nuclear weapons expansion protects his country',
    'North Korean leader condemns US strikes on Cuba and defends nuclear weapons expansion.',
    'Kim Jong Un says North Korea will expand nuclear weapons to protect the country from US strikes',
    'Russia accuses US of nuclear weapons buildup as tensions rise',
  ]) assert.equal(nuclearUse(s), false, s);
  assert.ok(NUCLEAR_NEWS_RE.test('Nuke launched at New York City'));
});

test('only a clear yes from the nuclear AI check confirms an alarm', () => {
  assert.equal(aiConfirmsNuclear({ real: true, why: 'Reports a nuclear missile hit a city' }), true);
  assert.equal(aiConfirmsNuclear({ real: false, why: 'A leader condemning strikes' }), false);
  assert.equal(aiConfirmsNuclear({ real: 'true' }), false);
  assert.equal(aiConfirmsNuclear(null), false);
  assert.equal(aiConfirmsNuclear('yes'), false);
});

test('only a clear yes from the strike AI check confirms a strike alert', () => {
  assert.equal(aiConfirmsStrike({ real: true, why: 'A reported missile strike hit the port' }), true);
  assert.equal(aiConfirmsStrike({ real: false, why: 'A leader talking about strikes' }), false);
  assert.equal(aiConfirmsStrike({ real: 'true' }), false);
  assert.equal(aiConfirmsStrike(null), false);
});

test('notification links open the map at the report place', () => {
  const now = Date.now();
  const e = ev(30, { id: 'ev 30', title: 'US airstrike hits Havana port', country: 'Cuba', conflict: 'US-Cuba conflict', lat: 23.1383, lon: -82.3556, type: 'airstrike', ts: now });
  const n = classifyEvent(e, now, 72);
  assert.equal(n?.url, '/?ev=ev%2030&lat=23.1383&lon=-82.3556');
  assert.equal(n?.url, mapLink(e));
  const world = classifyEvent(ev(31, { title: 'Missile strike hits Kyiv power station', lat: 50.45, lon: 30.5234, type: 'shelling', ts: now }), now, 72);
  assert.equal(world?.url, '/?ev=n31&lat=50.4500&lon=30.5234');
});

test('map symbols: an explosion for a strike that happened, a missile for talk about a strike', () => {
  const hit = [
    'US airstrike hits Havana port',
    'Missile strike hits Kyiv power station',
    'Explosions heard in Havana',
    'US strikes Havana port',
    'Russia bombards Kyiv with missiles hours before 2nd holiday ceasefire',
    'At least 37 dead , 12 injured in Yemen air strike',
    'Iran hits oil tanker as December attack toll grows',
    'US hits Cuban military plant that officials said in April made fuel-saving stoves',
  ];
  for (const title of hit) assert.equal(strikeLook(ev(40, { title })), 'explosion', title);
  const talk = [
    'US and Cuban diplomats spar at United Nations over airstrikes',
    "Cuba's president vows 'never to kneel' after US strike as tensions escalate",
    'Trump weighs fresh major strikes on Iran amid tensions in Strait of Hormuz',
    'Israel on high alert as Trump huddles with aides on whether to renew Iran strikes',
    'Socialist protesters march toward Mar-a-Lago opposing U.S. strikes on Cuba',
    'Miami-Cuba flights gradually return to normal after U.S. strikes',
    'American couple stuck in Cuba after U.S. strikes',
    'Key West tourists unfazed by U.S. strikes on Cuba just 90 miles away',
    'Oil prices rise more than 2% after fresh Houthi strikes on Riyadh',
    'Did Russia launch a missile strike on Kyiv?',
    'Trump says more strikes on Cuba are possible',
    'Trinidad and Tobago prime minister praises Trump for military strikes on Cuba',
  ];
  for (const title of talk) assert.equal(strikeLook(ev(41, { title })), 'missile', title);
  const nk = ev(42, {
    title: 'North Korean leader condemns US over Cuba, says nuclear weapons expansion protects his country',
    summary: 'North Korean leader condemns US strikes on Cuba and defends nuclear weapons expansion.',
  });
  assert.equal(strikeLook(nk), 'missile');
  assert.equal(strikeLook(ev(43, { title: 'Protesters rally in Kyiv' })), null);
  assert.equal(strikeLook(ev(44, { title: 'Power outage in Kyiv', power: true })), null);
});

test('praise and reaction stories about a strike never count as a strike', () => {
  const now = Date.now();
  const trinidad = ev(50, {
    title: 'Trinidad and Tobago prime minister praises Trump for military strikes on Cuba',
    country: 'Cuba', conflict: 'US-Cuba conflict', type: 'airstrike', ts: now,
  });
  assert.equal(isStrikeReport(trinidad), false);
  assert.equal(strikeLook(trinidad), 'missile');
  assert.equal(classifyEvent(trinidad, now, 72), null);
  for (const title of [
    'World leaders condemn US strikes on Cuba',
    'Trinidad and Tobago PM backs US strikes',
    "Cuba's president vows never to kneel after US strike",
    'Miami-Cuba flights gradually return to normal after U.S. strikes',
    'Oil prices rise more than 2% after fresh Houthi strikes on Riyadh',
    'Trinidad and Tobago PM says US strikes on Cuba were justified',
    'Russia says US strikes on Cuba violate international law',
    'NATO chief says alliance not involved in US strikes on Cuba',
    'UK says it was not consulted on US strikes on Cuba',
    'Pentagon says strikes on Cuba were limited and precise',
    'China calls US strikes on Cuba a serious escalation',
    'US officials deny reports of civilian casualties in Cuba strike',
    'Fact check: Claims about US strikes on Cuba',
    'Cuba releases footage of aftermath of US strike',
    'Protesters march to Mar-a-Lago opposing US strikes on Cuba',
    'Oil prices rise more than 2% after fresh strikes on Cuba',
    'Trump says more strikes on Cuba are possible',
    'Defense officials describe US strikes on Cuba as precise',
    'Congress calls US strikes on Cuba',
    'Cuba strike: what happens next',
    'US strikes on Cuba: full coverage',
    'Watch: US strikes on Cuba',
    'International Criminal Court opens probe into US strikes on Cuba',
    "Russia's Putin discusses US strikes on Cuba",
    'US officials say strikes on Cuba were limited',
    'Pope prays for peace after US strikes on Cuba',
    'American couple stuck in Cuba after U.S. strikes',
    'Did the US strike Cuba\'s main port?',
  ]) {
    // Even when the triage AI labels these as airstrikes, they must not alert or show an explosion.
    const e = ev(51, { title, type: 'airstrike', ts: now });
    assert.equal(isStrikeReport(e), false, title);
    assert.equal(strikeLook(e), 'missile', title);
    assert.equal(classifyEvent(e, now, 72), null, title);
  }
  for (const [title, type] of [
    ['US strikes hit Havana port', 'other'],
    ['Russian drone strikes kill 3 in Odesa', 'other'],
    ['Israel bombardment kills 20 in Gaza', 'other'],
    ['Houthi missile strikes tanker in Red Sea', 'other'],
    ['Iran fires missiles at US base in Iraq', 'other'],
    ['Ukraine says Russia struck Kyiv hospital', 'other'],
    ['Strikes on Kyiv leave thousands without power', 'other'],
    ['Houthis say they hit tanker with missile', 'other'],
    ['India says it struck Pakistan terror camps', 'other'],
    ['Havana rocked by explosions', 'other'],
  ] as const) {
    const e = ev(52, { title, type, ts: now });
    assert.equal(isStrikeReport(e), true, title);
    assert.equal(strikeLook(e), 'explosion', title);
  }
  assert.equal(isStrikeReport(ev(54, { title: "Russia's defense ministry says it struck Ukrainian military targets", type: 'airstrike', ts: now })), true);
  // Downing or intercepting aircraft is not a strike on a place.
  for (const title of ["Ukraine's air force says it downed 40 drones", "Sudan's RSF says it downed a government warplane", 'Israel shoots down drones over Red Sea', 'Russia claims it repelled drone attack on Moscow']) {
    const e = ev(53, { title, type: 'airstrike', ts: now });
    assert.equal(isStrikeReport(e), false, title);
    assert.equal(strikeLook(e), null, title);
    assert.equal(classifyEvent(e, now, 72), null, title);
  }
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

test('diplomacy and reaction headlines never notify as a new strike, real strikes still do', () => {
  const now = Date.now();
  const falseOnes = [
    'U . S . and Cuban diplomats spar at United Nations over airstrikes',
    'US and Cuban diplomats spar at United Nations over airstrikes - WSVN 7News | Miami News , Weather , Sports',
    'Trump faces mounting questions over Cuba strikes as U.S. considers next moves',
    'US Faces UN Criticism Over Cuba Strikes as Zelensky Slams Russian Hypocrisy',
    'U.S.-Cuba strikes: Flight disruptions ripple across Americas',
    'Burnham says united kingdom has not seen the evidence to back US strike on Cuba',
    'The Latest: US faces criticism at UN over Cuba strike but Security Council takes no action',
    'Kyiv worried global support could dwindle after Cuba strikes',
    'Protest outside US consulate amid demonstrations against US strike on Cuba',
    'Congress calls US strikes on Cuba',
    'Could Cuba drones even reach Florida? Experts question Trump administration claims',
    'Trump was briefed on Israeli intelligence asserting a Cuba drone threat, sources say',
    'Punches thrown as masked thugs clash with protesters at Hands off Cuba demo in Glasgow',
    'Israel on high alert as Trump huddles with aides on whether to renew Iran strikes',
    "Cuba's president vows 'never to kneel' after US strike as tensions escalate",
    'Oil prices rise more than 2% after fresh Houthi strikes on Riyadh',
    'Havana denies talks with US, contradicts Trump\'s claims of ongoing contacts after Cuba strikes',
    'Baton Rouge Protestors demand congress stops further U.S. Strikes on Cuba',
    'Ro Khanna pushes to IMPEACH Trump over Cuba strikes',
  ];
  for (const title of falseOnes) {
    const e = ev(20, { title, country: 'United States', conflict: 'US-Cuba conflict', type: 'other', ts: now });
    assert.equal(classifyEvent(e, now, 72), null, title);
  }
  // A real bombardment or hit still alerts even near a ceasefire or with an unusual verbiage.
  assert.equal(classifyEvent(ev(25, { title: 'Russia bombards Kyiv with missiles hours before 2nd holiday ceasefire', country: 'Ukraine', conflict: 'Russia-Ukraine war', type: 'other', ts: now }), now, 72)?.kind, 'world');
  assert.equal(classifyEvent(ev(26, { title: 'Iran hits oil tanker as December attack toll grows', country: 'Iran', conflict: 'US-Iran conflict', lat: 26.5, lon: 56.2, type: 'other', ts: now }), now, 72)?.kind, 'world');
  // Even if the AI tags a diplomacy story as an airstrike, the headline still blocks the alert.
  const tagged = ev(21, { title: 'US and Cuban diplomats spar at United Nations over airstrikes', country: 'United States', conflict: 'US-Cuba conflict', type: 'airstrike', ts: now });
  assert.equal(classifyEvent(tagged, now, 72), null);
  // Real strike reports still alert, even when the AI event type is vague.
  const real = ev(22, { title: 'US hits Cuban military plant that officials said in April made fuel-saving stoves', country: 'Cuba', conflict: 'US-Cuba conflict', type: 'other', ts: now });
  assert.equal(classifyEvent(real, now, 72)?.kind, 'cuba');
  const yemen = ev(23, { title: 'At least 37 dead , 12 injured in Yemen air strike', country: 'Yemen', conflict: 'Yemeni civil war', type: 'other', ts: now });
  assert.equal(classifyEvent(yemen, now, 72)?.kind, 'world');
  // The false nuclear warning story must not alert as nuclear or as a strike.
  const nk = ev(24, {
    title: 'North Korean leader condemns US over Cuba, says nuclear weapons expansion protects his country',
    summary: 'North Korean leader condemns US strikes on Cuba and defends nuclear weapons expansion.',
    country: 'North Korea', conflict: 'US-Cuba conflict', type: 'other', ts: now,
  });
  assert.equal(classifyEvent(nk, now, 72), null);
});

test('only a nuclear alert sends 3 notifications, and one story rings once', () => {
  assert.equal(pushRepeats('nuclear'), 3);
  assert.equal(pushRepeats('cuba'), 1);
  assert.equal(pushRepeats('world'), 1);
  assert.equal(pushRepeats('invasion'), 1);
  assert.ok(sameStory(storySignature('US airstrikes hit Havana port - Reuters'), storySignature('US airstrikes hit Havana port - AP News')));
  assert.ok(!sameStory(storySignature('US airstrikes hit Havana port'), storySignature('Earthquake shakes buildings in Tokyo')));
  assert.ok(sameStory(storySignature('Strike hits Kyiv'), storySignature('Another strike hits Kyiv')));
  assert.ok(!sameStory(storySignature('Strike hits Kyiv'), storySignature('Strike hits Lviv')));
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
