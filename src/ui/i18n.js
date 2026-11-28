// UI strings: Georgian (ka) + English (en). Pure data + helpers (no DOM), importable in Node.

export const LANGS = ['ka', 'en'];

export const STRINGS = {
  en: {
    tagline: 'Meme-coin kart racing',
    play: 'RACE',
    garage: 'Garage',
    leaderboard: 'Leaderboard',
    settings: 'Settings',
    back: 'Back',
    done: 'Done',
    colour: 'Colour',
    coin: 'Coin sticker',
    number: 'Number',
    preview: 'Your kart',
    music: 'Music',
    sfx: 'Sound effects',
    haptics: 'Vibration',
    quality: 'Graphics',
    q_low: 'Low',
    q_medium: 'Medium',
    q_high: 'High',
    controls: 'Steer buttons',
    ctl_pair: 'Both left',
    ctl_split: 'Left + right',
    language: 'Language',
    on: 'On',
    off: 'Off',
    lb_title: 'Leaderboard',
    lb_soon: 'Online leaderboard coming soon. Your best is saved on this device.',
    lb_you: 'You',
    lb_empty: 'No races yet',
    pos: 'POS',
    lap: 'LAP',
    time: 'Time',
    best_lap: 'Best lap',
    kmh: 'km/h',
    go: 'GO!',
    final_lap: 'FINAL LAP!',
    lap_toast: 'Lap {lap}/{laps}',
    wrong_way: 'WRONG WAY!',
    finish: 'FINISH!',
    results: 'Results',
    you_place: 'You finished {ord}',
    retry: 'Retry',
    menu: 'Menu',
    dnf: 'DNF',
    est: 'est.',
    driver: 'Driver',
    new_best: 'New best!',
    rotate: 'Turn your phone sideways to race',
    paused: 'Paused',
    resume: 'Resume',
    quit: 'Quit race',
    item_rocket: 'Rocket',
    item_oil: 'Oil slick',
    item_turbo: 'To the moon!',
    item_shield: 'Shield',
    item_bomb: 'Bomb',
    shield_block: 'Blocked!',
    hit: 'Hit!',
    no_preview: '3D preview unavailable',
    tab_hero: 'Driver',
    tab_kart: 'Kart',
    tab_paint: 'Paint',
    next: 'Next',
    tracks: 'Choose track',
    pick_hero: 'Pick your driver',
    pick_body: 'Kart body',
    best: 'Best',
    no_best: 'No time yet',
    laps_n: '{n} laps',
    hero_of: '{i} / {n}',
    selected: 'Selected',
    prev: 'Previous',
  },
  ka: {
    tagline: 'მემ-კოინების კარტინგი',
    play: 'რბოლა',
    garage: 'გარაჟი',
    leaderboard: 'რეიტინგი',
    settings: 'პარამეტრები',
    back: 'უკან',
    done: 'მზადაა',
    colour: 'ფერი',
    coin: 'მონეტის სტიკერი',
    number: 'ნომერი',
    preview: 'შენი კარტი',
    music: 'მუსიკა',
    sfx: 'ხმოვანი ეფექტები',
    haptics: 'ვიბრაცია',
    quality: 'გრაფიკა',
    q_low: 'დაბალი',
    q_medium: 'საშუალო',
    q_high: 'მაღალი',
    controls: 'მართვის ღილაკები',
    ctl_pair: 'ორივე მარცხნივ',
    ctl_split: 'მარცხნივ + მარჯვნივ',
    language: 'ენა',
    on: 'ჩართ.',
    off: 'გამორთ.',
    lb_title: 'რეიტინგი',
    lb_soon: 'ონლაინ რეიტინგი მალე. შენი საუკეთესო შედეგი ამ მოწყობილობაზე ინახება.',
    lb_you: 'შენ',
    lb_empty: 'ჯერ რბოლა არ გქონია',
    pos: 'ადგ.',
    lap: 'წრე',
    time: 'დრო',
    best_lap: 'საუკეთესო წრე',
    kmh: 'კმ/სთ',
    go: 'წავედით!',
    final_lap: 'ბოლო წრე!',
    lap_toast: 'წრე {lap}/{laps}',
    wrong_way: 'არასწორი მიმართულება!',
    finish: 'ფინიში!',
    results: 'შედეგები',
    you_place: 'შენი ადგილი: {ord}',
    retry: 'თავიდან',
    menu: 'მენიუ',
    dnf: 'ვერ დაასრულა',
    est: 'დაახლ.',
    driver: 'მრბოლელი',
    new_best: 'ახალი რეკორდი!',
    rotate: 'რბოლისთვის ტელეფონი გვერდულად დაატრიალე',
    paused: 'პაუზა',
    resume: 'გაგრძელება',
    quit: 'რბოლიდან გასვლა',
    item_rocket: 'რაკეტა',
    item_oil: 'ზეთის ლაქა',
    item_turbo: 'მთვარისკენ!',
    item_shield: 'ფარი',
    item_bomb: 'ბომბი',
    shield_block: 'დაიბლოკა!',
    hit: 'მოგარტყეს!',
    no_preview: '3D ხედი მიუწვდომელია',
    tab_hero: 'მრბოლელი',
    tab_kart: 'კარტი',
    tab_paint: 'საღებავი',
    next: 'შემდეგი',
    tracks: 'აირჩიე ტრასა',
    pick_hero: 'აირჩიე მრბოლელი',
    pick_body: 'კარტის ძარა',
    best: 'რეკორდი',
    no_best: 'დრო ჯერ არ არის',
    laps_n: '{n} წრე',
    hero_of: '{i} / {n}',
    selected: 'არჩეულია',
    prev: 'წინა',
  },
};

/** Translate `key` into `lang`, replacing {vars}. Falls back to English, then to the key. */
export function t(lang, key, vars) {
  let s = (STRINGS[lang] && STRINGS[lang][key]) ?? STRINGS.en[key] ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? String(vars[k]) : m));
  return s;
}

/** Ordinal place: en 1st/2nd/3rd/4th..., ka 1-ლი, მე-2, მე-3 ... */
export function ordinal(lang, n) {
  if (lang === 'ka') return n === 1 ? '1-ლი' : `მე-${n}`;
  const m100 = n % 100;
  const m10 = n % 10;
  const suf = m100 >= 11 && m100 <= 13 ? 'th' : m10 === 1 ? 'st' : m10 === 2 ? 'nd' : m10 === 3 ? 'rd' : 'th';
  return n + suf;
}

/**
 * Default language: Georgian if the Telegram user's language_code is "ka", otherwise
 * English. Outside Telegram the browser language is used the same way.
 * A saved user choice always wins.
 */
export function detectLang({ saved, tgLanguageCode, navigatorLanguage } = {}) {
  if (saved && LANGS.includes(saved)) return saved;
  if (tgLanguageCode) return String(tgLanguageCode).toLowerCase().startsWith('ka') ? 'ka' : 'en';
  if (navigatorLanguage && String(navigatorLanguage).toLowerCase().startsWith('ka')) return 'ka';
  return 'en';
}
