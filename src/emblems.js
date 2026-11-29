// ORIGINAL coin emblems: one round badge per hero coin (20), drawn procedurally from the
// same vector data for BOTH targets, so the garage picker (inline SVG) and the kart decals /
// trackside banners (canvas, Path2D) always match. No official mascot artwork or logos.
//
// Badge language (all 20): ink outline, dark accent rim, flat face colour, one bold symbol
// (2-3 flat colours + one white highlight) and, optionally, a ticker ribbon in big letters.
// Pure data + string/canvas helpers; safe to import from node (canvas code only runs with a ctx).
//
//   emblemSvg(coin, {ticker, cls}) -> '<svg ...>'   (coin = liveries.js coin object)
//   drawEmblem(ctx, coin, cx, cy, r, {ticker})      (canvas 2D, r = outer radius in px)

export const INK = '#1b1030';
const CR = '#fff4d8';
const WH = '#ffffff';

// ----------------------------------------------------------------------------- path helpers
const f1 = (n) => Math.round(n * 100) / 100;
const circ = (cx, cy, r) => `M${f1(cx - r)} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0z`;
const ell = (cx, cy, rx, ry) => `M${f1(cx - rx)} ${cy}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0z`;
function star(cx, cy, n, ro, ri) {
  let d = '';
  for (let i = 0; i < n * 2; i++) {
    const a = (i / (n * 2)) * Math.PI * 2 - Math.PI / 2;
    const r = i % 2 ? ri : ro;
    d += `${i ? 'L' : 'M'}${f1(cx + Math.cos(a) * r)} ${f1(cy + Math.sin(a) * r)}`;
  }
  return d + 'z';
}

// shape: {d, f (fill), s (outline width, default 7; 0 = none), u (union batch id), rot:[deg,cx,cy],
//         mx (mirror around x=50), o (opacity)}  |  line: {d, l (colour), w, s (ink padding, default 3.5)}
const P = (d, f, o = {}) => ({ d, f, ...o });
const Ln = (d, l, w, o = {}) => ({ d, l, w, ...o });
const pair = (sh) => [sh, { ...sh, mx: true }];
const rotAll = (list, rot) => list.map((s) => ({ ...s, rot }));

