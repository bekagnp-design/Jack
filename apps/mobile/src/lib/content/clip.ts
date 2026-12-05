// DEMO ONLY: a bundled demo clip posted by a demo bot. The chain needs a unique contentHash per post and the same clip
// is posted again on later demo days, so the "file" the bot uploads to the in-app mock server is this small
// descriptor (clip id + salt); its SHA-256 goes on chain and the app plays the bundled clip it names. The real
// server never serves this type (it only stores what users upload), and the app only reads it from the mock.
import { utf8Decode, utf8Encode } from '@ste/core';

export const DEMO_CLIP_MIME = 'application/vnd.ste.demo-clip+json';

export interface ClipDoc {
  v: 1;
  kind: 'ste-demo-clip';
  clip: string;
  salt: string;
}

const CLIP_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export function isClipId(x: unknown): x is string {
  return typeof x === 'string' && CLIP_ID.test(x);
}

export function encodeClipDoc(clip: string, salt: string): Uint8Array {
  if (!isClipId(clip)) throw new Error('bad clip id');
  const doc: ClipDoc = { v: 1, kind: 'ste-demo-clip', clip, salt: salt.slice(0, 64) };
  return utf8Encode(JSON.stringify(doc));
}

/** Strict parse; null for anything that is not a clip descriptor. */
export function decodeClipDoc(bytes: Uint8Array): ClipDoc | null {
  if (bytes.length > 512) return null;
  try {
    const o = JSON.parse(utf8Decode(bytes)) as Partial<ClipDoc>;
    if (o.v !== 1 || o.kind !== 'ste-demo-clip' || !isClipId(o.clip) || typeof o.salt !== 'string' || o.salt.length > 64) return null;
    return { v: 1, kind: 'ste-demo-clip', clip: o.clip, salt: o.salt };
  } catch {
    return null;
  }
}
