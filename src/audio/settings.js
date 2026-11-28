// Audio settings persisted to localStorage (key 'be.audio'). Safe without window/localStorage.

const KEY = 'be.audio';
// v2 (round 3): the engine got much quieter by default; older saved engine levels are reset.
export const SETTINGS_VERSION = 2;

export const DEFAULT_SETTINGS = Object.freeze({
  master: 0.8, // 0..1
  sfx: 0.9, // 0..1 (one-shots, tyres, rumble)
  engine: 0.35, // 0..1 (player + bot engines, under the sfx toggle; low by default)
  music: 0.55, // 0..1
  sfxOn: true,
  musicOn: true,
});

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);

export function loadSettings() {
  const s = { ...DEFAULT_SETTINGS };
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null;
    if (raw) {
      const o = JSON.parse(raw);
      for (const k of ['master', 'sfx', 'engine', 'music']) if (Number.isFinite(o?.[k])) s[k] = clamp01(o[k]);
      if (!(o?.v >= SETTINGS_VERSION)) s.engine = DEFAULT_SETTINGS.engine;
      for (const k of ['sfxOn', 'musicOn']) if (typeof o?.[k] === 'boolean') s[k] = o[k];
    }
  } catch {
    /* private mode / corrupt value: defaults */
  }
  return s;
}

export function saveSettings(s) {
  try {
    if (typeof localStorage !== 'undefined') localStorage.setItem(KEY, JSON.stringify({ ...s, v: SETTINGS_VERSION }));
  } catch {
    /* quota / private mode */
  }
}

export { clamp01 };
