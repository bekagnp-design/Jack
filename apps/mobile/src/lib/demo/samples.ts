// Sample people and posts for DEMO mode (generated colored cards; no real people).
import type { PostCategory } from '@ste/core';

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

export interface SamplePost {
  ka: string;
  en: string;
  emoji: string;
  category: PostCategory;
  /** probability a bot likes it (hidden "quality", gives the day a ranking) */
  q: number;
  palette: number;
  /** AI heuristic will flag it (demo of moderation) */
  scam?: boolean;
}

export const SAMPLE_POSTS: SamplePost[] = [
  { ka: 'მზის ჩასვლა ნარიყალადან. თბილისი ოქროსფერია.', en: 'Sunset from Narikala. Tbilisi turns gold.', emoji: '🌇', category: 'travel', q: 0.92, palette: 1 },
  { ka: 'ხაჭაპური vs პიცა. კამათი დასრულებულია.', en: 'Khachapuri vs pizza. Debate closed.', emoji: '🧀', category: 'food', q: 0.88, palette: 7 },
  { ka: 'ყაზბეგი დილის 6-ზე. ღირდა ადრე ადგომა.', en: 'Kazbegi at 6 am. Worth the early alarm.', emoji: '🏔️', category: 'nature', q: 0.9, palette: 2 },
  { ka: 'ახალი ტრეკი სტუდიიდან. ბასი ძლიერია.', en: 'New track out of the studio. Heavy bass.', emoji: '🎧', category: 'music', q: 0.7, palette: 0 },
  { ka: 'ჩემი კატა ფიქრობს, რომ კლავიატურა მისი საწოლია.', en: 'My cat thinks the keyboard is her bed.', emoji: '🐈', category: 'humor', q: 0.86, palette: 9 },
  { ka: 'ყველაზე მარტივი ჩურჩხელის რეცეპტი.', en: 'The simplest churchkhela recipe.', emoji: '🍇', category: 'food', q: 0.74, palette: 4 },
  { ka: 'ზღვა ბათუმში ნოემბერშიც თბილია.', en: 'The sea in Batumi is warm even in November.', emoji: '🌊', category: 'travel', q: 0.66, palette: 8 },
  { ka: 'Rust თუ Go? ჩემი პასუხი: TypeScript 😅', en: 'Rust or Go? My answer: TypeScript 😅', emoji: '⌨️', category: 'tech', q: 0.62, palette: 5 },
  { ka: 'დინამოს გამარჯვება ბოლო წუთზე!', en: 'Dinamo wins in the last minute!', emoji: '⚽', category: 'sports', q: 0.8, palette: 11 },
  { ka: 'აკვარელი: ძველი თბილისის აივნები.', en: 'Watercolor: old Tbilisi balconies.', emoji: '🎨', category: 'art', q: 0.84, palette: 3 },
  { ka: 'ორშაბათი. ყავა №3.', en: 'Monday. Coffee #3.', emoji: '☕', category: 'humor', q: 0.6, palette: 6 },
  { ka: 'მარტვილის კანიონი — ფერი არ არის შეცვლილი.', en: 'Martvili canyon — no color filter.', emoji: '🛶', category: 'nature', q: 0.87, palette: 5 },
  { ka: 'პირველი ვაზი ჩემს ეზოში. 8000 წლის ტრადიცია.', en: 'First vine in my yard. An 8,000-year tradition.', emoji: '🍷', category: 'general', q: 0.72, palette: 7 },
  { ka: 'ღამის ქალაქი 30 წამიანი ექსპოზიციით.', en: 'The city at night, 30-second exposure.', emoji: '🌃', category: 'art', q: 0.78, palette: 0 },
  { ka: 'ახალი ბლოკჩეინი, რომელიც გემოვნებას აჯილდოებს 👀', en: 'A new chain that rewards taste 👀', emoji: '🪙', category: 'tech', q: 0.68, palette: 6 },
  { ka: 'ბებიას ფხალი > ნებისმიერი რესტორანი.', en: "Grandma's pkhali > any restaurant.", emoji: '🥬', category: 'food', q: 0.81, palette: 10 },
  { ka: 'გუდაურში პირველი თოვლი მოვიდა ❄️', en: 'First snow in Gudauri ❄️', emoji: '🎿', category: 'sports', q: 0.83, palette: 2 },
  { ka: 'ჯაზი ძველ უბანში, პარასკევს 21:00-ზე.', en: 'Jazz in the old town, Friday 9 pm.', emoji: '🎷', category: 'music', q: 0.64, palette: 3 },
  { ka: 'როცა კოდი პირველივე ცდაზე იმუშავებს...', en: 'When the code works on the first try...', emoji: '🤯', category: 'humor', q: 0.76, palette: 9 },
  { ka: 'ვარძია — ქალაქი კლდეში.', en: 'Vardzia — a city carved into rock.', emoji: '🏛️', category: 'travel', q: 0.85, palette: 4 },
  { ka: 'მთვარე დღეს ჩვეულებრივზე დიდია.', en: 'The moon looks bigger than usual tonight.', emoji: '🌕', category: 'nature', q: 0.58, palette: 0 },
  { ka: 'მინიმალიზმი: ერთი ხაზი, ერთი ფერი.', en: 'Minimalism: one line, one color.', emoji: '〰️', category: 'art', q: 0.5, palette: 6 },
  { ka: 'ახალი ამბები: მეტრო ღამითაც იმუშავებს? 🤔', en: 'News: will the metro run at night? 🤔', emoji: '🚇', category: 'news', q: 0.55, palette: 8 },
  { ka: 'რბოლა რუსთავის ტრასაზე. ხმაური!', en: 'Racing at Rustavi circuit. So loud!', emoji: '🏎️', category: 'sports', q: 0.69, palette: 11 },
  { ka: 'სვანური მარილი ყველაფერს უხდება.', en: 'Svan salt goes with everything.', emoji: '🧂', category: 'food', q: 0.73, palette: 10 },
  { ka: 'ეს პოსტი უბრალოდ ნაცრისფერია.', en: 'This post is just grey.', emoji: '🌫️', category: 'other', q: 0.18, palette: 9 },
  { ka: 'რანდომ ფიქრი: ორშაბათი უნდა გაუქმდეს.', en: 'Random thought: Mondays should be abolished.', emoji: '💭', category: 'humor', q: 0.45, palette: 1 },
  { ka: 'ჩემი ძველი ტელეფონის ფოტო, ბოდიში ხარისხისთვის.', en: 'Old phone photo, sorry for the quality.', emoji: '📱', category: 'general', q: 0.22, palette: 5 },
  {
    ka: '🎁 უფასო STE! გამომიგზავნე 10 STE და მიიღე 100 STE უკან!',
    en: '🎁 FREE STE! Send 10 STE and get 100 STE back!',
    emoji: '🎁',
    category: 'other',
    q: 0.05,
    palette: 6,
    scam: true,
  },
  {
    ka: 'საფულის შემოწმება: გამომიგზავნე შენი აღდგენის ფრაზა 🔑',
    en: 'Wallet check: DM me your recovery phrase 🔑',
    emoji: '🔑',
    category: 'other',
    q: 0.03,
    palette: 8,
    scam: true,
  },
];
