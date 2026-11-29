// Procedural cartoon SVG art for the garage + track select (all original, no assets):
//   heroFace(hero)          big-head portrait of a driver hero (species + prop driven)
//   bodyIcon(bodyId, color) side view of one of the 8 kart bodies
//   trackArt(theme)         small landscape card for 'lake' | 'moon' | 'city'
//   garageFallback(sel, hero) flat kart + hero used when the 3D preview is unavailable
// Pure string builders (no DOM), importable in Node. Outline ink #1b1030 (ART.md).

const INK = '#1b1030';
const SW = 4; // outline width in the 100-unit portrait
const hex = (c, d = '#888888') => (/^#[0-9a-f]{6}$/i.test(String(c)) ? c : d);
const svg = (vb, body, cls = '', par = '') =>
  `<svg class="${cls}" viewBox="${vb}"${par ? ` preserveAspectRatio="${par}"` : ''} xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${body}</svg>`;
const S = `stroke="${INK}" stroke-width="${SW}" stroke-linejoin="round" stroke-linecap="round"`;

function shade(c, k) {
  const n = parseInt(hex(c).slice(1), 16);
  const f = (v) => Math.max(0, Math.min(255, Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)));
  return '#' + [n >> 16, (n >> 8) & 255, n & 255].map((v) => f(v).toString(16).padStart(2, '0')).join('');
}

// ------------------------------------------------------------------ heroes
const FROGS = new Set(['frog', 'toad', 'blob-frog']);
const POINTY = new Set(['shiba', 'shiba-pup', 'cat']);

function ears(h, m, s2) {
  const sp = h.species;
  if (POINTY.has(sp)) {
    const tall = h.id === 'shib' ? -6 : 0;
    const cat = sp === 'cat';
    return `<path d="M20 44 L${cat ? 22 : 18} ${12 + tall} L44 28 Z" fill="${m}" ${S}/>
      <path d="M80 44 L${cat ? 78 : 82} ${12 + tall} L56 28 Z" fill="${m}" ${S}/>
      <path d="M25 38 L24 ${22 + tall} L36 30 Z" fill="${s2}"/><path d="M75 38 L76 ${22 + tall} L64 30 Z" fill="${s2}"/>`;
  }
  if (sp === 'dog') {
    return `<ellipse cx="18" cy="50" rx="10" ry="20" fill="${shade(m, -0.25)}" ${S} transform="rotate(18 18 50)"/>
      <ellipse cx="82" cy="50" rx="10" ry="20" fill="${shade(m, -0.25)}" ${S} transform="rotate(-18 82 50)"/>`;
  }
  if (sp === 'squirrel') {
    return `<path d="M78 92 C104 84 104 40 84 30 C96 46 88 62 74 70 Z" fill="${shade(m, 0.1)}" ${S}/>
      <path d="M24 40 L22 12 L30 18 L32 10 L42 28 Z" fill="${m}" ${S}/>
      <path d="M76 40 L78 12 L70 18 L68 10 L58 28 Z" fill="${m}" ${S}/>`;
  }
  if (sp === 'pygmy-hippo') {
    return `<circle cx="26" cy="28" r="8" fill="${m}" ${S}/><circle cx="74" cy="28" r="8" fill="${m}" ${S}/>`;
  }
  if (sp === 'goat') {
    return `<path d="M34 28 C26 8 10 10 8 24 C16 18 24 22 28 34 Z" fill="${h.colors.second}" ${S}/>
      <path d="M66 28 C74 8 90 10 92 24 C84 18 76 22 72 34 Z" fill="${h.colors.second}" ${S}/>
      <ellipse cx="14" cy="48" rx="11" ry="6" fill="${m}" ${S} transform="rotate(20 14 48)"/>
      <ellipse cx="86" cy="48" rx="11" ry="6" fill="${m}" ${S} transform="rotate(-20 86 48)"/>`;
  }
  return '';
}

function head(h, m, s2) {
  const sp = h.species;
  if (FROGS.has(sp)) {
    return `<ellipse cx="50" cy="62" rx="40" ry="28" fill="${m}" ${S}/>
      <circle cx="31" cy="36" r="15" fill="${m}" ${S}/><circle cx="69" cy="36" r="15" fill="${m}" ${S}/>
      <ellipse cx="50" cy="74" rx="26" ry="10" fill="${s2}"/>`;
  }
  if (sp === 'penguin') {
    return `<circle cx="50" cy="54" r="38" fill="${m}" ${S}/>
      <path d="M50 36 C30 24 18 46 24 64 C30 84 70 84 76 64 C82 46 70 24 50 36 Z" fill="${s2}"/>`;
  }
  if (sp === 'coin') {
    return `<circle cx="50" cy="54" r="38" fill="${shade(m, -0.15)}" ${S}/>
      <circle cx="50" cy="54" r="30" fill="${m}" stroke="${shade(m, -0.35)}" stroke-width="3"/>
      <path d="M30 40 A28 28 0 0 1 56 28" stroke="#fff" stroke-opacity=".7" stroke-width="5" fill="none" stroke-linecap="round"/>`;
  }
  if (sp === 'gas-cloud') {
    return `<path d="M22 80 C6 80 6 58 20 56 C14 38 34 28 44 38 C48 20 74 22 74 40 C92 36 98 62 84 70 C92 84 72 90 64 82 C56 92 32 92 22 80 Z" fill="${m}" ${S}/>
      <circle cx="36" cy="46" r="6" fill="#fff" opacity=".45"/>`;
  }
  // dogs, cats, squirrel, hippo, goat: round head + muzzle
  const big = sp === 'pygmy-hippo';
  return `<circle cx="50" cy="55" r="${big ? 37 : 34}" fill="${m}" ${S}/>
    ${sp === 'goat' ? `<path d="M42 82 L50 98 L58 82 Z" fill="${s2}" ${S}/>` : ''}
    <ellipse cx="50" cy="${big ? 72 : 70}" rx="${big ? 26 : 19}" ry="${big ? 16 : 13}" fill="${s2}" ${S}/>`;
}