/** Symbol art in a 100 x 100 design box (content kept inside a radius of ~47). */
const SYMBOLS = {
  // ---- dogs ---------------------------------------------------------------------------
  doge: () => [
    P('M50 47C63 47 75 61 75 72C75 83 65 85 50 80C35 85 25 83 25 72C25 61 37 47 50 47Z', CR),
    P(ell(22, 47, 8, 11), CR, { rot: [-22, 22, 47] }),
    P(ell(38, 26, 9.5, 13), CR, { rot: [-8, 38, 26] }),
    P(ell(62, 26, 9.5, 13), CR, { rot: [8, 62, 26] }),
    P(ell(78, 47, 8, 11), CR, { rot: [22, 78, 47] }),
    P(ell(42, 66, 6, 3.5), WH, { s: 0, rot: [-30, 42, 66], o: 0.9 }),
  ],
  shib: () =>
    rotAll(
      [
        P('M24 41H76V59H24Z', CR, { u: 'b' }),
        P(circ(22, 36, 12), CR, { u: 'b' }),
        P(circ(22, 64, 12), CR, { u: 'b' }),
        P(circ(78, 36, 12), CR, { u: 'b' }),
        P(circ(78, 64, 12), CR, { u: 'b' }),
        P('M40 36H56V64H40Z', '#ffc83d', { s: 5 }),
        Ln('M29 46H37', WH, 3.5, { s: 0 }),
      ],
      [-35, 50, 50]
    ),
  bonk: () => [
    P(star(64, 32, 9, 36, 22), '#ffe45c', { s: 6 }),
    ...rotAll(
      [
        // slim slugger: straight barrel, dark-taped grip, knob
        P('M40 9C40 2 60 2 60 9L59 46C58 54 55 60 54 68L54 84C54 88 46 88 46 84L46 68C45 60 42 54 41 46Z', '#f0bb70', { s: 6 }),
        P('M46 68H54V84H46Z', '#3a2a5a', { s: 0 }),
        P(ell(50, 91, 8, 4.5), '#f0bb70', { s: 5 }),
        Ln('M44 12C43 22 43 34 44 44', WH, 3.5, { s: 0 }),
      ],
      [40, 48, 52]
    ),
  ],
  wif: () => [
    P(ell(50, 84, 27, 14), '#e2a865'),
    P(ell(38, 83, 3.2, 3.2), INK, { s: 0 }),
    P(ell(62, 83, 3.2, 3.2), INK, { s: 0 }),
    P(ell(50, 90, 7, 5), INK, { s: 0 }),
    P('M22 58C22 26 34 14 50 14C66 14 78 26 78 58Z', '#ff8fc0'),
    P(circ(50, 12, 9), CR),
    Ln('M38 28V52M50 21V52M62 28V52', '#d9558f', 3.2, { s: 0 }),
    P('M14 52H86V70H14Z', '#ffc2dc'),
    Ln('M30 56V66M42 56V66M54 56V66M66 56V66', '#e58ab5', 3, { s: 0 }),
  ],
  floki: () => [
    ...pair(P('M27 54C8 54 4 28 13 14C20 30 30 32 38 38Z', CR)),
    P('M24 68C24 36 36 24 50 24C64 24 76 36 76 68Z', '#b9c4d8'),
    P('M46 64H54V88H46Z', '#b9c4d8'),
    P('M20 60H80V76H20Z', '#ffc83d'),
    P(circ(30, 68, 2.6), INK, { s: 0 }),
    P(circ(70, 68, 2.6), INK, { s: 0 }),
    Ln('M35 44C38 38 42 35 47 34', WH, 3.5, { s: 0 }),
  ],
  neiro: () => [
    Ln(circ(50, 15, 8), '#9aa3b5', 4.5),
    P(circ(50, 58, 34), CR),
    P('M50 80C26 64 28 41 40 41C46 41 50 46 50 49C50 46 54 41 60 41C72 41 74 64 50 80Z', '#ff6f9b'),
    P(circ(39, 51, 3), WH, { s: 0 }),
  ],
  dogs: () => [
    P('M25 36C8 30 6 58 14 68C24 62 29 48 31 40Z', INK),
    P('M75 36C92 30 94 56 86 64C78 58 73 48 71 40Z', WH),
    P('M50 20C70 18 85 33 83 54C81 75 65 85 48 83C30 81 17 68 19 48C21 31 34 22 50 20Z', WH),
    P(ell(37, 46, 9, 10.5), INK, { s: 0, rot: [-8, 37, 46] }),
    P(circ(34, 43, 2.6), WH, { s: 0 }),
    P(circ(64, 47, 4.5), INK, { s: 0 }),
    P(ell(50, 63, 8, 5.5), INK, { s: 0 }),
    P('M44 71C46 83 54 83 56 71C52 74 48 74 44 71Z', '#ff6f9b', { s: 4 }),
    Ln('M50 68V72', INK, 3, { s: 0 }),
  ],
  // ---- frogs --------------------------------------------------------------------------
  pepe: () => [
    P(ell(50, 38, 38, 25), WH),
    P(circ(60, 42, 10), INK, { s: 0 }),
    P(circ(63.5, 38, 3.2), WH, { s: 0 }),
    P('M12 38C14 24 30 13 50 13C70 13 86 24 88 38C70 32 30 32 12 38Z', '#8be36a'),
    P('M21 78C32 65 44 68 50 73C56 68 68 65 79 78C66 95 34 95 21 78Z', '#ff6f91'),
    Ln('M23 78C40 83 60 83 77 78', INK, 3.5, { s: 0 }),
    Ln('M38 87C45 90 55 90 62 87', WH, 3, { s: 0, o: 0.9 }),
  ],
  fwog: () => [
    P(ell(50, 66, 43, 27), '#6cc24a'),
    P(circ(29, 42, 21), WH, { u: 'e' }),
    P(circ(71, 42, 21), WH, { u: 'e' }),
    P(circ(23, 35, 9.5), INK, { s: 0 }),
    P(circ(26, 31.5, 3), WH, { s: 0 }),
    P(circ(79, 50, 9.5), INK, { s: 0 }),
    P(circ(82, 46.5, 3), WH, { s: 0 }),
    Ln('M27 74C38 88 62 88 73 74', INK, 4.5, { s: 0 }),
    P(circ(58, 85, 5), '#ff8fb0', { s: 4 }),
    P(circ(17, 70, 5), '#ff8fb0', { s: 0, o: 0.85 }),
    P(circ(83, 70, 5), '#ff8fb0', { s: 0, o: 0.85 }),
  ],
  brett: () => [
    P('M16 82C8 42 26 14 50 14C74 14 92 42 84 82C70 91 30 91 16 82Z', '#1f4fc2'),
    P(ell(50, 56, 26, 24), '#bcd8ff'),
    P(circ(40, 47, 8.5), WH, { s: 5 }),
    P(circ(60, 47, 8.5), WH, { s: 5 }),
    P(circ(42, 48, 3.6), INK, { s: 0 }),
    P(circ(62, 48, 3.6), INK, { s: 0 }),
    Ln('M40 63Q50 71 60 63', INK, 4, { s: 0 }),
    Ln('M43 80V93M57 80V93', WH, 3, { s: 2.5 }),
    P(circ(43, 94, 3.4), '#ff9f1c', { s: 3.5 }),
    P(circ(57, 94, 3.4), '#ff9f1c', { s: 3.5 }),
    Ln('M26 30C30 24 36 20 42 19', WH, 3.5, { s: 0, o: 0.7 }),
  ],
  turbo: () => [
    P(circ(28, 48, 26), '#7fae3a', { u: 'g' }),
    P(circ(72, 48, 26), '#7fae3a', { u: 'g' }),
    P(circ(14, 34, 3), '#4f7a22', { s: 0 }),
    P(circ(84, 32, 3), '#4f7a22', { s: 0 }),
    P(circ(30, 26, 2.4), '#4f7a22', { s: 0 }),
    P(circ(28, 48, 21), '#ff3b3b', { s: 6 }),
    P(circ(72, 48, 21), '#ff3b3b', { s: 6 }),
    P(circ(28, 48, 14), '#8ff0ff', { s: 5 }),
    P(circ(72, 48, 14), '#8ff0ff', { s: 5 }),
    Ln('M20 44C22 39 26 36 31 36M64 44C66 39 70 36 75 36', WH, 3.5, { s: 0 }),
    P('M55 62L40 80H50L45 97L63 76H53Z', '#ffd23f', { s: 5 }),
  ],
  // ---- cats ---------------------------------------------------------------------------
  popcat: () => [
    P(ell(50, 58, 38, 32), '#f3c67a', { u: 'h' }),
    P('M16 46L18 14L44 29Z', '#f3c67a', { u: 'h' }),
    P('M84 46L82 14L56 29Z', '#f3c67a', { u: 'h' }),
    P('M23 37L24 23L36 30Z', '#ff4d6d', { s: 0 }),
    P('M77 37L76 23L64 30Z', '#ff4d6d', { s: 0 }),
    Ln('M25 44L38 51L25 58', INK, 5, { s: 0 }),
    Ln('M75 44L62 51L75 58', INK, 5, { s: 0 }),
    P(ell(50, 76, 13, 14), INK, { s: 0 }),
    P(ell(50, 82, 8, 6), '#ff6f91', { s: 0 }),
    P(circ(21, 66, 5.5), '#ff9fb5', { s: 0 }),
    P(circ(79, 66, 5.5), '#ff9fb5', { s: 0 }),
  ],
  mog: () => [
    P(ell(50, 58, 38, 32), '#b9b3ad', { u: 'h' }),
    P('M16 46L18 14L44 29Z', '#b9b3ad', { u: 'h' }),
    P('M84 46L82 14L56 29Z', '#b9b3ad', { u: 'h' }),
    P('M23 37L24 23L36 30Z', '#7d7770', { s: 0 }),
    P('M77 37L76 23L64 30Z', '#7d7770', { s: 0 }),
    P('M11 42H89V52H83V63H56V52H44V63H17V52H11Z', INK, { s: 4 }),
    P('M22 52H28V57H22ZM61 52H67V57H61Z', '#61f3ff', { s: 0 }),
    Ln('M42 77H58L65 70', INK, 4.5, { s: 0 }),
    P(ell(50, 69, 4, 3), '#f29aa8', { s: 0 }),
  ],
  mew: () => [
    P(ell(50, 60, 38, 31), '#fbfaf7', { u: 'h' }),
    P('M17 46L20 18L42 31Z', '#fbfaf7', { u: 'h' }),
    P('M83 46L80 18L58 31Z', '#fbfaf7', { u: 'h' }),
    P('M24 38L26 27L35 32Z', '#ffa8c4', { s: 0 }),
    P('M76 38L74 27L65 32Z', '#ffa8c4', { s: 0 }),
    P(ell(33, 58, 11.5, 14), '#5aa8f0', { s: 5 }),
    P(ell(67, 58, 11.5, 14), '#5aa8f0', { s: 5 }),
    P(ell(33, 60, 5.5, 8.5), INK, { s: 0 }),
    P(ell(67, 60, 5.5, 8.5), INK, { s: 0 }),
    P(circ(30, 53, 3.8), WH, { s: 0 }),
    P(circ(64, 53, 3.8), WH, { s: 0 }),
    P('M45 72H55L50 78Z', '#ff7fa6', { s: 3.5 }),
    Ln('M50 78V81M50 81Q45 85 41 81M50 81Q55 85 59 81', INK, 2.8, { s: 0 }),
  ],
  // ---- critters -----------------------------------------------------------------------
  pnut: () =>
    rotAll(
      [
        P(ell(31, 50, 24, 21), '#f3d49a', { u: 'p' }),
        P(ell(70, 50, 26, 23), '#f3d49a', { u: 'p' }),
        P(ell(50, 50, 20, 15), '#f3d49a', { u: 'p' }),
        Ln('M46 36Q51 50 46 64', '#b9823a', 3, { s: 0 }),
        P(circ(22, 46, 2.4), '#b9823a', { s: 0 }),
        P(circ(30, 58, 2.4), '#b9823a', { s: 0 }),
        P(circ(31, 41, 2.4), '#b9823a', { s: 0 }),
        P(circ(64, 62, 2.6), '#b9823a', { s: 0 }),
        P(circ(78, 56, 2.6), '#b9823a', { s: 0 }),
        P(circ(70, 38, 2.6), '#b9823a', { s: 0 }),
        P(circ(60, 46, 2.4), '#b9823a', { s: 0 }),
        Ln('M14 41C17 33 23 30 30 31', WH, 4, { s: 0 }),
      ],
      [-30, 50, 50]
    ),
  moodeng: () => [
    P(circ(24, 24, 10), '#8f7f9a', { u: 'h' }),
    P(circ(76, 24, 10), '#8f7f9a', { u: 'h' }),
    P(ell(50, 54, 41, 35), '#8f7f9a', { u: 'h' }),
    P(circ(24, 24, 4.5), '#f2a3b8', { s: 0 }),
    P(circ(76, 24, 4.5), '#f2a3b8', { s: 0 }),
    P(ell(50, 70, 29, 20), '#f7b9ca', { s: 6 }),
    P(ell(40, 68, 4.5, 6.5), INK, { s: 0 }),
    P(ell(60, 68, 4.5, 6.5), INK, { s: 0 }),
    P(circ(33, 42, 5.5), INK, { s: 0 }),
    P(circ(67, 42, 5.5), INK, { s: 0 }),
    P(circ(35, 40, 1.8), WH, { s: 0 }),
    P(circ(69, 40, 1.8), WH, { s: 0 }),
    P(ell(46, 30, 9, 3.6), WH, { s: 0, rot: [-15, 46, 30], o: 0.55 }),
  ],
  pengu: () => [
    P(ell(38, 92, 11, 5.5), '#ff9f1c', { s: 5 }),
    P(ell(62, 92, 11, 5.5), '#ff9f1c', { s: 5 }),
    P(ell(15, 58, 8, 20), '#26324a', { rot: [18, 15, 58], s: 6 }),
    P(ell(85, 58, 8, 20), '#26324a', { rot: [-18, 85, 58], s: 6 }),
    P(ell(50, 50, 31, 41), '#26324a'),
    P(ell(50, 66, 20, 25), WH, { s: 0 }),
    P('M30 43C30 31 41 28 50 37C59 28 70 31 70 43C70 54 60 60 50 60C40 60 30 54 30 43Z', WH, { s: 0 }),
    P(circ(41, 43, 4), INK, { s: 0 }),
    P(circ(59, 43, 4), INK, { s: 0 }),
    P(circ(42.4, 41.6, 1.4), WH, { s: 0 }),
    P(circ(60.4, 41.6, 1.4), WH, { s: 0 }),
    P('M42 50H58L50 61Z', '#ff9f1c', { s: 4.5 }),
  ],
  goat: () => [
    Ln('M42 62C22 68 8 52 13 35C18 20 37 21 39 33C40 41 32 44 28 40', '#ffc83d', 9),
    { ...Ln('M42 62C22 68 8 52 13 35C18 20 37 21 39 33C40 41 32 44 28 40', '#ffc83d', 9), mx: true },
    ...pair(P('M35 60L18 62L33 71Z', '#f1eee6', { s: 5 })),
    P(ell(50, 67, 17, 22), '#f1eee6'),
    P('M43 84L50 99L57 84Z', '#c9b79a', { s: 5 }),
    P(ell(43, 63, 3.6, 2.4), INK, { s: 0 }),
    P(ell(57, 63, 3.6, 2.4), INK, { s: 0 }),
    Ln('M45 76Q50 80 55 76', INK, 3.2, { s: 0 }),
    P('M37 47L40 30L46 38L50 24L54 38L60 30L63 47Z', '#ffc83d', { s: 5 }),
    P(circ(50, 43, 2.8), '#e23b3b', { s: 0 }),
  ],
  not: () => [
    P(circ(50, 50, 41), '#ffc83d'),
    Ln(circ(50, 50, 32), '#e09a1a', 3, { s: 0 }),
    P(ell(39, 42, 4.4, 7), INK, { s: 0 }),
    P(ell(61, 42, 4.4, 7), INK, { s: 0 }),
    Ln('M33 58Q50 76 67 58', INK, 5, { s: 0 }),
    Ln('M17 40C21 29 30 22 41 19', WH, 4.5, { s: 0, o: 0.9 }),
  ],
  fart: () => [
    P(circ(27, 64, 17), '#b8f08a', { u: 'c' }),
    P(circ(48, 44, 24), '#b8f08a', { u: 'c' }),
    P(circ(73, 56, 20), '#b8f08a', { u: 'c' }),
    P(circ(50, 68, 22), '#b8f08a', { u: 'c' }),
    P(circ(40, 56, 4.5), INK, { s: 0 }),
    P(circ(62, 56, 4.5), INK, { s: 0 }),
    P('M42 66Q51 82 60 66Z', INK, { s: 0 }),
    Ln('M26 62C30 58 35 62 32 66', '#5aa831', 2.8, { s: 0 }),
    Ln('M72 62C76 58 81 62 78 66', '#5aa831', 2.8, { s: 0 }),
    Ln('M38 28C42 24 48 22 54 22', WH, 4, { s: 0, o: 0.85 }),
  ],
};

