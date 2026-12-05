// Sample people for DEMO mode (no real people). Their posts are the bundled demo clips (videoClips.ts).

export interface DemoPerson {
  name: { ka: string; en: string };
  handle: string;
  hue: number;
}

export const DEMO_PEOPLE: DemoPerson[] = [
  { name: { ka: 'ნინო', en: 'Nino' }, handle: 'nino.art', hue: 330 },
  { name: { ka: 'გიორგი', en: 'Giorgi' }, handle: 'giorgi_g', hue: 210 },
  { name: { ka: 'ანა', en: 'Ana' }, handle: 'ana.travels', hue: 40 },
  { name: { ka: 'ლუკა', en: 'Luka' }, handle: 'luka.music', hue: 270 },
  { name: { ka: 'მარიამი', en: 'Mariam' }, handle: 'mariami', hue: 160 },
  { name: { ka: 'დავითი', en: 'Davit' }, handle: 'dato.tech', hue: 190 },
  { name: { ka: 'ელენე', en: 'Elene' }, handle: 'elene.food', hue: 15 },
  { name: { ka: 'საბა', en: 'Saba' }, handle: 'saba.sport', hue: 100 },
];

/**
 * The daily scam post of the moderation demo: a demo clip posted with one of these captions. The AI heuristic of the
 * mock server flags the caption, the oracle hides the post and the community votes on the case.
 */
export const SCAM_CAPTIONS: { ka: string; en: string }[] = [
  { ka: '🎁 უფასო STE! გამომიგზავნე 10 STE და მიიღე 100 STE უკან!', en: '🎁 FREE STE! Send 10 STE and get 100 STE back!' },
  { ka: 'საფულის შემოწმება: გამომიგზავნე შენი აღდგენის ფრაზა 🔑', en: 'Wallet check: DM me your recovery phrase 🔑' },
];

/** how likely a bot likes the scam post */
export const SCAM_Q = 0.04;
