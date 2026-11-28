// Garage / track-select data for the UI: the 20 driver heroes, 8 kart bodies and 3 tracks,
// localized (ka + en). Pure data + helpers (no DOM), importable in Node.
//
// Hero and body data comes from the render modules (characters.js / kart-bodies.js: plain
// data exports, the three.js builders there are not called from here); tracks from the sim
// registry. Hero names stay as designed (original names); the ticker is shown as plain text
// in our own lettering only (ART.md section 0).
//
//   HEROES                 [{id, ticker, name, species, colors, prop, personality, taunt}]
//   BODIES                 [{id, name, description}]
//   TRACK_LIST             [{id, theme, laps, colors:{a,b,c,ink}}]
//   heroInfo(lang, id)     -> {id, ticker, name, personality, taunt, colors, species, prop, index}
//   bodyInfo(lang, id)     -> {id, name, description, index}
//   trackInfo(lang, id)    -> {id, theme, name, sub, laps, colors, index}
//   sanitizeSelection(l)   -> full livery {character, body, color, coin, number}
//   sanitizeTrackId(id)    -> one of TRACK_IDS
//   stepIndex(i, d, n)     -> wrapped carousel index

import { CHARACTERS, characterById } from '../render/characters.js';
import { KART_BODIES } from '../render/kart-bodies.js';
import { TRACKS, DEFAULT_TRACK_ID } from '../sim/tracks/index.js';
import { sanitizeLivery } from './format.js';

export const HEROES = CHARACTERS;
export const HERO_IDS = CHARACTERS.map((c) => c.id);
export const BODIES = KART_BODIES;
export const BODY_IDS = KART_BODIES.map((b) => b.id);
export const DEFAULT_HERO = characterById('frogo')?.id || HERO_IDS[0];
export const DEFAULT_BODY_ID = BODY_IDS.includes('classic') ? 'classic' : BODY_IDS[0];

/** Card colours per track theme (ART.md section 1 palettes). */
export const TRACK_COLORS = {
  lake: { a: '#3aa8ff', b: '#5fcf3a', c: '#2fc3e8', ink: '#1b1030', glow: '#ffd21f' },
  moon: { a: '#05051a', b: '#b9b6c8', c: '#61f3ff', ink: '#1b1030', glow: '#ff8c1a' },
  city: { a: '#0b0326', b: '#ff2fb4', c: '#22e6ff', ink: '#1b1030', glow: '#b6ff2b' },
};

export const TRACK_LIST = TRACKS.map((t) => ({
  id: t.id,
  theme: t.theme || 'lake',
  laps: t.laps || 3,
  colors: TRACK_COLORS[t.theme || 'lake'] || TRACK_COLORS.lake,
}));
export const TRACK_IDS_UI = TRACK_LIST.map((t) => t.id);

const KA_PERSONALITY = {
  doge: 'უსაზღვროდ მხიარული; ყოველ შეჯახებას ახალ მეგობრობად თვლის.',
  shib: 'დისციპლინირებული პატარა მეომარი: გასწრებამდე თავს დაგიკრავს.',
  pepe: 'ტკბილხმიანი გუბის მომღერალი, უკანა სარკეში კოცნებს აგზავნის.',
  bonk: 'ხმაურიანი, ხტუნია მებრძოლი: ჯერ ურტყამს, კითხვებს არასდროს სვამს.',
  wif: 'მშვიდი, მყუდრო ლეკვი; ქუდი არაფრით ძვრება.',
  floki: 'ხმამაღალი ვიკინგი ლეკვი, სწორ მონაკვეთებზე მეზღვაურულ სიმღერებს მღერის.',
  brett: 'მოდუნებული ლურჯი ბლობი, ერთი ხელით მართავს და არასდროს ჩქარობს.',
  popcat: 'აჩქარებული კატა: ყოველ ბიძგზე პირი უზარმაზარ O-დ ეღება.',
  mog: 'იმდენად მაგარია, რომ არ ახამხამებს; გასწრებისას პიქსელური სათვალე ეშვება.',
  mew: 'პაწაწინა, თავაზიანი და ფარულად დაუნდობელი. საჭეს ძლივს წვდება.',
  turbo: 'სპორტდარბაზის გომბეშო, ყოველ საკონტროლო წერტილზე კუნთებს აჩვენებს.',
  fwog: 'პაწია, უცნაური ბაყაყი: თვალები სხვადასხვა მხარეს, მაგრამ მუდამ სწორ ხაზზეა.',
  neiro: 'ფუმფულა ლეკვი, სულ ლოყებია; ისე იქნევს კუდს, რომ კარტი ირყევა.',
  pnut: 'ნერვიული ციყვი: თავის არაქისს იცავს და გაუჩერებლად ჭიკჭიკებს.',
  moodeng: 'ფუმფულა პატარა ბეჰემოთი, თავხედი და მკბენარა, სავარძელში ხტუნავს.',
  pengu: 'მრგვალი, მხიარული მოსრიალე პინგვინი, ნახტომებზე ფრთებს იქნევს.',
  goat: 'თვითგამოცხადებული ყველა დროის საუკეთესო; პაწია გვირგვინი მუდამ მოღრეცილი აქვს.',
  not: 'მოცინარი ოქროს მონეტა ლაფშისებრი ხელებით; საჭეზე თითებს აკაკუნებს.',
  dogs: 'ხელით დახატული ძაღლი მოცახცახე მელნის ხაზებით, ხროვის ერთგული.',
  fart: 'მეგობრული მწვანე ღრუბელი: იცინის და უვნებელ კვალს ტოვებს.',
};