function eyes(h) {
  const e = hex(h.colors.eye, INK);
  const sp = h.species;
  const frog = FROGS.has(sp);
  const y = frog ? 36 : 50;
  const lx = frog ? 31 : 38;
  const rx = frog ? 69 : 62;
  if (h.prop === 'pixel-shades') {
    return `<path d="M22 44 H78 V52 H72 V58 H56 V52 H44 V58 H28 V52 H22 Z" fill="${INK}"/>
      <rect x="30" y="46" width="5" height="4" fill="#fff"/><rect x="58" y="46" width="5" height="4" fill="#fff"/>`;
  }
  const r = h.id === 'mew' || sp === 'shiba-pup' ? 10 : frog ? 9 : 8;
  // fwog: derpy eyes looking two ways
  const sideEye = /side-eye/.test(cueText(h));
  const off = h.id === 'fwog' ? [[-3, 2], [3, -2]] : sideEye ? [[3.5, 0.5], [3.5, 0.5]] : [[1.5, 1], [-1.5, 1]];
  const one = (cx, [dx, dy]) => `<circle cx="${cx}" cy="${y}" r="${r}" fill="#fff" ${S}/>
    <circle cx="${cx + dx}" cy="${y + dy}" r="${r * 0.5}" fill="${e}"/>
    <circle cx="${cx + dx - r * 0.2}" cy="${y + dy - r * 0.25}" r="${r * 0.18}" fill="#fff"/>`;
  let out = one(lx, off[0]) + one(rx, off[1]);
  if (h.prop === 'ink-patch') out = `<ellipse cx="${rx}" cy="${y}" rx="14" ry="12" fill="${INK}" opacity=".85"/>` + out;
  return out;
}

function mouth(h) {
  const sp = h.species;
  const frog = FROGS.has(sp);
  const ac = hex(h.colors.accent, '#ff4d6d');
  if (h.prop === 'pop-mouth') return `<ellipse cx="50" cy="76" rx="9" ry="11" fill="${INK}"/><ellipse cx="50" cy="81" rx="5" ry="4" fill="#ff6f91"/>`;
  if (h.prop === 'big-lips') return `<path d="M30 70 Q50 62 70 70 Q50 90 30 70 Z" fill="${ac}" ${S}/><path d="M34 71 Q50 74 66 71" stroke="${INK}" stroke-width="2.5" fill="none"/>`;
  if (frog) return `<path d="M26 66 Q50 82 74 66" stroke="${INK}" stroke-width="${SW}" fill="none" stroke-linecap="round"/>`;
  if (sp === 'penguin') return `<path d="M42 62 L58 62 L50 74 Z" fill="${ac}" ${S}/>`;
  if (sp === 'coin' || sp === 'gas-cloud') return `<path d="M36 68 Q50 82 64 68 Q50 74 36 68 Z" fill="${INK}"/>`;
  if (sp === 'pygmy-hippo') return `<ellipse cx="42" cy="68" rx="3" ry="4" fill="${INK}"/><ellipse cx="58" cy="68" rx="3" ry="4" fill="${INK}"/>
    <path d="M38 80 Q50 88 62 80" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`;
  return `<ellipse cx="50" cy="64" rx="6" ry="4.5" fill="${INK}"/>
    <path d="M50 68 V73 M40 72 Q45 79 50 73 Q55 79 60 72" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`;
}

function cheeks(h) {
  if (h.prop === 'pixel-shades' || h.species === 'coin') return '';
  const y = FROGS.has(h.species) ? 56 : 62;
  const fluff = h.prop === 'fluff';
  return `<ellipse cx="${fluff ? 22 : 26}" cy="${y}" rx="${fluff ? 8 : 6}" ry="${fluff ? 6 : 4}" fill="#ff8fab" opacity=".7"/>
    <ellipse cx="${fluff ? 78 : 74}" cy="${y}" rx="${fluff ? 8 : 6}" ry="${fluff ? 6 : 4}" fill="#ff8fab" opacity=".7"/>`;
}

function propBack(h) {
  const ac = hex(h.colors.accent, '#ff9f1c');
  switch (h.prop) {
    case 'hoodie':
      return `<path d="M8 98 C2 50 22 14 50 14 C78 14 98 50 92 98 Z" fill="${ac}" ${S}/>`;
    case 'bat':
      return `<path d="M76 96 L94 30 C96 22 104 24 102 32 L84 98 Z" fill="#c4823f" ${S}/>`;
    case 'arms-legs':
      return `<path d="M14 58 C4 50 4 36 10 30 M86 58 C96 50 96 36 90 30" stroke="${INK}" stroke-width="5" fill="none" stroke-linecap="round"/>
        <circle cx="10" cy="28" r="6" fill="#fff" ${S}/><circle cx="90" cy="28" r="6" fill="#fff" ${S}/>`;
    default:
      return '';
  }
}

