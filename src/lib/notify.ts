import type { Ev } from '../types';
import { conflictFor } from './conflicts';
import { sameCountry } from './countries';
import { cubaLanding, inCuba } from './cuba';

/**
 * Pure helpers that decide which new reports deserve a notification. Shared by the server sender
 * (scripts/notify.ts) and the browser, so the rules can be unit-tested without Firebase or a browser.
 */
export type NotifyKind = 'cuba' | 'world' | 'invasion' | 'nuclear';
export type NotifyPrefs = { cuba: boolean; world: boolean; invasion: boolean };
export const DEFAULT_NOTIFY_PREFS: NotifyPrefs = { cuba: true, world: true, invasion: true };
/** A message sent to the phone. `kind` tells the service worker and the app what it is about. */
export type PushPayload = { title: string; body: string; tag: string; url?: string; kind?: NotifyKind; alertId?: string };
/** One notification candidate built from a report. `key` stops the same strike or place being announced twice. */
export type EventNotice = PushPayload & { kind: NotifyKind; key: string; eventId: string };

export const clip = (s: string, n = 150) => {
  const x = s.replace(/\s+/g, ' ').trim();
  return x.length > n ? `${x.slice(0, n - 1)}…` : x;
};

/** True when a signed-in device with these settings wants this kind of notice. Nuclear alerts always go out. */
export const wantsNotice = (kind: NotifyKind, prefs?: Partial<NotifyPrefs> | null) =>
  kind === 'nuclear' || prefs?.[kind] !== false;

// ---- nuclear weapon use -------------------------------------------------------------------------
// A nuclear weapon word plus an action word (launch, hit, detonate...), without planning/opinion wording.
const NUCLEAR_WEAPON = /\b(?:nuclear|atomic|thermonuclear|hydrogen)\s+(?:bombs?|weapons?|warheads?|missiles?|strikes?|attacks?|blasts?|explosions?|detonations?|devices?)\b|\b(?:nukes?|nuked|nuking|h-bombs?|icbms?|tactical nukes?)\b/i;
const NUCLEAR_ACTION = /\b(?:launch(?:ed|es|ing)?|fired?|detonat(?:ed|es|ing|ion)?|explod(?:ed|es|ing)?|hit(?:s|ting)?|struck|strikes?|attacks?|attacked|bombed|bombing|blast(?:ed)?|drop(?:ped|s|ping)?|used?|uses|landed|lands|impact(?:ed|s)?)\b/i;
const NUCLEAR_NOT_USE = /\b(?:no|not|never|without|den(?:y|ies|ied)|false|hoax|rumou?rs?|satire|if|would|could|might|may|should|must|plans?|planned|planning|weighs?|weighing|mulls?|considers?|considering|threat(?:s|ens|ened|ening)?|warn(?:s|ed|ing)?|fears?|urges?|urged|urge|calls? for|called for|drills?|rehearsals?|exercises?|training|test(?:s|ed|ing)?|hypothetical|scenario|simulation|simulated|war games?|what if|whether|analysis|explainer|opinion|preview|questions?|debate|speculat\w*|possib(?:le|ly)|potential|talks?|deals?|treaty|summit|sanctions?|plants?|power|energy|reactor\w*|facilit\w*|program\w*|capab\w*|capable|armed|stockpiles?|proliferat\w*|ban|controls?|shelters?|bunkers?|radiation|leak(?:s|ed|ing)?|anniversary|film|movie|game)\b/i;
const QUESTION_LEAD = /^(?:did|has|have|is|are|was|were|will|would|could|should|can|why|how|what|where|when|who)\b/i;

/** True when text reports a nuclear weapon actually launched, used, detonated or hitting somewhere. */
export function nuclearUse(text: string): boolean {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!NUCLEAR_WEAPON.test(t) || !NUCLEAR_ACTION.test(t)) return false;
  if (QUESTION_LEAD.test(t) || /\?\s*$/.test(t) || NUCLEAR_NOT_USE.test(t)) return false;
  return true;
}

// ---- strikes ------------------------------------------------------------------------------------
const STRIKE_TYPES = new Set(['airstrike', 'explosion', 'shelling', 'naval']);
const STRIKE_WORD = /\b(?:airstrikes?|air strikes?|missile (?:strikes?|attacks?)|drone (?:strikes?|attacks?)|strikes? (?:on|hit|hits)|struck|bombed|bombing|shelling|shelled|explosions?|attacks? on|hit by|blasts?)\b/i;
const NOT_STRIKE = /\b(?:ceasefire|truce|peace (?:deal|talks)|protest\w*|rally|evacuat\w*|sanctions?|condemn\w*|analysis|explainer|opinion|what we know|live updates|threat\w*|warns?|urges?|calls? for|plans?|planned|would|could|might|may|if|scenario|simulation|simulated)\b/i;

