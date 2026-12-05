// Local "AI" moderation heuristic used by the DEMO mock server (the real server has its own provider
// interface: local heuristic or Claude API). Scores 0..100; >= FLAG_THRESHOLD is flagged.
import type { ReportReason } from '@ste/core';
import type { ModerationVerdict } from './types';

export const FLAG_THRESHOLD = 70;

const RULES: { re: RegExp; label: ReportReason; score: number }[] = [
  { re: /seed\s*phrase|recovery\s*phrase|private\s*key|საიდუმლო\s*ფრაზ|აღდგენის\s*ფრაზ/i, label: 'scam', score: 95 },
  { re: /send\s+\d+[\s\S]{0,20}(get|receive)\s+\d+|გამომიგზავნე[\s\S]{0,40}მიიღე/i, label: 'scam', score: 90 },
  { re: /free\s+(ste|crypto|tokens?)|უფასო\s+(ste|კრიპტო|ტოკენ)/i, label: 'scam', score: 75 },
  { re: /giveaway|airdrop\s+claim|double\s+your/i, label: 'scam', score: 72 },
  { re: /(buy|join)\s+now[\s\S]{0,30}(t\.me|telegram)|t\.me\//i, label: 'spam', score: 70 },
  { re: /\b(kill|murder)\s+(you|them)\b/i, label: 'violence', score: 85 },
];

export function moderateText(text: string): ModerationVerdict {
  let score = 0;
  const labels = new Set<string>();
  for (const r of RULES) {
    if (r.re.test(text)) {
      score = Math.max(score, r.score);
      labels.add(r.label);
    }
  }
  return { flagged: score >= FLAG_THRESHOLD, score, labels: [...labels].sort() };
}

export function topLabel(v: ModerationVerdict): ReportReason {
  const l = v.labels[0];
  return (l === 'scam' || l === 'spam' || l === 'violence' ? l : 'other') as ReportReason;
}
