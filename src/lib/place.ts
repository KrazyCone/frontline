import type { Strike } from '../types';
import { conflictFor } from './conflicts';

/**
 * Placement fixes for US–Cuba stories.
 * The AI triage picks coordinates from the headline, but it sometimes puts US reactions in Cuba
 * and puts Cuba strikes at the country centre or in Washington. These rules pin clear cases:
 * - American Cuban / Cuban American celebrations, protests and statements -> US city (often Florida)
 * - US strikes on Cuba -> the named Cuban port/city, else Havana port
 */
export type PlaceInput = {
  title: string;
  summary?: string;
  lat: number;
  lon: number;
  country?: string;
  conflict?: string;
  type?: string;
};
export type PlaceFix = { lat: number; lon: number; country: string };

type Spot = { name: string; lat: number; lon: number; port?: { lat: number; lon: number } };

// Port coordinates are used for strikes on these places unless the text names a different target.
const CUBA_SPOTS: Spot[] = [
  { name: 'santiago de cuba', lat: 20.0247, lon: -75.8219, port: { lat: 19.97, lon: -75.86 } },
  { name: 'santiago', lat: 20.0247, lon: -75.8219, port: { lat: 19.97, lon: -75.86 } },
  { name: 'san antonio de los banos', lat: 22.8911, lon: -82.5036 },
  { name: 'santa cruz del sur', lat: 20.71, lon: -77.99 },
  { name: 'isabela de sagua', lat: 22.81, lon: -80.07 },
  { name: 'sagua la grande', lat: 22.8067, lon: -80.0756, port: { lat: 22.81, lon: -80.07 } },
  { name: 'cienaga de zapata', lat: 22.3, lon: -81.4 },
  { name: 'puerto padre', lat: 21.31, lon: -76.85 },
  { name: 'sancti spiritus', lat: 21.9297, lon: -79.4425 },
  { name: 'santa clara', lat: 22.4069, lon: -79.9647 },
  { name: 'nueva gerona', lat: 21.8853, lon: -82.8014 },
  { name: 'pinar del rio', lat: 22.4122, lon: -83.6969 },
  { name: 'cayo largo', lat: 21.63, lon: -81.47 },
  { name: 'cayo coco', lat: 22.37, lon: -78.48 },
  { name: 'las tunas', lat: 20.9617, lon: -76.9511 },
  { name: 'camaguey', lat: 21.3808, lon: -77.9169 },
  { name: 'manzanillo', lat: 20.3417, lon: -77.1167, port: { lat: 20.34, lon: -77.12 } },
  { name: 'guantanamo bay', lat: 19.9, lon: -75.16, port: { lat: 19.9, lon: -75.16 } },
  { name: 'guantanamo', lat: 20.0217, lon: -75.2092, port: { lat: 19.9, lon: -75.16 } },
  { name: 'bahia honda', lat: 22.99, lon: -83.16 },
  { name: 'la coloma', lat: 22.24, lon: -83.57 },
  { name: 'caibarien', lat: 22.52, lon: -79.47 },
  { name: 'tunas de zaza', lat: 21.63, lon: -79.55 },
  { name: 'antilla', lat: 20.83, lon: -75.75 },
  { name: 'nuevitas', lat: 21.5453, lon: -77.2644, port: { lat: 21.55, lon: -77.27 } },
  { name: 'cardenas', lat: 23.0428, lon: -81.2036, port: { lat: 23.04, lon: -81.2 } },
  { name: 'varadero', lat: 23.1394, lon: -81.2861 },
  { name: 'matanzas', lat: 23.0411, lon: -81.5775, port: { lat: 23.05, lon: -81.575 } },
  { name: 'cienfuegos', lat: 22.1461, lon: -80.4356, port: { lat: 22.1167, lon: -80.45 } },
  { name: 'trinidad', lat: 21.8019, lon: -79.9842, port: { lat: 21.75, lon: -79.98 } },
  { name: 'casilda', lat: 21.75, lon: -79.98 },
  { name: 'mariel', lat: 22.9894, lon: -82.7536, port: { lat: 22.99, lon: -82.75 } },
  { name: 'habana', lat: 23.1136, lon: -82.3666, port: { lat: 23.1383, lon: -82.3556 } },
  { name: 'havana', lat: 23.1136, lon: -82.3666, port: { lat: 23.1383, lon: -82.3556 } },
  { name: 'holguin', lat: 20.8872, lon: -76.2631 },
  { name: 'gibara', lat: 21.11, lon: -76.13 },
  { name: 'baracoa', lat: 20.35, lon: -74.5 },
  { name: 'bayamo', lat: 20.3792, lon: -76.6436 },
  { name: 'moron', lat: 22.11, lon: -78.63 },
  { name: 'artemisa', lat: 22.8136, lon: -82.7597 },
  { name: 'moa', lat: 20.65, lon: -74.94 },
  { name: 'banes', lat: 20.96, lon: -75.72 },
  { name: 'cuba', lat: 23.1383, lon: -82.3556, port: { lat: 23.1383, lon: -82.3556 } },
];