export function isStrikeReport(e: Pick<Ev, 'title' | 'summary' | 'type' | 'power'>): boolean {
  if (e.power) return false;
  if (NOT_STRIKE.test(e.title)) return false;
  if (STRIKE_TYPES.has((e.type ?? '').toLowerCase())) return true;
  return STRIKE_WORD.test(`${e.title} ${e.summary ?? ''}`) && !NOT_STRIKE.test(e.summary ?? '');
}

// ---- ground invasion of the USA -----------------------------------------------------------------
const US_NAME = /\b(?:united states|u\.s\.|usa\b|american soil|alaska|hawaii|new york city|new york|nyc|los angeles|chicago|houston|washington,? d\.?c\.?|florida|texas|california)\b/i;
const LANDING_WORD = /\b(?:invad(?:e|es|ed|ing|s)?|invasion|landed|landing|lands|(?:troops?|marines?|soldiers?|forces?|paratroopers?)\s+land|come ashore|comes ashore|came ashore|went ashore|go ashore|ashore|beachhead|ground (?:invasion|incursion|assault|operation|offensive)|amphibious (?:landing|assault|invasion)|boots on the ground|ground troops)\b/i;
const NOT_LANDING = /\b(?:no|not|never|without|den(?:y|ies|ied)|false|hoax|rumou?rs?|unconfirmed|reportedly|allegedly|if|would|could|might|may|expected|plans?|planned|planning|weighs?|weighing|mulls?|considers?|considering|threat(?:s|ens|ened|ening)?|fears?|drills?|rehearsals?|exercises?|training|warn(?:s|ed|ing)?|urges?|urged|urge|calls? for|called for|should|must|prepares?|preparing|prepared|poised|ready to|set to|to land|will land|will invade|hypothetical|scenario|simulation|simulated|war games?|what if|whether|analysis|explainer|opinion|preview|questions?|debate|speculat\w*|possib(?:le|ly)|potential|years ago)\b/i;

/** True when a report says ground troops are invading or landing on US soil. */
export function usaLanding(e: Pick<Ev, 'title' | 'summary' | 'country' | 'power'>): boolean {
  if (e.power) return false;
  const title = e.title ?? '';
  const text = `${title}. ${e.summary ?? ''}`;
  if (QUESTION_LEAD.test(title.trim()) || /\?\s*$/.test(title) || NOT_LANDING.test(title)) return false;
  if (!LANDING_WORD.test(text)) return false;
  return sameCountry(e.country ?? '', 'United States') || US_NAME.test(text);
}

/**
 * Which notification a saved report should trigger, if any.
 * Nuclear weapon use always wins. Then a ground invasion of Cuba or the USA. Then a new strike:
 * US/Cuba strikes go to the "cuba" setting, the rest of the world to the "world" setting.
 */
export function classifyEvent(e: Ev, now = Date.now(), hours = 72): EventNotice | null {
  if (e.power) return null;
  const title = e.title ?? '';
  const text = `${title}. ${e.summary ?? ''}`;
  if (nuclearUse(text)) {
    return {
      kind: 'nuclear', key: `nuclear|${e.id}`, eventId: e.id, tag: `nuclear-${e.id}`,
      title: '☢ NUCLEAR ALERT', body: clip(title), url: '/',
    };
  }
  const c = conflictFor(e);
  const conflictKey = c?.id ?? e.conflict ?? '';
  const cell = `${Math.round(e.lat * 10)}|${Math.round(e.lon * 10)}`;
  if (cubaLanding([e], now, hours) || usaLanding(e)) {
    return {
      kind: 'invasion', key: `invasion|${conflictKey}|${cell}`, eventId: e.id, tag: `invasion-${conflictKey}-${cell}`,
      title: `Ground invasion reported: ${e.country || 'unknown'}`, body: clip(title), url: '/',
    };
  }
  if (isStrikeReport(e)) {
    const near = c?.id === 'cuba' || sameCountry(e.country ?? '', 'Cuba') || sameCountry(e.country ?? '', 'United States') || inCuba(e);
    const kind: NotifyKind = near ? 'cuba' : 'world';
    return {
      kind, key: `${kind}|${conflictKey}|${cell}`, eventId: e.id, tag: `${kind}-${conflictKey}-${cell}`,
      title: `New strike: ${e.country || 'unknown'}`, body: clip(title), url: '/',
    };
  }
  return null;
}