function propFront(h) {
  const ac = hex(h.colors.accent, '#ff9f1c');
  switch (h.prop) {
    case 'headband':
      return `<path d="M17 38 Q50 26 83 38 L82 46 Q50 34 18 46 Z" fill="${ac}" ${S}/>
        <path d="M82 40 L96 34 L94 46 Z" fill="${ac}" ${S}/><circle cx="50" cy="36" r="4" fill="#fff"/>`;
    case 'viking-helmet':
      return `<path d="M18 40 C18 10 82 10 82 40 Z" fill="${ac}" ${S}/>
        <path d="M18 34 C6 30 4 14 10 6 C12 18 18 24 24 26 Z" fill="#fffaf0" ${S}/>
        <path d="M82 34 C94 30 96 14 90 6 C88 18 82 24 76 26 Z" fill="#fffaf0" ${S}/>
        <path d="M16 40 H84" stroke="${INK}" stroke-width="${SW}"/><circle cx="50" cy="26" r="4" fill="#ffd21f" ${S}/>`;
    case 'beanie':
      return `<path d="M18 42 C16 12 84 12 82 42 Z" fill="${ac}" ${S}/>
        <rect x="15" y="36" width="70" height="10" rx="5" fill="${shade(ac, -0.2)}" ${S}/>`;
    case 'tiny-crown':
      return `<path d="M54 22 L58 8 L64 16 L70 6 L74 18 L80 10 L80 26 Z" fill="${ac}" ${S} transform="rotate(14 66 18)"/>`;
    case 'goggles':
      return `<path d="M16 34 H84" stroke="${INK}" stroke-width="7"/>
        <circle cx="38" cy="32" r="9" fill="#9be7ff" ${S}/><circle cx="62" cy="32" r="9" fill="#9be7ff" ${S}/>
        <path d="M16 34 H29 M71 34 H84" stroke="${ac}" stroke-width="4"/>`;
    case 'scarf':
      return `<path d="M18 84 Q50 98 82 84 L84 94 Q50 106 16 94 Z" fill="${ac}" ${S}/>
        <path d="M66 92 L72 106 L80 102 L76 90 Z" fill="${ac}" ${S}/>`;
    case 'peanut':
      return `<path d="M70 82 C64 74 74 66 80 72 C86 66 96 74 90 82 C96 90 86 98 80 92 C74 98 64 90 70 82 Z" fill="#e8c07a" ${S} transform="rotate(-30 80 82)"/>`;
    case 'fluff':
      return `<path d="M36 22 Q42 12 50 20 Q58 12 64 22" stroke="${INK}" stroke-width="3" fill="${h.colors.second}"/>`;
    default:
      return '';
  }
}

// ------------------------------------------------------------------ signature cues
// characters.js gives every hero a `cues` list (the round-3 "must-have" details of the 3D
// model). The portrait reads the same list so garage, HUD and results show the same look:
// each cue phrase that has a 2D equivalent adds one layer (behind the head, on the face,
// or in front). Pure keyword matching: a new cue without a drawing is simply skipped.
const cueText = (h) => (Array.isArray(h.cues) ? h.cues.join(' | ').toLowerCase() : '');

/** Layers drawn behind the head (tails, capes, puffs). */
function cuesBack(h, m, s2, c) {
  let o = '';
  if (/curled tail/.test(c)) o += `<path d="M84 92 C100 90 102 70 90 66 C82 64 80 74 88 76" fill="none" stroke="${INK}" stroke-width="11" stroke-linecap="round"/><path d="M84 92 C100 90 102 70 90 66 C82 64 80 74 88 76" fill="none" stroke="${m}" stroke-width="5" stroke-linecap="round"/>`;
  if (/cape/.test(c)) o += `<path d="M14 108 C16 88 30 80 50 82 C70 80 84 88 86 108 Z" fill="#c81e3a" ${S}/>`;
  if (/trailing puffs/.test(c)) o += `<circle cx="9" cy="86" r="6" fill="${s2}" ${S}/><circle cx="4" cy="72" r="4" fill="${s2}" ${S}/><circle cx="93" cy="92" r="5" fill="${s2}" ${S}/>`;
  if (/swim ring/.test(c)) o += `<ellipse cx="50" cy="98" rx="40" ry="11" fill="#ffd21f" ${S}/><path d="M20 94 L26 104 M44 89 V106 M74 92 L70 104" stroke="#ff4d6d" stroke-width="5"/>`;
  return o;
}