const US_SPOTS: Spot[] = [
  { name: 'miami international airport', lat: 25.7959, lon: -80.287 },
  { name: 'fort lauderdale', lat: 26.1224, lon: -80.1373 },
  { name: 'west palm beach', lat: 26.7153, lon: -80.0534 },
  { name: 'little havana', lat: 25.765, lon: -80.219 },
  { name: 'miami beach', lat: 25.7907, lon: -80.13 },
  { name: 'jacksonville', lat: 30.3322, lon: -81.6557 },
  { name: 'philadelphia', lat: 39.9526, lon: -75.1652 },
  { name: 'new orleans', lat: 29.9511, lon: -90.0715 },
  { name: 'los angeles', lat: 34.0522, lon: -118.2437 },
  { name: 'washington', lat: 38.9072, lon: -77.0369 },
  { name: 'homestead', lat: 25.4687, lon: -80.4776 },
  { name: 'key west', lat: 24.5551, lon: -81.78 },
  { name: 'charlotte', lat: 35.2271, lon: -80.8431 },
  { name: 'elizabeth', lat: 40.664, lon: -74.2107 },
  { name: 'union city', lat: 40.7795, lon: -74.0238 },
  { name: 'newark', lat: 40.7357, lon: -74.1724 },
  { name: 'atlanta', lat: 33.749, lon: -84.388 },
  { name: 'orlando', lat: 28.5383, lon: -81.3792 },
  { name: 'houston', lat: 29.7604, lon: -95.3698 },
  { name: 'chicago', lat: 41.8781, lon: -87.6298 },
  { name: 'miami', lat: 25.7617, lon: -80.1918 },
  { name: 'tampa', lat: 27.9506, lon: -82.4572 },
  { name: 'boston', lat: 42.3601, lon: -71.0589 },
  { name: 'doral', lat: 25.8195, lon: -80.3553 },
  { name: 'kendall', lat: 25.6793, lon: -80.3173 },
  { name: 'hialeah', lat: 25.8576, lon: -80.2781 },
  { name: 'new york', lat: 40.7128, lon: -74.006 },
];
const US_STATE_ONLY = /\b(?:florida|new jersey|texas|california|georgia|illinois|massachusetts|pennsylvania|north carolina|louisiana)\b/;

