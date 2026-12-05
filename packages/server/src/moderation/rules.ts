// Published moderation rules (docs/MODERATION_RULES.md). rulesHash = SHA-256 of the file bytes,
// which must equal the chain's params.moderation.rulesHash.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

export interface ModerationRules {
  version: number;
  rulesHash: string;
  text: { ka: string; en: string };
  /** the whole file (used in the AI system prompt) */
  full: string;
}

export function parseRules(bytes: Uint8Array): ModerationRules {
  const full = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const rulesHash = createHash('sha256').update(bytes).digest('hex');
  const kaAt = full.indexOf('<!-- lang:ka -->');
  const enAt = full.indexOf('<!-- lang:en -->');
  if (kaAt < 0 || enAt < 0 || enAt < kaAt) throw new Error('moderation rules: missing <!-- lang:ka --> / <!-- lang:en --> sections');
  const ka = full.slice(kaAt + '<!-- lang:ka -->'.length, enAt).trim();
  const en = full.slice(enAt + '<!-- lang:en -->'.length).trim();
  const m = /moderation rules v(\d+)/i.exec(full);
  return { version: m ? Number(m[1]) : 1, rulesHash, text: { ka, en }, full };
}

export function loadRules(path: string): ModerationRules {
  return parseRules(readFileSync(path));
}