export const EMBLEM_KEYS = Object.keys(SYMBOLS);

// ----------------------------------------------------------------------------- layout
// 100 x 100 badge box: ink disc r49, accent rim r44.5, thin ink ring r37.5, face r35.5.
// With a ticker the symbol sits in the upper face and a ribbon crosses the lower third.
const RIBBON = { x: 4, y: 63, w: 92, h: 27, r: 9 };
const lay = (ticker) => (ticker ? { cx: 50, cy: 38, k: 0.52 } : { cx: 50, cy: 50, k: 0.72 });

function symbolOf(coin) {
  const fn = SYMBOLS[coin.glyph];
  return fn ? fn(coin) : [P(circ(50, 50, 30), coin.accent)];
}

/** Font size (design units) of the ribbon text so even MOODENG fits the ribbon. */
function tickerSize(n) {
  return Math.min(26, 82 / (Math.max(1, n) * 0.74));
}

const FONT = '"Arial Black","Arial Rounded MT Bold","Trebuchet MS",system-ui,sans-serif';

// ----------------------------------------------------------------------------- SVG
const num = (n) => (typeof n === 'number' ? f1(n) : n);
function xf(sh) {
  let t = '';
  if (sh.mx) t += 'translate(100 0)scale(-1 1)';
  if (sh.rot) t += `rotate(${sh.rot.map(num).join(' ')})`;
  return t ? ` transform="${t}"` : '';
}