const KA_TAUNT = {
  doge: 'ძალიან სწრაფი. ძალიან პირველი. ვაუ!',
  shib: 'ჩემი ტრაექტორია შენს ხმალზე ბასრია!',
  pepe: 'მუაჰ! ფინიშზე შევხვდებით... ზურგიდან.',
  bonk: 'ბონკ! ნელ ზოლში გადადი!',
  wif: 'ქუდი რჩება. ლიდერობაც ჩემია.',
  floki: 'დიდი დარბაზისკენ, შიდა ხაზით!',
  brett: 'მშვიდად, ძმაო. ოდესმე დამეწევი.',
  popcat: 'პოპ! პოპ! პოპ!',
  mog: 'შეეგუე.',
  mew: 'მიუ.',
  turbo: 'ფეხების დღე ამართლებს!',
  fwog: 'რა?',
  neiro: 'პატარა ვარ, მაგრამ სწრაფი!',
  pnut: 'ჩემს არაქისს ხელი არ ახლო!',
  moodeng: 'წყლის ზონა, გზა მომეცით!',
  pengu: 'მარცხნივ, მარჯვნივ და შენს გვერდით!',
  goat: 'ყველა. დროის. საუკეთესო.',
  not: 'ახლოსაც არა!',
  dogs: 'ვაფ. მოსაგებად დახატული.',
  fart: 'მერე გიყნოსავ!',
};

// Short card names (one line at 14 px on a 4-column grid); the description says the rest.
const EN_BODY_SHORT = { barrel: 'Barrel', cart: 'Cart', chair: 'Chair' };
const KA_BODY = {
  classic: ['კლასიკა', 'მსხვილი კარტი დიდი ბამპერით და უკანა ფრთით.'],
  rocket: ['რაკეტა', 'პატარა მულტ-რაკეტა ფარფლებით და ცეცხლოვანი საქშენით.'],
  bathtub: ['აბაზანა', 'ფეხებიანი აბაზანა ბუშტებით და რეზინის იხვით.'],
  banana: ['ბანანი', 'გამოფუღუროებული გიგანტური ბანანი, კანი გვერდებზე.'],
  barrel: ['კასრი', 'ოქროს მონეტებით სავსე ხის კასრი.'],
  cart: ['ურიკა', 'საყიდლების მავთულის ურიკა, გმირი კალათაში ზის.'],
  sofa: ['დივანი', 'ფუმფულა დივანი ბალიშის ბამპერებით და ლამპით.'],
  chair: ['სკამი', 'საოფისე მბრუნავი სავარძელი მაგიდის ვენტილატორით.'],
};

const TRACK_TEXT = {
  lake: { en: ['Lake Forest', 'Candy hills, a turquoise lake and the red bridge'], ka: ['ტყის ტბა', 'კანფეტის ფერი გორები, ფირუზისფერი ტბა და წითელი ხიდი'] },
  moon: { en: ['Moon Base', 'Craters, glass domes and the Moon Jump'], ka: ['მთვარის ბაზა', 'კრატერები, შუშის გუმბათები და მთვარის ნახტომი'] },
  city: { en: ['Crypto City Night', 'Neon towers, candle charts and an overpass'], ka: ['კრიპტო-ქალაქი ღამით', 'ნეონის კოშკები, სანთლის გრაფიკები და ესტაკადა'] },
};

/** Wrap a carousel index: stepIndex(19, 1, 20) === 0. */
export function stepIndex(i, d, n) {
  if (!(n > 0)) return 0;
  return ((((Math.round(i) + Math.round(d)) % n) + n) % n);
}

export function heroInfo(lang, id) {
  const h = characterById(id) || HEROES[0];
  const index = Math.max(0, HERO_IDS.indexOf(h.id));
  const ka = lang === 'ka';
  return {
    id: h.id,
    ticker: '$' + h.ticker,
    name: h.name,
    species: h.species,
    prop: h.prop,
    colors: h.colors,
    personality: (ka && KA_PERSONALITY[h.id]) || h.personality,
    taunt: (ka && KA_TAUNT[h.id]) || h.taunt,
    index,
  };
}

export function bodyInfo(lang, id) {
  const b = BODIES.find((x) => x.id === id) || BODIES.find((x) => x.id === DEFAULT_BODY_ID) || BODIES[0];
  const ka = lang === 'ka' && KA_BODY[b.id];
  return {
    id: b.id,
    name: ka ? ka[0] : EN_BODY_SHORT[b.id] || b.name,
    description: ka ? ka[1] : b.description,
    index: BODY_IDS.indexOf(b.id),
  };
}

export function trackInfo(lang, id) {
  const t = TRACK_LIST.find((x) => x.id === id) || TRACK_LIST[0];
  const txt = TRACK_TEXT[t.theme] || TRACK_TEXT.lake;
  const [name, sub] = txt[lang === 'ka' ? 'ka' : 'en'];
  return { ...t, name, sub, index: TRACK_LIST.indexOf(t) };
}

export function sanitizeTrackId(id) {
  return TRACK_IDS_UI.includes(id) ? id : TRACK_IDS_UI.includes(DEFAULT_TRACK_ID) ? DEFAULT_TRACK_ID : TRACK_IDS_UI[0];
}

/**
 * Full garage selection: the sanitized livery (color, coin, number) plus a valid hero
 * (`character`, 'frogo' -> 'pepe') and kart `body`. Unknown values fall back to defaults.
 */
export function sanitizeSelection(l) {
  const o = sanitizeLivery(l);
  const src = l && typeof l === 'object' ? l : {};
  const hero = typeof src.character === 'string' ? characterById(src.character) : null;
  o.character = hero && HERO_IDS.includes(hero.id) && (src.character === hero.id || src.character === 'frogo') ? hero.id : DEFAULT_HERO;
  o.body = BODY_IDS.includes(src.body) ? src.body : DEFAULT_BODY_ID;
  return o;
}