/** Layers on the face, under the eyes (masks, patches, cheeks). */
function cuesFace(h, m, s2, c) {
  if (FROGS.has(h.species) || h.species === 'coin' || h.species === 'gas-cloud' || h.species === 'penguin') {
    let o = '';
    if (/warty|wart/.test(c)) o += `<circle cx="22" cy="62" r="2.6" fill="${shade(m, -0.25)}"/><circle cx="78" cy="58" r="2.2" fill="${shade(m, -0.25)}"/><circle cx="70" cy="76" r="2" fill="${shade(m, -0.25)}"/><circle cx="30" cy="78" r="2" fill="${shade(m, -0.25)}"/>`;
    if (/swirl cheeks/.test(c)) o += `<path d="M24 64 a5 5 0 1 1 6 5 a2.5 2.5 0 1 1 -2 -4" fill="none" stroke="#ff8fab" stroke-width="3" stroke-linecap="round"/><path d="M70 64 a5 5 0 1 1 6 5 a2.5 2.5 0 1 1 -2 -4" fill="none" stroke="#ff8fab" stroke-width="3" stroke-linecap="round"/>`;
    if (/blue edge ring/.test(c)) o += `<circle cx="50" cy="54" r="34" fill="none" stroke="${hex(h.colors.accent, '#3a8bff')}" stroke-width="3.5"/>`;
    if (/embossed face/.test(c)) o += `<circle cx="50" cy="56" r="22" fill="none" stroke="${shade(m, -0.28)}" stroke-width="2.5" stroke-dasharray="3 3"/>`;
    return o;
  }
  let o = '';
  // shiba mask: cream lower face + brow dots
  if (/cheek mask|cream face|cream cheek/.test(c)) o += `<path d="M22 60 C24 44 38 46 44 54 L56 54 C62 46 76 44 78 60 C80 82 64 90 50 90 C36 90 20 82 22 60 Z" fill="${s2}"/>`;
  if (/cheek tufts/.test(c)) o += `<path d="M17 58 L4 64 L14 68 L6 76 L22 74 Z" fill="${m}" ${S}/><path d="M83 58 L96 64 L86 68 L94 76 L78 74 Z" fill="${m}" ${S}/>`;
  if (/glossy|shiny|wet/.test(c)) o += `<ellipse cx="34" cy="32" rx="9" ry="5" fill="#fff" opacity=".55" transform="rotate(-25 34 32)"/>`;
  return o;
}

/** Layers over the eyes (lids, brows). */
function cuesEyes(h, m, s2, c) {
  const frog = FROGS.has(h.species);
  const y = frog ? 36 : 50;
  const lx = frog ? 31 : 38;
  const rx = frog ? 69 : 62;
  const r = h.id === 'mew' || h.species === 'shiba-pup' ? 10 : frog ? 9 : 8;
  let o = '';
  if (h.prop !== 'pixel-shades' && /eyelid|half-lidded|half lidded|heavy lid|relaxed eyes|calm/.test(c)) {
    const lid = (cx) => `<path d="M${cx - r - 1} ${y} A${r + 1} ${r + 1} 0 0 1 ${cx + r + 1} ${y} Z" fill="${frog ? m : shade(m, -0.08)}" ${S}/>`;
    o += lid(lx) + lid(rx);
  }
  if (/brow dots/.test(c)) o += `<ellipse cx="${lx - 2}" cy="${y - 13}" rx="5" ry="3.5" fill="${s2}" ${S} stroke-width="2.5"/><ellipse cx="${rx + 2}" cy="${y - 13}" rx="5" ry="3.5" fill="${s2}" ${S} stroke-width="2.5"/>`;
  if (/determined brows|angry brows|focused brows/.test(c)) o += `<path d="M${lx - 9} ${y - 14} L${lx + 7} ${y - 9} M${rx + 9} ${y - 14} L${rx - 7} ${y - 9}" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`;
  if (/raised brow|side-eye/.test(c) && !/brow dots/.test(c)) o += `<path d="M${lx - 8} ${y - 12} Q${lx} ${y - 17} ${lx + 8} ${y - 12}" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`;
  return o;
}

