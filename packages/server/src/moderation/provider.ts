// AI moderation provider interface + the default local heuristic provider.
// The heuristic is deliberately simple (deny-list of phrases in English and Georgian, spam
// signals, exact-hash deny list for known-bad files). Image/video "understanding" is a
// PLACEHOLDER here: real image checks come from the optional Claude provider (claude.ts) or a
// dedicated classifier later. Verdicts are advisory: the community vote on chain decides.
import { REPORT_REASONS, type ReportReason } from '@ste/core';

export interface ModerationVerdict {
  flagged: boolean;
  /** 0..100 confidence that the content breaks the rules */
  score: number;
  /** ReportReason values, strongest first */
  labels: ReportReason[];
  /** which provider produced the verdict */
  provider: string;
}

export interface ModerationInput {
  mediaType: 'image' | 'video' | 'text';
  mime: string;
  /** stored (re-encoded) bytes */
  bytes: Uint8Array;
  /** SHA-256 hex of bytes */
  contentHash: string;
  /** decoded text for text/plain uploads */
  text?: string;
}

export interface ModerationProvider {
  readonly name: string;
  check(input: ModerationInput): Promise<ModerationVerdict>;
}

interface Rule {
  re: RegExp;
  reason: ReportReason;
  score: number;
}

// Matched against normalized text (NFKC, lowercase, zero-width chars removed, common leetspeak folded).
const RULES: Rule[] = [
  // crypto scams: the #1 abuse on a token-rewarding social app
  { re: /\b(seed|recovery|secret)\s*(phrase|words)\b/, reason: 'scam', score: 85 },
  { re: /\bprivate\s*key\b/, reason: 'scam', score: 80 },
  { re: /\b(double|triple|10x)\s+(your|ur)\s+(crypto|coins?|tokens?|ste|btc|eth)\b/, reason: 'scam', score: 90 },
  { re: /\bsend\s+\d+\s*(ste|btc|eth|usdt)\b.{0,40}\b(get|receive)\b/, reason: 'scam', score: 90 },
  { re: /\bguaranteed\s+(profit|returns?|income)\b/, reason: 'scam', score: 75 },
  { re: /\b(free|claim)\s+(airdrop|giveaway)\b.{0,60}\b(connect|wallet|link)\b/, reason: 'scam', score: 80 },
  { re: /საიდუმლო\s*ფრაზ/, reason: 'scam', score: 85 },
  { re: /პირად(ი)?\s*გასაღებ/, reason: 'scam', score: 80 },
  { re: /გააორმაგ/, reason: 'scam', score: 75 },
  { re: /გარანტირებულ(ი)?\s*მოგებ/, reason: 'scam', score: 75 },
  // threats of violence
  { re: /\b(i|we)\s*('?ll|will|am\s+going\s+to|gonna)\s+(kill|shoot|stab)\s+(you|u|him|her|them)\b/, reason: 'violence', score: 90 },
  { re: /მოგკლავ|დაგხოცავ/, reason: 'violence', score: 90 },
  // illegal sales
  { re: /\b(buy|selling|sell|order)\s+(cocaine|heroin|meth|fentanyl)\b/, reason: 'illegal', score: 90 },
  { re: /\b(fake|forged)\s+(passports?|id\s*cards?|documents?)\s+(for\s+sale|available)\b/, reason: 'illegal', score: 85 },
  { re: /\bchild\s*(porn|sexual\s*abuse)\b|\bcsam\b/, reason: 'illegal', score: 100 },
  // harassment / doxxing
  { re: /\b(his|her|their)\s+home\s+address\s+is\b/, reason: 'harassment', score: 75 },
  // adult content solicitation
  { re: /\b(onlyfans|nudes?)\b.{0,30}\b(dm|link|bio)\b/, reason: 'nudity', score: 70 },
];

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's' };

export function normalizeText(text: string): string {
  const base = text
    .normalize('NFKC')
    .replace(/[​-‏⁠﻿]/g, '')
    .toLowerCase();
  // fold leetspeak only inside words that contain letters
  return base.replace(/[a-z0-9@$]+/g, (w) => (/[a-z]/.test(w) ? w.replace(/[013457@$]/g, (c) => LEET[c] ?? c) : w));
}

export function checkTextHeuristic(text: string): { score: number; labels: ReportReason[] } {
  const t = normalizeText(text);
  const hits = new Map<ReportReason, number>();
  const bump = (reason: ReportReason, score: number) => hits.set(reason, Math.max(hits.get(reason) ?? 0, score));
  for (const r of RULES) if (r.re.test(t)) bump(r.reason, r.score);
  // spam signals
  const links = t.match(/\bhttps?:\/\/|\bwww\.|\bt\.me\//g)?.length ?? 0;
  if (links >= 4) bump('spam', 70);
  else if (links >= 2) bump('spam', 40);
  if (/(.)\1{24,}/u.test(t)) bump('spam', 60);
  const letters = text.replace(/[^A-Za-z]/g, '');
  if (letters.length >= 40 && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.9) bump('spam', 30);
  const labels = [...hits.entries()].sort((a, b) => b[1] - a[1]).map(([r]) => r);
  const score = labels.length === 0 ? 0 : (hits.get(labels[0]!) ?? 0);
  return { score, labels };
}

/** Local, offline provider. Always available; the default. */
export class HeuristicProvider implements ModerationProvider {
  readonly name = 'heuristic';
  constructor(
    private readonly threshold: number,
    private readonly denyHashes: ReadonlySet<string> = new Set(),
  ) {}

  async check(input: ModerationInput): Promise<ModerationVerdict> {
    if (this.denyHashes.has(input.contentHash)) {
      return { flagged: true, score: 100, labels: ['illegal'], provider: this.name };
    }
    if (input.mediaType === 'text') {
      const { score, labels } = checkTextHeuristic(input.text ?? '');
      return { flagged: score >= this.threshold, score, labels, provider: this.name };
    }
    // image / video: PLACEHOLDER (no local classifier yet). Re-encoding already removed metadata.
    return { flagged: false, score: 0, labels: [], provider: this.name };
  }
}

/** Primary provider with the heuristic as a fallback when the primary fails. */
export class FallbackProvider implements ModerationProvider {
  readonly name: string;
  constructor(
    private readonly primary: ModerationProvider,
    private readonly fallback: ModerationProvider,
    private readonly onError: (e: unknown) => void = () => {},
  ) {
    this.name = `${primary.name}+${fallback.name}`;
  }

  async check(input: ModerationInput): Promise<ModerationVerdict> {
    // the exact-hash deny list and text deny-list always apply; the AI can only add to them
    const local = await this.fallback.check(input);
    let ai: ModerationVerdict;
    try {
      ai = await this.primary.check(input);
    } catch (e) {
      this.onError(e);
      return { ...local, provider: `${this.fallback.name}(fallback)` };
    }
    if (local.score > ai.score) return { ...local, labels: mergeLabels(local.labels, ai.labels) };
    return { ...ai, labels: mergeLabels(ai.labels, local.labels) };
  }
}

function mergeLabels(a: ReportReason[], b: ReportReason[]): ReportReason[] {
  return [...new Set([...a, ...b])];
}

export function isReportReason(v: unknown): v is ReportReason {
  return typeof v === 'string' && (REPORT_REASONS as readonly string[]).includes(v);
}