const PORT_WORD = /\b(?:ports?|harbou?rs?|docks?|terminals?|piers?|shipyards?|marinas?|bays?|shipping)\b/;
const NOT_PORT_TARGET = /\b(?:airports?|air bases?|airbases?|airfields?|air stations?|naval (?:base|station)|base|barracks|refiner(?:y|ies)|oil|power (?:plant|station)|grid|radar|depot|factory|warehouse|hospital|hotel|bridge|road|highway)\b/;

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// "Trinidad and Tobago" is a country, not the Cuban city of Trinidad.
const NOT_TT = '(?!\\s+(?:and|&)\\s+tobago)';
const spotRe = (name: string) => new RegExp(`\\b${escape(name).replace(/\s+/g, '\\s+')}${name === 'trinidad' ? NOT_TT : ''}\\b`);

const US_CUBANS = /\b(?:american[- ]cubans?|cuban[- ]americans?|cuban (?:exiles?|diaspora|community)|cuban community in (?:the )?(?:us|u\.s\.?|united states)|cubans? (?:living )?(?:in|across) (?:the )?(?:us|u\.s\.?|united states))(?!\w)/;
const REACTION = /\b(?:celebrat\w*|cheer\w*|joy\w*|rally|rallies|protest\w*|demonstrat\w*|march\w*|vigil\w*|gather\w*|react\w*|reaction\w*|support\w*|solidarity|wave\w*|flag\w*|honk\w*|part(?:y|ies)|festiv\w*|pray\w*|worr(?:y|ied|ies)|fear\w*|anxious|wait\w*|hope\w*|condemn\w*|oppos\w*|demand\w*|urge\w*|brace\w*|stockpil\w*|prais\w*|hail\w*|laud\w*|applaud\w*|congratulat\w*|commend\w*|thank\w*|welcome\w*|honou?r\w*|endors\w*|backs?|backed|backing)\b/;
const AFFECTED = /\b(?:disrupt\w*|cancel\w*|suspend\w*|divert\w*|diversion\w*|flights?|airport|travelers?|airlines?|stranded|evacuat\w*)\b/;
const US_PLACE_RE = new RegExp([...US_SPOTS.map((s) => s.name), 'florida', 'new jersey', 'texas', 'california', 'georgia', 'illinois', 'massachusetts', 'pennsylvania', 'north carolina', 'louisiana'].sort((a, b) => b.length - a.length).map((n) => `\\b${escape(n).replace(/\s+/g, '\\s+')}\\b`).join('|'));