function shapeSvg(shapes) {
  let out = '';
  const strokes = (sh) => (sh.s === undefined ? 7 : sh.s);
  let i = 0;
  while (i < shapes.length) {
    const sh = shapes[i];
    if (sh.l) {
      const s = sh.s === undefined ? 3.5 : sh.s;
      const op = sh.o ? ` opacity="${sh.o}"` : '';
      if (s > 0) out += `<path d="${sh.d}" fill="none" stroke="${INK}" stroke-width="${sh.w + 2 * s}"${xf(sh)}/>`;
      out += `<path d="${sh.d}" fill="none" stroke="${sh.l}" stroke-width="${sh.w}"${op}${xf(sh)}/>`;
      i++;
      continue;
    }
    const batch = sh.u ? shapes.slice(i).filter((_, k, a) => a.slice(0, k + 1).every((q) => q.u === sh.u)) : [sh];
    for (const b of batch) if (strokes(b) > 0) out += `<path d="${b.d}" fill="${INK}" stroke="${INK}" stroke-width="${strokes(b) * 2}"${xf(b)}/>`;
    for (const b of batch) out += `<path d="${b.d}" fill="${b.f}"${b.o ? ` opacity="${b.o}"` : ''}${xf(b)}/>`;
    i += batch.length;
  }
  return out;
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
}