/** Layers in front (collars, tags, tongues, teeth, bows, beards, chains). */
function cuesFront(h, m, s2, c) {
  const ac = hex(h.colors.accent, '#ff9f1c');
  const round = !FROGS.has(h.species) && !['coin', 'gas-cloud', 'penguin'].includes(h.species);
  let o = '';
  if (/tongue out/.test(c)) o += `<path d="M46 74 C44 88 56 88 54 74 Z" fill="#ff6f91" ${S} stroke-width="3"/><path d="M50 76 V83" stroke="#c81e3a" stroke-width="2"/>`;
  if (/tongue tip/.test(c)) o += `<ellipse cx="54" cy="72" rx="4" ry="3" fill="#ff6f91" ${S} stroke-width="2.5"/>`;
  if (/buck teeth/.test(c)) o += `<rect x="45" y="72" width="5" height="8" rx="1.5" fill="#fff" ${S} stroke-width="2.5"/><rect x="50" y="72" width="5" height="8" rx="1.5" fill="#fff" ${S} stroke-width="2.5"/>`;
  if (/deadpan|smirk/.test(c) && h.prop === 'pixel-shades') o += `<path d="M40 74 H58 Q62 74 63 71" stroke="${INK}" stroke-width="3.5" fill="none" stroke-linecap="round"/>`;
  if (/pink ears and nose|pink nose/.test(c)) o += `<path d="M45 61 H55 L50 67 Z" fill="#ff8fab" ${S} stroke-width="2.5"/>`;
  if (/bandage/.test(c)) o += `<g transform="rotate(18 18 46)"><rect x="9" y="40" width="18" height="9" rx="3" fill="#fffaf0" ${S} stroke-width="2.5"/><path d="M14 44.5 H22 M18 41.5 V47.5" stroke="#ff4d6d" stroke-width="2"/></g>`;
  if (/beard/.test(c)) o += `<path d="M30 78 C32 98 68 98 70 78 C62 86 38 86 30 78 Z" fill="${shade(m, -0.15)}" ${S}/><path d="M44 92 L50 104 L56 92" fill="${shade(m, -0.15)}" ${S} stroke-width="3"/><path d="M46 96 H54 M47 100 H53" stroke="${INK}" stroke-width="2"/>`;
  if (/ear tufts/.test(c)) o += `<path d="M22 14 L20 4 L26 10 M78 14 L80 4 L74 10" stroke="${shade(m, -0.3)}" stroke-width="4" stroke-linecap="round" fill="none"/>`;
  if (/sweatband/.test(c)) o += `<path d="M14 46 Q50 30 86 46 L85 53 Q50 38 15 53 Z" fill="${ac}" ${S}/>`;
  if (/bow tie/.test(c)) o += `<path d="M50 92 L36 85 L36 99 Z M50 92 L64 85 L64 99 Z" fill="${ac}" ${S}/><circle cx="50" cy="92" r="4" fill="${shade(ac, -0.2)}" ${S} stroke-width="2.5"/>`;
  if (/blue bow/.test(c)) o += `<path d="M70 22 L60 15 L60 29 Z M70 22 L80 15 L80 29 Z" fill="${ac}" ${S} stroke-width="3"/><circle cx="70" cy="22" r="3.5" fill="${shade(ac, -0.2)}"/>`;
  if (/stripe/.test(c) && h.prop === 'scarf') o += `<path d="M28 90 L32 100 M42 93 L44 104 M56 93 L56 104 M70 90 L68 100" stroke="#fffaf0" stroke-width="4"/>`;
  if (/gold chain/.test(c)) o += `<path d="M26 92 Q50 106 74 92" stroke="#ffd21f" stroke-width="5" fill="none" stroke-dasharray="5 2"/><circle cx="50" cy="100" r="5" fill="#ffd21f" ${S} stroke-width="2.5"/>`;
  // collars (round-headed animals): band under the chin + tag / bell / heart
  const collar = /collar/.exec(c);
  if (collar && round) {
    const blue = /blue collar/.test(c);
    const pink = /pink collar/.test(c);
    const col = blue ? '#38b6ff' : pink ? '#ff6f91' : ac;
    o += `<path d="M24 86 Q50 100 76 86 L77 93 Q50 107 23 93 Z" fill="${col}" ${S} stroke-width="3"/>`;
    if (/bell/.test(c)) o += `<circle cx="50" cy="101" r="5.5" fill="#ffd21f" ${S} stroke-width="2.5"/><path d="M47 102 H53" stroke="${INK}" stroke-width="2"/>`;
    else if (/heart/.test(c)) o += `<path d="M50 106 L44 100 A3.5 3.5 0 0 1 50 96 A3.5 3.5 0 0 1 56 100 Z" fill="#ff4d6d" ${S} stroke-width="2.5"/>`;
    else if (/coin|tag/.test(c)) o += `<circle cx="50" cy="101" r="6" fill="#ffd21f" ${S} stroke-width="2.5"/><path d="M50 97.5 V104.5" stroke="${INK}" stroke-width="2"/>`;
  }
  return o;
}

/** Portrait of a hero (characters.js Hero record) as an SVG string. */
export function heroFace(h, cls = 'be-face') {
  if (!h) return '';
  const m = hex(h.colors?.main, '#5cc84a');
  const s2 = hex(h.colors?.second, '#fffaf0');
  const c = cueText(h);
  const wobble = h.prop === 'ink-patch' ? ' stroke-dasharray="40 3"' : '';
  return svg(
    '0 0 100 108',
    `<g${wobble}>${cuesBack(h, m, s2, c)}${propBack(h)}${ears(h, m, s2)}${head(h, m, s2)}${cuesFace(h, m, s2, c)}${cheeks(h)}${eyes(h)}${cuesEyes(h, m, s2, c)}${mouth(h)}${propFront(h)}${cuesFront(h, m, s2, c)}</g>`,
    cls
  );
}

// ------------------------------------------------------------------ kart bodies
const WHEELS = `<circle cx="30" cy="62" r="13" fill="#2b2540" ${S}/><circle cx="30" cy="62" r="5" fill="#ffd21f"/>
  <circle cx="92" cy="62" r="11" fill="#2b2540" ${S}/><circle cx="92" cy="62" r="4.5" fill="#ffd21f"/>`;

