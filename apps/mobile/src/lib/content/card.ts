// "Generated colored cards": text posts are stored as a small JSON document (the media file); its SHA-256
// is the on-chain contentHash. Colors are derived from the hash so every card looks distinct and nobody
// can make a card look different from what its hash says.
import { isHex, sha256, toHex, utf8Decode, utf8Encode, type PostCategory } from '@ste/core';
import { POST_CATEGORIES } from '@ste/core';

export interface CardDoc {
  v: 1;
  kind: 'ste-card';
  /** Georgian text (may be empty when only `en` is given) */
  ka: string;
  en: string;
  emoji: string;
  /** palette index chosen by the author (0..PALETTES.length-1) or -1 = from hash */
  palette: number;
  /** uniqueness salt (two identical cards must not collide on chain: DUPLICATE_POST) */
  salt: string;
}

export const CARD_TEXT_MAX = 280;

/** Premium dark gradients (top -> bottom), tuned for white text. */
export const PALETTES: readonly (readonly [string, string, string])[] = [
  ['#2B1055', '#7597DE', '#0E0F13'],
  ['#3A1C71', '#D76D77', '#FFAF7B'],
  ['#0F2027', '#203A43', '#2C5364'],
  ['#42275A', '#734B6D', '#0E0F13'],
  ['#1D2B64', '#F8CDDA', '#1D2B64'],
  ['#134E5E', '#71B280', '#0E0F13'],
  ['#232526', '#414345', '#FFC83D'],
  ['#4B1248', '#F0C27B', '#0E0F13'],
  ['#0B486B', '#F56217', '#0E0F13'],
  ['#1F1C2C', '#928DAB', '#0E0F13'],
  ['#3E5151', '#DECBA4', '#0E0F13'],
  ['#5A3F37', '#2C7744', '#0E0F13'],
];

export function paletteFor(contentHash: string, chosen: number): readonly [string, string, string] {
  if (Number.isSafeInteger(chosen) && chosen >= 0 && chosen < PALETTES.length) return PALETTES[chosen]!;
  const n = isHex(contentHash, 32) ? parseInt(contentHash.slice(0, 8), 16) : 0;
  return PALETTES[n % PALETTES.length]!;
}

export function encodeCard(doc: Omit<CardDoc, 'v' | 'kind'>): Uint8Array {
  const clean: CardDoc = {
    v: 1,
    kind: 'ste-card',
    ka: doc.ka.slice(0, CARD_TEXT_MAX),
    en: doc.en.slice(0, CARD_TEXT_MAX),
    emoji: [...doc.emoji].slice(0, 4).join(''),
    palette: doc.palette,
    salt: doc.salt.slice(0, 32),
  };
  return utf8Encode(JSON.stringify(clean));
}

/** Strict parse; null for anything that is not a valid card. */
export function decodeCard(bytes: Uint8Array): CardDoc | null {
  if (bytes.length > 4096) return null;
  try {
    const o = JSON.parse(utf8Decode(bytes)) as Partial<CardDoc>;
    if (o.v !== 1 || o.kind !== 'ste-card') return null;
    if (typeof o.ka !== 'string' || typeof o.en !== 'string' || typeof o.emoji !== 'string' || typeof o.salt !== 'string') return null;
    if (!Number.isSafeInteger(o.palette)) return null;
    if (o.ka.length > CARD_TEXT_MAX || o.en.length > CARD_TEXT_MAX) return null;
    return o as CardDoc;
  } catch {
    return null;
  }
}

export function contentHashOf(bytes: Uint8Array): string {
  return toHex(sha256(bytes));
}

export function isCategory(c: unknown): c is PostCategory {
  return (POST_CATEGORIES as readonly unknown[]).includes(c);
}