/** Inner SVG markup of a badge in a 0 0 100 100 box. */
export function emblemInner(coin, { ticker = false } = {}) {
  const L = lay(ticker);
  let out =
    `<circle cx="50" cy="50" r="49" fill="${INK}"/><circle cx="50" cy="50" r="44.5" fill="${coin.accent}"/>` +
    `<circle cx="50" cy="50" r="37.5" fill="${INK}"/><circle cx="50" cy="50" r="35.5" fill="${coin.color}"/>` +
    `<path d="M20 36A32 32 0 0 1 38 19" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="4" stroke-linecap="round"/>`;
  out += `<g transform="translate(${L.cx} ${L.cy})scale(${L.k})translate(-50 -50)" stroke-linejoin="round" stroke-linecap="round">${shapeSvg(symbolOf(coin))}</g>`;
  if (ticker) {
    const t = esc(coin.ticker);
    const fs = tickerSize(coin.ticker.length);
    out +=
      `<rect x="${RIBBON.x}" y="${RIBBON.y}" width="${RIBBON.w}" height="${RIBBON.h}" rx="${RIBBON.r}" fill="${coin.accent}" stroke="${INK}" stroke-width="4.5"/>` +
      `<rect x="${RIBBON.x + 5}" y="${RIBBON.y + 3.5}" width="${RIBBON.w - 10}" height="4" rx="2" fill="#fff" fill-opacity=".22"/>` +
      `<text x="50" y="${f1(RIBBON.y + RIBBON.h / 2 + fs * 0.36)}" text-anchor="middle" font-family='${FONT}' font-weight="900" font-size="${f1(fs)}" ` +
      `fill="#fffaf0" stroke="${INK}" stroke-width="${f1(fs * 0.2)}" stroke-linejoin="round" paint-order="stroke">${t}</text>`;
  }
  return out;
}