/** Side view of a kart body (nose to the right). */
export function bodyIcon(id, color = '#e8304a', cls = 'be-bodyicon') {
  const c = hex(color, '#e8304a');
  const d = shade(c, -0.3);
  const l = shade(c, 0.35);
  let b;
  switch (id) {
    case 'rocket':
      b = `<path d="M10 40 L22 30 L22 56 L10 60 Z" fill="${d}" ${S}/>
        <path d="M6 36 L-6 40 L6 46 L-4 50 L6 54" fill="#ffd21f" stroke="#ff8c1a" stroke-width="3"/>
        <path d="M14 30 H82 C102 30 116 40 116 44 C116 48 102 58 82 58 H14 Z" fill="${c}" ${S}/>
        <circle cx="86" cy="42" r="7" fill="#9be7ff" ${S}/><path d="M30 30 L22 16 L44 30" fill="${d}" ${S}/>`;
      break;
    case 'bathtub':
      b = `<path d="M8 30 H114 C112 52 98 58 60 58 C22 58 10 52 8 30 Z" fill="#fffaf0" ${S}/>
        <path d="M8 30 H114" stroke="${c}" stroke-width="7"/>
        <circle cx="34" cy="22" r="7" fill="#e8f7ff" ${S}/><circle cx="48" cy="18" r="5" fill="#e8f7ff" ${S}/>
        <path d="M100 26 C100 16 112 16 112 24 L118 24 L112 30 Z" fill="#ffd21f" ${S}/>
        <path d="M24 58 L20 68 M96 58 L100 68" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>`;
      break;
    case 'banana':
      b = `<path d="M4 22 C20 62 96 66 118 28 C112 40 96 46 60 44 C34 44 18 36 10 20 Z" fill="#ffd93b" ${S}/>
        <path d="M4 22 L0 14 L8 16" fill="#7a5a20" ${S}/><path d="M30 46 L20 58 L40 52 Z" fill="#ffe680" ${S}/>
        <path d="M84 48 L96 58 L98 44 Z" fill="#ffe680" ${S}/>`;
      break;
    case 'barrel':
      b = `<path d="M18 22 Q60 14 104 22 Q110 40 104 58 Q60 66 18 58 Q12 40 18 22 Z" fill="#b8763a" ${S}/>
        <path d="M30 20 Q26 40 30 60 M92 20 Q96 40 92 60" stroke="#8a8f9e" stroke-width="5" fill="none"/>
        <circle cx="44" cy="16" r="8" fill="#ffc83d" ${S}/><circle cx="62" cy="12" r="8" fill="#ffc83d" ${S}/><circle cx="78" cy="17" r="8" fill="#ffc83d" ${S}/>
        <rect x="48" y="30" width="26" height="14" rx="4" fill="${c}" ${S}/>`;
      break;
    case 'cart':
      b = `<path d="M14 16 H112 L100 52 H24 Z" fill="${l}" fill-opacity=".35" ${S}/>
        <path d="M30 16 L34 52 M50 16 L52 52 M70 16 L70 52 M90 16 L88 52 M18 28 H108 M22 40 H104" stroke="${c}" stroke-width="3"/>
        <path d="M14 16 L4 6 H-4" stroke="${INK}" stroke-width="5" fill="none" stroke-linecap="round"/>`;
      break;
    case 'sofa':
      b = `<path d="M10 18 Q10 10 20 10 H100 Q110 10 110 18 V40 H10 Z" fill="${d}" ${S}/>
        <rect x="4" y="32" width="114" height="22" rx="10" fill="${c}" ${S}/>
        <rect x="28" y="24" width="32" height="12" rx="6" fill="${l}" ${S}/><rect x="62" y="24" width="32" height="12" rx="6" fill="${l}" ${S}/>`;
      break;
    case 'chair':
      b = `<rect x="16" y="2" width="30" height="40" rx="10" fill="${c}" ${S}/>
        <rect x="22" y="36" width="64" height="12" rx="6" fill="${c}" ${S}/>
        <path d="M54 48 V58 M30 58 H92" stroke="${INK}" stroke-width="5" stroke-linecap="round"/>
        <circle cx="104" cy="26" r="12" fill="#e8e8f4" ${S}/><path d="M104 14 V38 M92 26 H116" stroke="${INK}" stroke-width="3"/>`;
      break;
    default: // classic
      b = `<path d="M4 46 L14 30 H48 L58 22 H80 L88 34 H112 Q118 40 116 50 H4 Z" fill="${c}" ${S}/>
        <path d="M2 18 H18 V30" stroke="${INK}" stroke-width="5" fill="none"/><rect x="0" y="14" width="22" height="7" rx="3" fill="${d}" ${S}/>
        <rect x="96" y="44" width="24" height="10" rx="5" fill="${d}" ${S}/>
        <path d="M20 38 H50" stroke="#fff" stroke-opacity=".6" stroke-width="4" stroke-linecap="round"/>`;
  }
  return svg('-8 0 132 78', b + WHEELS, cls);
}