const ATTACK = /\b(?:strikes?|struck|airstrikes?|air strikes?|missile strikes?|missiles?|drone strikes?|bombing|bombed|bombs?|attack(?:s|ed)?|hits?|hit|shelling|shelled|assault|blasts?|explosions?)\b/;
const CUBA_RE = /\b(?:cuba|cuban|cuba's)\b|havana|la habana|guantanamo|santiago de cuba|cienfuegos|mariel|matanzas|nuevitas|holguin|camaguey/i;
const ATTACK_TYPE = /air|strike|explosion|shell|missile|drone|bomb/i;
const US_ACTOR = /(?:\bus\b|\bu\.s\.?(?!\w)|\bunited states\b|\bamerican\b|\bpentagon\b|\btrump\b)/;
const US_POLITICAL = /\b(?:house democrats?|house republicans?|senate|senators?|congress\w*|lawmakers?|white house|state department|pentagon|trump|biden|rubio|democrats?|republicans?|us officials?|u\.s\. officials?|administration)\b/;
const POLITICS_REACTION = /\b(?:says?|said|tells?|told|announc\w*|plans?|planned|planning|calls?|called|caucus|emergency|brief\w*|hearing|vote|bill|statement|remarks|address|speech|press|conference|investigat\w*|probe|sanctions?|measures?|response|responds?|weigh\w*|mulls?|consider\w*|asks?|asked|wants?|warn\w*|prais\w*|hail\w*|laud\w*|applaud\w*|congratulat\w*|commend\w*|thank\w*|welcome\w*|honou?r\w*|endors\w*|backs?|backed|backing|support\w*)\b/;
// Titles where someone is talking or reacting rather than reporting a strike that just happened.
const STRIKE_TALK_TITLE = /\b(?:prais\w*|hail\w*|laud\w*|applaud\w*|congratulat\w*|commend\w*|backs?|backed|backing|support\w*|thank\w*|welcome\w*|honou?r\w*|endors\w*|celebrat\w*|cheer\w*|condemn\w*|criticiz\w*|criticis\w*|slams?|slammed|accus\w*|defend\w*|den(?:y|ies|ied)|vows?|vowed|vowing|warns?|warned|warning|urges?|urged|urging|calls? for|called for|calling for|says?|said|saying|tells?|told|statements?|announc\w*|remarks?|speech|interview|reacts?|reacted|reaction\w*|responds?|responded|response|debate\w*|talks?|meeting|calls?|called|reject\w*|denounc\w*|violat\w*|international law|fact[- ]?check|claims? about|footage|aftermath|protest\w*|demonstrat\w*|march\w*|gather\w*|rall(?:y|ies)|oppos\w*|airlines?|flights?|tourists?|travel\w*|tourism|cruise\w*|prices?|oil prices?|markets?|stocks?|shares?|possible|possibility|could|might|would|whether|united nations|security council|pray\w*|stuck|couples?|question\w*|legality|what we know|live updates?|explainer|analysis|opinion|full coverage|latest(?: news)?|in maps|watch:|video|photos?|embargo|blackout|misinformation|probe\w*|describe\w*|discuss\w*|general assembly|repel\w*|shoot(?:s|ing)? down)\b/i;
const TRINIDAD_TOBAGO = /\btrinidad\s+(?:and|&)\s+tobago\b/i;
const WASHINGTON = { lat: 38.9072, lon: -77.0369 };
const CUBA_TARGET_RE = new RegExp(`\\b(?:${CUBA_SPOTS.map((s) => escape(s.name).replace(/\s+/g, '\\s+') + (s.name === 'trinidad' ? NOT_TT : '')).join('|')})\\b`);
const DIRECT_ACTION = /\b(?:launches?|launched|conducts?|conducted|carries out|carried out|strikes?|airstrikes?|struck|attacks?|attacked|bombs?|bombed|hits?|hit)\b/;
const SOFT_BEFORE = /\b(?:says?|said|warns?|warned|threatens?|threatened|urges?|urged|calls?|called|plans?|planned|planning|weighs?|weighing|could|might|may|possible|condemn\w*|slam\w*|blast\w*|criticiz\w*|react\w*|celebrat\w*|rally|protest\w*|gather\w*|asks?|asked|wants?|mulls?|considers?|prais\w*|hail\w*|laud\w*|applaud\w*|congratulat\w*|commend\w*|backs?|backed|backing|support\w*|thank\w*|welcome\w*|honou?r\w*|endors\w*|defend\w*|vows?|vowed|if|whether)\b/;

/** True when the headline itself announces a US strike action on Cuba (not a reaction or a plan). */
function strikeActionTitle(title: string): boolean {
  const m = /^(?:the\s+)?(?:us|u\.s\.?|american|pentagon|trump|white house)\s+(.{1,90})$/.exec(title);
  if (!m) return false;
  const rest = m[1];
  const act = DIRECT_ACTION.exec(rest);
  if (!act) return false;
  if (SOFT_BEFORE.test(rest.slice(0, act.index))) return false;
  return CUBA_TARGET_RE.test(rest.slice(act.index));
}

function findSpot(text: string, spots: Spot[]): Spot | undefined {
  return spots.find((s) => spotRe(s.name).test(text));
}

/** The closest matching fixed placement for a US–Cuba story, or null when the AI coordinates should stay. */
export function placementFix(e: PlaceInput): PlaceFix | null {
  const title = norm(e.title);
  const text = norm(`${e.title} ${e.summary ?? ''}`);
  const cubaRelated = CUBA_RE.test(text) || conflictFor({ title: e.title, country: e.country ?? '', conflict: e.conflict })?.id === 'cuba' || /^cuba$/i.test((e.country ?? '').trim());
  if (!cubaRelated) return null;
  // Questions and speculation are not planted on a Cuban port.
  if (/^(?:did|has|have|is|are|was|were|will|would|could|should|can|why|how|what|where|when|who)\b/i.test(e.title.trim()) || /\?\s*$/.test(e.title.trim())) return null;

  // 1. American Cuban / Cuban American reactions and US-based stories belong in the US city, not Cuba.
  // Decide from the headline, so a strike story that only mentions Miami flights in its summary stays on the port.
  const directStrike = strikeActionTitle(title);
  // A third-country story that only mentions Trinidad and Tobago is not a strike in Cuba.
  if (TRINIDAD_TOBAGO.test(title) && !directStrike) return { lat: 10.6667, lon: -61.5167, country: 'Trinidad and Tobago' };
  // A direct US strike headline with a trailing attribution ("..., Trump says") still pins to Cuba.
  const talk = !directStrike && STRIKE_TALK_TITLE.test(title);
  if (!directStrike) {
    const usDiaspora = US_CUBANS.test(title) || (US_PLACE_RE.test(title) && (REACTION.test(title) || AFFECTED.test(title) || /\bcuban\w*\b/.test(title)));
    const usPolitics = US_POLITICAL.test(title) && (REACTION.test(title) || POLITICS_REACTION.test(title));
    if (usDiaspora || usPolitics) {
      const spot = findSpot(text, US_SPOTS);
      if (spot) return { lat: spot.lat, lon: spot.lon, country: 'United States' };
      if (US_STATE_ONLY.test(title) || US_CUBANS.test(title)) return { lat: 25.7617, lon: -80.1918, country: 'United States' };
      if (usPolitics) return { lat: WASHINGTON.lat, lon: WASHINGTON.lon, country: 'United States' };
    }
  }

  // 2. US strikes on Cuba go on the named target (port first), else Havana port.
  const attackInTitle = ATTACK.test(title);
  const usActor = US_ACTOR.test(title);
  if (!talk && usActor && attackInTitle) {
    const spot = findSpot(text, CUBA_SPOTS);
    if (!spot) return { lat: 23.1383, lon: -82.3556, country: 'Cuba' };
    if (PORT_WORD.test(text) && spot.port) return { lat: spot.port.lat, lon: spot.port.lon, country: 'Cuba' };
    if (NOT_PORT_TARGET.test(text)) return { lat: spot.lat, lon: spot.lon, country: 'Cuba' };
    const target = spot.port ?? spot;
    return { lat: target.lat, lon: target.lon, country: 'Cuba' };
  }
  if (!talk && (attackInTitle || ATTACK_TYPE.test(e.type ?? ''))) {
    const spot = findSpot(text, CUBA_SPOTS);
    if (spot) {
      const target = !NOT_PORT_TARGET.test(text) && spot.port ? spot.port : spot;
      return { lat: target.lat, lon: target.lon, country: 'Cuba' };
    }
  }
  return null;
}

/** Return the event with corrected coordinates/country, or the same object when nothing changes. */
export function refineEventPlacement<T extends PlaceInput>(e: T): T {
  const fix = placementFix(e);
  if (!fix) return e;
  if (Math.abs(fix.lat - e.lat) < 0.004 && Math.abs(fix.lon - e.lon) < 0.004 && (e.country ?? '') === fix.country) return e;
  return { ...e, ...fix };
}

const cellOf = (p: { lat: number; lon: number }) => `${Math.round(p.lat * 10)}|${Math.round(p.lon * 10)}`;

/** Keep a frozen strike's headline, but correct where the clicked dot sits on the map. */
export function refineStrikePlacement(s: Strike): Strike {
  const best = refineEventPlacement(s.best);
  return best === s.best ? s : { ...s, best, cell: cellOf(best) };
}

