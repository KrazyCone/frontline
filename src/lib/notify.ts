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

/** Only a nuclear alert sends 3 notifications in a row. Every other alert sends one. */
export const pushRepeats = (kind: NotifyKind) => (kind === 'nuclear' ? 3 : 1);

// ---- nuclear weapon use -------------------------------------------------------------------------
// A nuclear weapon word plus an action word (launch, hit, detonate...), without planning/opinion wording.
const NUCLEAR_WEAPON = /\b(?:nuclear|atomic|thermonuclear|hydrogen)\s+(?:bombs?|weapons?|warheads?|missiles?|strikes?|attacks?|blasts?|explosions?|detonations?|devices?)\b|\b(?:nukes?|nuked|nuking|h-bombs?|icbms?|tactical nukes?)\b/i;
const NUCLEAR_ACTION = /\b(?:launch(?:ed|es|ing)?|fired?|detonat(?:ed|es|ing|ion)?|explod(?:ed|es|ing)?|hit(?:s|ting)?|struck|strikes?|attacks?|attacked|bombed|bombing|blast(?:ed)?|drop(?:ped|s|ping)?|used?|uses|landed|lands|impact(?:ed|s)?)\b/i;
const NUCLEAR_NOT_USE = /\b(?:no|not|never|without|den(?:y|ies|ied)|condemn\w*|denounc\w*|defend(?:s|ed|ing)?|protect(?:s|ed|ing|ion)?|expand(?:s|ed|ing|ion)?|build-?up|moderni[sz]\w*|deterren\w*|doctrine|policy|strategy|rhetoric|spar\w*|diplomat\w*|speech|remarks|interview|statement\w*|comments?|criticis\w*|criticiz\w*|accus\w*|reject\w*|dismiss\w*|slam\w*|false|hoax|rumou?rs?|satire|if|would|could|might|may|should|must|plans?|planned|planning|weighs?|weighing|mulls?|considers?|considering|threat(?:s|ens|ened|ening)?|warn(?:s|ed|ing)?|fears?|urges?|urged|urge|calls? for|called for|drills?|rehearsals?|exercises?|training|test(?:s|ed|ing)?|hypothetical|scenario|simulation|simulated|war games?|what if|what we know|live updates?|in maps|whether|analysis|explainer|opinion|preview|questions?|debate|speculat\w*|possib(?:le|ly)|potential|talks?|deals?|treaty|summit|sanctions?|plants?|power|energy|reactor\w*|facilit\w*|program\w*|capab\w*|capable|armed|stockpiles?|proliferat\w*|ban|controls?|shelters?|bunkers?|radiation|leak(?:s|ed|ing)?|anniversary|film|movie|game)\b/i;
const QUESTION_LEAD = /^(?:did|has|have|is|are|was|were|will|would|could|should|can|why|how|what|where|when|who)\b/i;

/** True when text reports a nuclear weapon actually launched, used, detonated or hitting somewhere. */
export function nuclearUse(text: string): boolean {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!NUCLEAR_WEAPON.test(t) || !NUCLEAR_ACTION.test(t)) return false;
  if (QUESTION_LEAD.test(t) || /\?\s*$/.test(t) || NUCLEAR_NOT_USE.test(t)) return false;
  return true;
}

/** True only when an AI check's JSON answer is a clear yes: a real nuclear attack or a real strike. */
const aiSaysReal = (out: unknown): boolean =>
  !!out && typeof out === 'object' && (out as { real?: unknown }).real === true;
/** True only when the AI check's JSON answer says the report is a real nuclear attack. */
export const aiConfirmsNuclear = aiSaysReal;
/** True only when the AI check's JSON answer says the report is a real strike that happened. */
export const aiConfirmsStrike = aiSaysReal;