/** Standalone badge SVG string. */
export function emblemSvg(coin, { ticker = false, cls = 'be-coin' } = {}) {
  return `<svg class="${cls}" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${emblemInner(coin, { ticker })}</svg>`;
}

// ----------------------------------------------------------------------------- canvas
function paintShape(ctx, sh, pass) {
  ctx.save();
  if (sh.mx) {
    ctx.translate(100, 0);
    ctx.scale(-1, 1);
  }
  if (sh.rot) {
    ctx.translate(sh.rot[1], sh.rot[2]);
    ctx.rotate((sh.rot[0] * Math.PI) / 180);
    ctx.translate(-sh.rot[1], -sh.rot[2]);
  }
  const p = new Path2D(sh.d);
  if (sh.l) {
    const s = sh.s === undefined ? 3.5 : sh.s;
    if (pass === 0 && s > 0) {
      ctx.strokeStyle = INK;
      ctx.lineWidth = sh.w + 2 * s;
      ctx.stroke(p);
    } else if (pass === 1) {
      ctx.globalAlpha = sh.o ?? 1;
      ctx.strokeStyle = sh.l;
      ctx.lineWidth = sh.w;
      ctx.stroke(p);
    }
  } else if (pass === 0) {
    const s = sh.s === undefined ? 7 : sh.s;
    if (s > 0) {
      ctx.fillStyle = INK;
      ctx.strokeStyle = INK;
      ctx.lineWidth = s * 2;
      ctx.stroke(p);
      ctx.fill(p);
    }
  } else {
    ctx.globalAlpha = sh.o ?? 1;
    ctx.fillStyle = sh.f;
    ctx.fill(p);
  }
  ctx.restore();
}