// ------------------------------------------------------------------ tracks
/** Little landscape card for a track theme. */
export function trackArt(theme, cls = 'be-trackart') {
  let b;
  if (theme === 'moon') {
    const stars = [[12, 10], [30, 22], [52, 8], [74, 18], [96, 6], [118, 24], [140, 12], [150, 30], [64, 30], [20, 36]]
      .map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${i % 3 ? 1.2 : 2}" fill="#fff"/>`).join('');
    b = `<defs><linearGradient id="beSkyM" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#05051a"/><stop offset="1" stop-color="#1c1a4a"/></linearGradient></defs>
      <rect width="160" height="90" fill="url(#beSkyM)"/>${stars}
      <circle cx="120" cy="30" r="17" fill="#2f7bff" stroke="${INK}" stroke-width="2.5"/>
      <path d="M108 24 C114 18 120 26 126 22 C130 30 120 34 114 38 Z" fill="#3ddc84"/>
      <path d="M0 62 Q40 52 80 58 T160 56 V90 H0 Z" fill="#b9b6c8" stroke="${INK}" stroke-width="2.5"/>
      <ellipse cx="34" cy="74" rx="16" ry="5" fill="#8c88a3" stroke="${INK}" stroke-width="2"/>
      <ellipse cx="124" cy="78" rx="12" ry="4" fill="#8c88a3" stroke="${INK}" stroke-width="2"/>
      <path d="M64 60 A18 18 0 0 1 100 60 Z" fill="#a8f0ff" fill-opacity=".75" stroke="${INK}" stroke-width="2.5"/>
      <path d="M70 60 h24" stroke="#ff8c1a" stroke-width="3"/>
      <path d="M140 56 V30 M134 36 L146 30" stroke="#e8e8f4" stroke-width="2.5"/><circle cx="140" cy="28" r="3" fill="#ff4dd2"/>
      <path d="M10 86 Q80 70 150 86" stroke="#61f3ff" stroke-width="3" fill="none" stroke-dasharray="6 5"/>`;
  } else if (theme === 'city') {
    const towers = [[6, 30, 22], [30, 18, 18], [50, 40, 20], [72, 10, 24], [98, 28, 18], [118, 16, 22], [142, 36, 18]]
      .map(([x, y, w], i) => {
        let win = '';
        for (let yy = y + 6; yy < 66; yy += 9) for (let xx = x + 4; xx < x + w - 4; xx += 7) if ((xx + yy + i) % 3) win += `<rect x="${xx}" y="${yy}" width="3" height="4" fill="#ffd76a"/>`;
        return `<rect x="${x}" y="${y}" width="${w}" height="${70 - y}" fill="#1d1838" stroke="${INK}" stroke-width="2"/>${win}`;
      })
      .join('');
    const candles = [[60, 26, 10, '#2bff88'], [66, 22, 14, '#2bff88'], [72, 30, 8, '#ff3864'], [78, 18, 16, '#2bff88']]
      .map(([x, y, h, c]) => `<rect x="${x}" y="${y}" width="4" height="${h}" fill="${c}"/>`).join('');
    b = `<defs><linearGradient id="beSkyC" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b0326"/><stop offset="1" stop-color="#3b0f5c"/></linearGradient></defs>
      <rect width="160" height="90" fill="url(#beSkyC)"/><circle cx="24" cy="14" r="7" fill="#c7b8ff"/>${towers}
      <rect x="56" y="14" width="30" height="36" rx="3" fill="#120a26" stroke="#ff2fb4" stroke-width="2"/>${candles}
      <rect y="66" width="160" height="24" fill="#24203a"/><path d="M0 78 H160" stroke="#ffe14d" stroke-width="2.5" stroke-dasharray="10 7"/>
      <path d="M0 66 H160" stroke="#22e6ff" stroke-width="3"/><path d="M20 70 v18 M120 70 v18" stroke="#ff2fb4" stroke-width="3" opacity=".5"/>`;
  } else {
    b = `<defs><linearGradient id="beSkyL" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3aa8ff"/><stop offset="1" stop-color="#bfe9ff"/></linearGradient></defs>
      <rect width="160" height="90" fill="url(#beSkyL)"/><circle cx="132" cy="16" r="9" fill="#fff3c4"/>
      <path d="M-4 54 L30 16 L62 54 Z M44 54 L82 10 L120 54 Z" fill="#7b8fd1" stroke="${INK}" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M22 25 L30 16 L38 25 L34 23 L30 27 L26 23 Z M74 19 L82 10 L90 19 L86 17 L82 21 L78 17 Z" fill="#fff"/>
      <path d="M0 56 Q40 44 80 54 T160 50 V90 H0 Z" fill="#5fcf3a" stroke="${INK}" stroke-width="2.5"/>
      <ellipse cx="104" cy="72" rx="44" ry="11" fill="#2fc3e8" stroke="${INK}" stroke-width="2.5"/>
      <ellipse cx="104" cy="72" rx="34" ry="7" fill="none" stroke="#fff" stroke-width="1.5" stroke-dasharray="5 4"/>
      <path d="M70 70 Q100 56 130 70" stroke="#ff3b3b" stroke-width="5" fill="none"/>
      <path d="M78 66 v6 M90 62 v9 M102 60 v10 M114 62 v9 M124 66 v6" stroke="#ff3b3b" stroke-width="2.5"/>
      <path d="M14 76 V64 M34 82 V66" stroke="#8a5a33" stroke-width="3"/>
      <circle cx="14" cy="60" r="8" fill="#2fae4a" stroke="${INK}" stroke-width="2"/><circle cx="34" cy="62" r="9" fill="#ffb03b" stroke="${INK}" stroke-width="2"/>
      <path d="M50 80 L56 62 L62 80 Z" fill="#7ed957" stroke="${INK}" stroke-width="2"/>`;
  }
  return svg('0 0 160 90', b, cls, 'xMidYMax meet');
}

/** Flat kart + hero (garage preview fallback when no 3D preview is available). */
export function garageFallback(sel, hero) {
  return `<div class="be-fb">
    <div class="be-fb-hero">${heroFace(hero, 'be-face')}</div>
    <div class="be-fb-kart">${bodyIcon(sel.body, sel.color, 'be-bodyicon')}</div>
    <div class="be-fb-num">${Math.max(1, Math.min(99, Math.round(sel.number) || 1))}</div>
  </div>`;
}

// ------------------------------------------------------------------ REALISTIC mode (REALISM.md 5.2)
const STEEL = '#10151c';
const RS = `stroke="${STEEL}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"`;
const slick = (cx, cy, r) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#15191f" ${RS}/><circle cx="${cx}" cy="${cy}" r="${r * 0.52}" fill="#aeb4be" stroke="${STEEL}" stroke-width="1.6"/><circle cx="${cx}" cy="${cy}" r="${r * 0.14}" fill="${STEEL}"/>`;

