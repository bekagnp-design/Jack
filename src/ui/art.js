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
  const off = h.id === 'fwog' ? [[-3, 2], [3, -2]] : [[1.5, 1], [-1.5, 1]];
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

/** Portrait of a hero (characters.js Hero record) as an SVG string. */
export function heroFace(h, cls = 'be-face') {
  if (!h) return '';
  const m = hex(h.colors?.main, '#5cc84a');
  const s2 = hex(h.colors?.second, '#fffaf0');
  const wobble = h.prop === 'ink-patch' ? ' stroke-dasharray="40 3"' : '';
  return svg(
    '0 0 100 108',
    `<g${wobble}>${propBack(h)}${ears(h, m, s2)}${head(h, m, s2)}${cheeks(h)}${eyes(h)}${mouth(h)}${propFront(h)}</g>`,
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