// ---- strikes ------------------------------------------------------------------------------------
const STRIKE_TYPES = new Set(['airstrike', 'explosion', 'shelling', 'naval']);
// Talk, reaction, planning or background reporting: never a new strike alert.
const NOT_STRIKE = /\b(?:ceasefire (?:deal|talks?|agreement|plan|proposal|negotiations?|monitor\w*|hold\w*)|truce (?:deal|talks?|agreement)|peace (?:deal|talks)|prais(?:e|es|ed|ing)|hail(?:s|ed|ing)?|laud(?:s|ed|ing)?|applaud(?:s|ed|ing)?|congratulat(?:e|es|ed|ing|ions?)|commend(?:s|ed|ing)?|endors(?:e|es|ed|ing)|welcom(?:e|es|ed|ing)|thank(?:s|ed|ing)?|honou?r(?:s|ed|ing)?|tribut(?:e|es)|celebrat(?:e|es|ed|ing|ion|ions)|cheer(?:s|ed|ing)?|back(?:s|ing)|support(?:s|ed|ing)?|mock\w*|ridicul\w*|dismiss\w*|reject\w*|react(?:s|ed|ing|ion|ions)?|respond(?:s|ed|ing)?|response|outrage|backlash|uproar|justif\w*|legitim\w*|warrant\w*|repercussions?|fallout|aftermath|protest\w*|demonstrat\w*|rall(?:y|ies|ied)|vigil\w*|solidarity|sanctions?|condemn\w*|criticis\w*|criticiz\w*|spar\w*|diplomat\w*|united nations|security council|talk(?:s|ing)?|meeting|debate\w*|statement\w*|analysis|explainer|opinion|what we know|live updates?|latest|threat\w*|warns?|vows?|vowed|den(?:y|ies|ied)|defend(?:s|ed|ing)?|slams?|slammed|accus\w*|impeach\w*|high alert|huddles?|whether|urges?|calls? for|called for|question\w*|concerns?|worr\w*|fears?|plans?|planned|planning|considers?|weigh\w*|mulls?|prepare\w*|ready to|set to|poised|expected|would|could|might|may|if|scenario|simulation|simulated|hypothetical|drills?|rehearsals?|exercises?|video|photos?|in maps|prices?|markets?|stocks?)\b/i;
// Statements, denials, fact checks and commentary about strikes: never a new strike alert.
const STRIKE_STATEMENT = /\b(?:violat\w*|international law|not involved|not consulted|not part of|reject\w*|denounc\w*|fact[- ]?check|claims? about|footage|aftermath|marches?|marched|marching|gathers?|gathered|gathering|oppos\w*|tourists?|travel\w*|airlines?|prices?|markets?|stocks?|shares?|(?:are|is|were|was)\s+possible|full coverage|latest news|what happens next|what'?s next|misinformation|old video|blackout|power restored|embargo|general assembly|legality|discuss\w*|describes?|described|probe\w*|repel\w*|shoot(?:s|ing)? down)\b|\bden(?:y|ies|ied)\s+reports?\b|\b(?:calls?|called|describes?|described)\b[^.]{0,60}\bescalat\w*|\bcalls?\b[^.]{0,40}\b(?:strikes?|airstrikes?|attacks?)\b|\b(?:says?|said|claims?|claimed|discuss\w*|describes?|described)\b[^.]{0,30}\b(?:strikes?|airstrikes?|attacks?|bombing|shelling)\b[^.]{0,50}\b(?:were|was|are|is)\b|\b(?:says?|said)\s+(?:it\s+|they\s+)?(?:killed|repelled|downed)\b|\b(?:flights?|airlines?)\s+(?:resume\w*|return\w*|normal)\b|\bwatch:/i;
// A plane or drone that was downed, intercepted or repelled is not a strike on a place.
const INTERCEPT = /\b(?:downed|shot down|shoot(?:s|ing)? down|intercept(?:s|ed|ing)?|repel(?:s|led|ling)?)\b/i;
// Weaker clues that only block the keyword fallback when the AI did not call the event a strike.
const TALK_ONLY = /\b(?:calls?|called|faces?|facing|mounting|backs?|backing|evidence|slams?|slammed|worried|dwindle|disrupt\w*|ripple\w*|congress|senate|lawmakers|update[sd]?|live)\b/i;
// A headline that itself reports a strike: an actor attacks or a strike hits / kills.
const STRIKE_ACTOR = /\b(?:U\.?S\.?|United States|American|Russia|Russian|Israel|Israeli|Ukraine|Ukrainian|Iran|Iranian|NATO|Turkey|Turkish|China|Chinese|Saudi|Sudanese|Myanmar|Ethiopia|Ethiopian|Pakistan|India|Syria|Syrian|Iraq|Yemen|Houthis?|Moscow|Kyiv|Washington)\s+(?:(?:say|says|said)\s+(?:they|it)\s+)?(?:airstrikes?|air strikes?|missile strikes?|drone strikes?|strikes?|struck|hits?|bombed|bombards?|bombarding|bombs?|shells?|shelled|shelling|attacks?|attacked|launches?|launched|fires?|fired|pounds?|pounded|pounding|raids?|raided|blitz\w*)\b/i;
const STRIKE_EVENT = /\b(?:airstrikes?|air strikes?|missile strikes?|drone strikes?|strikes?|shelling|bombing|bombardment|blast|explosion)\s+(?:hits?|kills?|killed|injures?|injured|wounds?|wounded|destroys?|destroyed|damages?|damaged|targets?|targeted|on|in)\b|\b(?:explosions?|blasts?)\s+(?:heard|reported)\b|\b(?:dead|killed|kills?|injured|injures?|wounded|wounds?)\b[^.]{0,60}\b(?:airstrikes?|air strikes?|missile strikes?|drone strikes?|strikes?|struck|shelling|bombing|bombardment|blast|explosion)\b/i;

/**
 * True only when a saved report really describes a new strike, not diplomacy, reactions, threats or plans.
 * AI strike types pass unless the headline is clearly about talk; other types need strike words in the headline.
 */
export function isStrikeReport(e: Pick<Ev, 'title' | 'summary' | 'type' | 'power'>): boolean {
  if (e.power) return false;
  const title = e.title ?? '';
  if (QUESTION_LEAD.test(title.trim()) || /\?\s*$/.test(title)) return false;
  if (NOT_STRIKE.test(title) || STRIKE_STATEMENT.test(title)) return false;
  // A clear hit with deaths or damage outranks soft talk clues (an official quoted at the end, a flight note).
  const strongHit = STRIKE_HIT_EVENT.test(`${title}. ${e.summary ?? ''}`);
  if (INTERCEPT.test(title)) return false;
  if (!strongHit && (STRIKE_TALK.test(title) || STRIKE_AFTER.test(title) || OFFICIAL_SPEAKS.test(title))) return false;
  if (TALK_ONLY.test(title)) return false;
  if (STRIKE_TYPES.has((e.type ?? '').toLowerCase())) return true;
  return strongHit || STRIKE_ACTOR.test(title) || STRIKE_EVENT.test(title);
}

// ---- map symbol: a strike that happened vs talk about a strike ---------------------------------
// Words that usually mean the story is about a strike, not a new strike that happened.
const STRIKE_TALK = /\b(?:famil(?:y|ies)|tourists?|residents?|stuck|flights?|travel\w*|expats?|prices?|markets?|stocks?|impeach\w*|prais(?:e|es|ed|ing)|hail(?:s|ed|ing)?|laud(?:s|ed|ing)?|applaud(?:s|ed|ing)?|congratulat\w*|commend\w*|endors\w*|welcom\w*|thank\w*|honou?r\w*|tribut\w*|celebrat\w*|cheer\w*|back(?:s|ing)|support(?:s|ed|ing)?|condemn\w*|criticis\w*|criticiz\w*|slam\w*|accus\w*|react\w*|respond\w*|response|reaction\w*|outrage|backlash)\b/i;
// A leader or official speaking from the start of the headline ("Trinidad and Tobago PM says ..."),
// unless the rest of the headline reports a strike that hit, killed or damaged.
const OFFICIAL_SPEAKS = /^(?:the\s+)?(?:[\w'’.\-]+\s+){0,4}(?:prime\s+minister|foreign\s+minister|defen[cs]e\s+minister|ministers?|presidents?|pm|leaders?|officials?|spokes\w*|envoys?|ambassadors?|lawmakers?|congressman|congresswoman|senators?|governors?|mayors?)\b[^.]{0,80}\b(?:says?|said|tells?|told|claims?|claimed|denies|denied|rejects?|rejected|demands?|demanded|asks?|asked|urges?|urged|defends?|defended|condemns?|condemned|slams?|slammed|accuses?|accused|warns?|warned|vows?|vowed|praises?|praised|hails?|hailed|welcomes?|welcomed|backs?|backed)\b/i;
const STRIKE_PLAN = /\b(?:would|could|might|may|if|whether|plans?|planned|planning|weighs?|weighing|considers?|considering|mulls?|threat\w*|warns?|warned|fears?|urges?|urged|expected|poised|ready to|set to|possible|possibly|potential|speculat\w*|analysis|explainer|opinion|preview|hypothetical|scenario|simulation|war games?)\b/i;
const STRIKE_AFTER = /\b(?:after|following|amid|over|since|before|despite)\s+(?:[\w'.]+\s+){0,3}(?:airstrikes?|air strikes?|drone strikes?|missile strikes?|strikes?|struck|attacks?|bombing|shelling)\b/i;
const STRIKE_MENTION = /\b(?:airstrikes?|air strikes?|drone strikes?|missile strikes?|strikes?|struck|striking|shelling|shelled|bombard\w*|bombing|bombed|bombs?|blasts?|explosions?|attack(?:s|ed|ing)?|raids?|raided|missiles?|rockets?|drones?|warplanes?|jets?)\b/i;
const STRIKE_HIT_EVENT = /\b(?:airstrikes?|air strikes?|missile strikes?|drone strikes?|strikes?|struck|shelling|bombing|bombardment|blast|explosions?)\s+(?:hits?|rocks?|kills?|killed|injures?|injured|wounds?|wounded|destroys?|destroyed|damages?|damaged|targets?|targeted|sinks?|sunk)\b|\b(?:missiles?|drones?|rockets?|shells?|bombs?|warplanes?|jets?|aircraft)\s+(?:strike|strikes|struck|hit|hits|kill|kills|killed|target|targets|targeted|attack|attacks|attacked|bomb|bombs|bombed|shell|shells|shelled)\b|\b(?:dead|killed|kills?|injured|injures?|wounded|wounds?)\b[^.]{0,60}\b(?:airstrikes?|air strikes?|missile strikes?|drone strikes?|strikes?|struck|shelling|bombing|bombardment|blast|explosions?)\b|\b(?:explosions?|blasts?)\s+(?:heard|reported|rock|shook|hit|at|in)\b|\b(?:bombs?|missiles?|airstrikes?|drones?)\s+(?:started |began |were )?fall(?:ing)?\b|\b(?:fires?|fired|launches?|launched)\s+(?:\w+\s+){0,3}(?:missiles?|rockets?|drones?|airstrikes?|air strikes?)\s+(?:at|on|into|toward)\b|\b(?:rocked|shaken|rattled)\s+by\s+(?:explosions?|blasts?|strikes?|shelling|bombing)\b|\b(?:explosions?|blasts?)\s+(?:rock(?:ed|s)?|shak(?:e|es|ing)|shook)\b/i;

export type StrikeLook = 'explosion' | 'missile';

/**
 * Symbol for a report on the map. A strike that happened gets a clean explosion; a story that is
 * only about a strike (reactions, talks, plans, protests, questions) gets a missile.
 */
export function strikeLook(e: Pick<Ev, 'title' | 'summary' | 'type' | 'power'>): StrikeLook | null {
  if (e.power) return null;
  const title = e.title ?? '';
  const text = `${title}. ${e.summary ?? ''}`;
  if (!STRIKE_MENTION.test(text) && !STRIKE_ACTOR.test(title) && !STRIKE_EVENT.test(title)) return null;
  if (INTERCEPT.test(title)) return null;
  if (QUESTION_LEAD.test(title.trim()) || /\?\s*$/.test(title)) return 'missile';
  if (STRIKE_PLAN.test(title)) return 'missile';
  const strongHit = STRIKE_HIT_EVENT.test(text);
  if (NOT_STRIKE.test(title) || STRIKE_STATEMENT.test(title)) return 'missile';
  if (!strongHit && (STRIKE_TALK.test(text) || STRIKE_AFTER.test(title) || OFFICIAL_SPEAKS.test(title))) return 'missile';
  if (strongHit) return 'explosion';
  if (STRIKE_ACTOR.test(title) || STRIKE_EVENT.test(title)) return 'explosion';
  return 'missile';
}

/** Link that opens the app on the map at a report's place. Phone notification taps use it. */
export function mapLink(e: Pick<Ev, 'id' | 'lat' | 'lon'>): string {
  return `/?ev=${encodeURIComponent(e.id)}&lat=${Number(e.lat).toFixed(4)}&lon=${Number(e.lon).toFixed(4)}`;
}

// ---- same story from several outlets -----------------------------------------------------------
const STORY_STOP = new Set('the a an and or but of to in on at for from with by as is are was were be been being has have had do does did will would could should may might can it its this that these those after before over under amid into about against during new says say said report reports update updates live latest'.split(' '));

/** Content words of a headline, sorted, so small edits and source suffixes still match the same story. */
export function storySignature(title: string): string[] {
  const t = (title ?? '').toLowerCase().replace(/\s+[-–—]\s+[^-–—]{2,60}$/, ' ').replace(/[^a-z0-9]+/g, ' ');
  return [...new Set(t.split(' ').filter((w) => w.length > 2 && !STORY_STOP.has(w)))].sort();
}

/** True when two headline signatures describe the same story. */
export function sameStory(a: string[], b: string[]): boolean {
  if (!a.length || !b.length) return false;
  const sa = new Set(a), sb = new Set(b);
  let common = 0;
  for (const w of sb) if (sa.has(w)) common++;
  const union = sa.size + sb.size - common;
  const min = Math.min(sa.size, sb.size);
  return (union > 0 && common / union >= 0.6) || (common >= 3 && common / min >= 0.65);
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
      title: '☢ NUCLEAR ALERT', body: clip(title), url: mapLink(e),
    };
  }
  const c = conflictFor(e);
  const conflictKey = c?.id ?? e.conflict ?? '';
  const cell = `${Math.round(e.lat * 10)}|${Math.round(e.lon * 10)}`;
  if (cubaLanding([e], now, hours) || usaLanding(e)) {
    return {
      kind: 'invasion', key: `invasion|${conflictKey}|${cell}`, eventId: e.id, tag: `invasion-${conflictKey}-${cell}`,
      title: `Ground invasion reported: ${e.country || 'unknown'}`, body: clip(title), url: mapLink(e),
    };
  }
  if (isStrikeReport(e)) {
    const near = c?.id === 'cuba' || sameCountry(e.country ?? '', 'Cuba') || sameCountry(e.country ?? '', 'United States') || inCuba(e);
    const kind: NotifyKind = near ? 'cuba' : 'world';
    return {
      kind, key: `${kind}|${conflictKey}|${cell}`, eventId: e.id, tag: `${kind}-${conflictKey}-${cell}`,
      title: `New strike: ${e.country || 'unknown'}`, body: clip(title), url: mapLink(e),
    };
  }
  return null;
}