/** Side view of one of the 4 realistic karts: 'open' | 'rental' | 'sprint' | 'electric'. */
export function realBodyIcon(id, color = '#e8304a', cls = 'be-bodyicon') {
  const c = hex(color, '#e8304a');
  const d = shade(c, -0.35);
  const l = shade(c, 0.3);
  let b;
  switch (id) {
    case 'open':
      b = `<path d="M8 46 H112 L108 56 H12 Z" fill="${STEEL}"/>
        <path d="M6 40 L28 36 L40 26 H64 L72 38 H108 L114 46 H6 Z" fill="${c}" ${RS}/>
        <path d="M2 44 H24 L22 50 H2 Z" fill="${d}" ${RS}/>
        <rect x="42" y="14" width="22" height="16" rx="6" fill="#2a303a" ${RS}/><path d="M50 14 L56 6 H62 L60 14" fill="#cfd5de" ${RS}/>
        <path d="M70 40 H98" stroke="${l}" stroke-width="3" stroke-linecap="round"/>
        <path d="M110 34 L120 30 V40 H110" fill="#9aa1ac" ${RS}/>${slick(26, 54, 11)}${slick(92, 52, 14)}`;
      break;
    case 'electric':
      b = `<path d="M8 46 H112 L108 56 H12 Z" fill="${STEEL}"/>
        <path d="M10 42 L30 36 L44 28 H66 L74 36 H106 L112 46 H10 Z" fill="${c}" ${RS}/>
        <rect x="72" y="20" width="34" height="18" rx="4" fill="#2a303a" ${RS}/><path d="M78 24 H100 M78 30 H100" stroke="#ff8c1a" stroke-width="3"/>
        <rect x="40" y="16" width="22" height="16" rx="6" fill="#2a303a" ${RS}/>
        <path d="M30 40 Q50 48 70 44" stroke="#ff8c1a" stroke-width="2.5" fill="none"/>${slick(26, 54, 11)}${slick(92, 52, 13)}`;
      break;
    case 'sprint':
      b = `<path d="M8 48 H112 L108 56 H12 Z" fill="${STEEL}"/>
        <path d="M4 44 L30 38 L46 32 H70 L78 40 H110 L114 48 H4 Z" fill="${c}" ${RS}/>
        <rect x="44" y="18" width="20" height="16" rx="6" fill="#2a303a" ${RS}/><path d="M92 40 L96 24 H112 L108 40" fill="${d}" ${RS}/>
        <circle cx="22" cy="54" r="7" fill="#d4a24a" ${RS}/>${slick(24, 54, 12)}${slick(92, 52, 13)}`;
      break;
    default: // rental
      b = `<path d="M6 46 H114 L110 56 H10 Z" fill="${STEEL}"/>
        <path d="M6 42 Q8 34 22 34 H40 L50 24 H70 L78 34 H100 Q116 34 114 46 H6 Z" fill="${c}" ${RS}/>
        <path d="M4 40 Q2 50 8 52 H112 Q120 50 116 40" fill="none" stroke="#1d232c" stroke-width="6" stroke-linecap="round"/>
        <rect x="48" y="14" width="22" height="16" rx="6" fill="#2a303a" ${RS}/>${slick(28, 54, 12)}${slick(92, 54, 13)}`;
  }
  return svg('-2 0 128 70', b, cls);
}

/** Flat helmet portrait (garage roster / carousel in REALISTIC mode): shell, stripe, visor, ticker. */
export function helmetFace(h, cls = 'be-face') {
  const m = hex(h?.colors?.main, '#888888');
  const a = hex(h?.colors?.accent, '#ffffff');
  const dk = shade(m, -0.4);
  const tk = String(h?.ticker || '').slice(0, 5).toUpperCase();
  const body = `<defs><linearGradient id="beHelm${h?.id || 'x'}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${shade(m, 0.28)}"/><stop offset="0.55" stop-color="${m}"/><stop offset="1" stop-color="${dk}"/></linearGradient></defs>
    <path d="M14 64 C10 30 30 8 54 8 C80 8 94 28 90 58 L88 82 H30 C22 82 16 76 14 64 Z" fill="url(#beHelm${h?.id || 'x'})" stroke="${STEEL}" stroke-width="3" stroke-linejoin="round"/>
    <path d="M44 8 L56 8 L60 50 L40 50 Z" fill="${a}" opacity=".9"/>
    <path d="M30 40 H92 L90 60 Q88 68 76 68 H34 Q26 66 28 54 Z" fill="#161b22" stroke="${STEEL}" stroke-width="2.5" stroke-linejoin="round"/>
    <path d="M36 44 H80" stroke="#9fb4c8" stroke-width="3" stroke-linecap="round" opacity=".55"/>
    <path d="M18 82 H88 L86 94 H22 Z" fill="${dk}" stroke="${STEEL}" stroke-width="2.5" stroke-linejoin="round"/>
    <text x="53" y="90.5" text-anchor="middle" font-size="9" font-weight="900" font-family="system-ui,sans-serif" fill="#fff">${tk}</text>`;
  return svg('0 0 104 100', body, cls);
}
