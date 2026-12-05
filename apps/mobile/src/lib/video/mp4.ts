// ISO-BMFF (MP4 / iPhone .mov) helpers, pure and isomorphic. The same rules as the real server
// (packages/server/src/media/process.ts): metadata boxes are blanked in place (renamed "free", payload zeroed, sizes
// unchanged) and the duration is read from the movie header. The app uses them to know what the server will store
// (so it can verify the stored video without downloading it again), to read a video's duration where the picker
// does not report one, and in the DEMO mock server.

const TOP_LEVEL_KEEP = new Set(['ftyp', 'moov', 'mdat', 'free', 'skip', 'wide']);
const SCRUB = new Set(['udta', 'meta', 'uuid']);
const CONTAINERS_TO_WALK = new Set(['moov', 'trak']);
const MAX_BOXES = 10_000;

interface Box {
  type: string;
  start: number;
  headerLen: number;
  end: number;
}

function ascii(b: Uint8Array, from: number, to: number): string {
  let s = '';
  for (let i = from; i < to; i++) s += String.fromCharCode(b[i]!);
  return s;
}

/** boxes of b[from, to); null when the structure is broken */
function readBoxes(b: Uint8Array, from: number, to: number, counter: { n: number }): Box[] | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const boxes: Box[] = [];
  let p = from;
  while (p < to) {
    if (++counter.n > MAX_BOXES || to - p < 8) return null;
    let size = view.getUint32(p);
    const type = ascii(b, p + 4, p + 8);
    let headerLen = 8;
    if (size === 1) {
      if (to - p < 16) return null;
      const big = view.getBigUint64(p + 8);
      if (big > BigInt(Number.MAX_SAFE_INTEGER)) return null;
      size = Number(big);
      headerLen = 16;
    } else if (size === 0) size = to - p;
    if (size < headerLen || p + size > to || !/^[\x20-\x7e\xa9]{4}$/.test(type)) return null;
    boxes.push({ type, start: p, headerLen, end: p + size });
    p += size;
  }
  return boxes;
}

/** The boxes the server blanks (top level outside the allowlist; udta / meta / uuid inside moov and trak). */
function boxesToBlank(b: Uint8Array): Box[] | null {
  const counter = { n: 0 };
  const top = readBoxes(b, 0, b.length, counter);
  if (!top || top[0]?.type !== 'ftyp') return null;
  const out: Box[] = [];
  const walk = (boxes: Box[], depth: number): boolean => {
    for (const box of boxes) {
      if (SCRUB.has(box.type)) out.push(box);
      else if (CONTAINERS_TO_WALK.has(box.type) && depth < 4) {
        const kids = readBoxes(b, box.start + box.headerLen, box.end, counter);
        if (!kids || !walk(kids, depth + 1)) return false;
      }
    }
    return true;
  };
  for (const box of top) {
    if (box.type === 'moov') {
      const kids = readBoxes(b, box.start + box.headerLen, box.end, counter);
      if (!kids || !walk(kids, 1)) return null;
    } else if (!TOP_LEVEL_KEEP.has(box.type)) out.push(box);
  }
  return out;
}

/** What the server stores for these bytes (null: it would refuse them). */
export function sanitizeMp4(raw: Uint8Array): Uint8Array | null {
  const blank = boxesToBlank(raw);
  if (!blank) return null;
  const out = raw.slice();
  for (const box of blank) {
    out.set([0x66, 0x72, 0x65, 0x65], box.start + 4); // "free"
    out.fill(0, box.start + box.headerLen, box.end);
  }
  return out;
}

/**
 * true when `stored` is `sent` with nothing changed except boxes blanked in place (renamed "free", payload all
 * zero): a server that sanitized honestly, not one that served a different video.
 */
export function mp4SanitizedFrom(sent: Uint8Array, stored: Uint8Array): boolean {
  if (sent.length !== stored.length) return false;
  const counter = { n: 0 };
  // every box of `sent` a metadata scrub may blank (never the media: mdat, moov, trak, ...)
  const candidates: Box[] = [];
  const collect = (boxes: Box[] | null, depth: number): boolean => {
    if (!boxes) return false;
    for (const box of boxes) {
      if (SCRUB.has(box.type) || (depth === 0 && !TOP_LEVEL_KEEP.has(box.type))) candidates.push(box);
      if ((box.type === 'moov' || CONTAINERS_TO_WALK.has(box.type)) && depth < 4 && !SCRUB.has(box.type)) {
        if (!collect(readBoxes(sent, box.start + box.headerLen, box.end, counter), depth + 1)) return false;
      }
    }
    return true;
  };
  if (!collect(readBoxes(sent, 0, sent.length, counter), 0)) return false;
  const allowed = new Uint8Array(sent.length);
  for (const box of candidates) {
    if (ascii(stored, box.start + 4, box.start + 8) !== 'free') continue;
    let zero = true;
    for (let i = box.start + box.headerLen; i < box.end && zero; i++) zero = stored[i] === 0;
    if (zero) allowed.fill(1, box.start + 4, box.end);
  }
  for (let i = 0; i < sent.length; i++) if (sent[i] !== stored[i] && allowed[i] === 0) return false;
  return true;
}

/** Duration stated by the movie header (moov/mvhd v0/v1; fragmented: mvex/mehd). null when unknown. */
export function mp4DurationMs(b: Uint8Array): number | null {
  const counter = { n: 0 };
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const moov = readBoxes(b, 0, b.length, counter)?.find((x) => x.type === 'moov');
  if (!moov) return null;
  const kids = readBoxes(b, moov.start + moov.headerLen, moov.end, counter);
  const mvhd = kids?.find((x) => x.type === 'mvhd');
  if (!kids || !mvhd) return null;
  const p = mvhd.start + mvhd.headerLen;
  let timescale: number;
  let duration: number;
  if (b[p] === 1) {
    if (mvhd.end - p < 32) return null;
    timescale = view.getUint32(p + 20);
    const d = view.getBigUint64(p + 24);
    if (d === 0xffffffffffffffffn || d > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    duration = Number(d);
  } else if (b[p] === 0) {
    if (mvhd.end - p < 20) return null;
    timescale = view.getUint32(p + 12);
    duration = view.getUint32(p + 16);
    if (duration === 0xffffffff) return null;
  } else return null;
  if (timescale === 0) return null;
  if (duration === 0) {
    const mvex = kids.find((x) => x.type === 'mvex');
    const mehd = mvex ? readBoxes(b, mvex.start + mvex.headerLen, mvex.end, counter)?.find((x) => x.type === 'mehd') : undefined;
    if (!mehd) return null;
    const q = mehd.start + mehd.headerLen;
    if (b[q] === 1 && mehd.end - q >= 12) duration = Number(view.getBigUint64(q + 4));
    else if (b[q] === 0 && mehd.end - q >= 8) duration = view.getUint32(q + 4);
    if (!Number.isSafeInteger(duration) || duration === 0) return null;
  }
  return Math.round((duration * 1000) / timescale);
}