function paintShapes(ctx, shapes) {
  let i = 0;
  while (i < shapes.length) {
    const sh = shapes[i];
    const batch = sh.u ? shapes.slice(i).filter((_, k, a) => a.slice(0, k + 1).every((q) => q.u === sh.u)) : [sh];
    for (const b of batch) paintShape(ctx, b, 0);
    for (const b of batch) paintShape(ctx, b, 1);
    i += batch.length;
  }
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/**
 * Paint a coin emblem centred at (cx, cy) with outer radius r (px).
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ticker:string,color:string,accent:string,glyph:string}} coin
 * @param {{ticker?:boolean}} [o] ticker: draw the ribbon with the coin ticker (default true)
 */
export function drawEmblem(ctx, coin, cx, cy, r, { ticker = true } = {}) {
  const L = lay(ticker);
  ctx.save();
  ctx.translate(cx - r, cy - r);
  ctx.scale(r / 50, r / 50);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const disc = (rad, col) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(50, 50, rad, 0, Math.PI * 2);
    ctx.fill();
  };
  disc(49, INK);
  disc(44.5, coin.accent);
  disc(37.5, INK);
  disc(35.5, coin.color);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.arc(50, 50, 32, Math.PI * 1.17, Math.PI * 1.45);
  ctx.stroke();
  ctx.save();
  ctx.translate(L.cx, L.cy);
  ctx.scale(L.k, L.k);
  ctx.translate(-50, -50);
  paintShapes(ctx, symbolOf(coin));
  ctx.restore();
  if (ticker) {
    rr(ctx, RIBBON.x, RIBBON.y, RIBBON.w, RIBBON.h, RIBBON.r);
    ctx.fillStyle = coin.accent;
    ctx.fill();
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = INK;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    rr(ctx, RIBBON.x + 5, RIBBON.y + 3.5, RIBBON.w - 10, 4, 2);
    ctx.fill();
    const t = String(coin.ticker);
    const fs = tickerSize(t.length);
    ctx.font = `900 ${fs}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const mw = ctx.measureText(t).width;
    ctx.save();
    ctx.translate(50, RIBBON.y + RIBBON.h / 2 + fs * 0.36);
    if (mw > 82) ctx.scale(82 / mw, 1);
    ctx.lineWidth = fs * 0.2 * 2;
    ctx.strokeStyle = INK;
    ctx.strokeText(t, 0, 0);
    ctx.fillStyle = '#fffaf0';
    ctx.fillText(t, 0, 0);
    ctx.restore();
  }
  ctx.restore();
}
