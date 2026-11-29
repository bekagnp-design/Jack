// Graphics / HUD / audio style setting (REALISM.md 1.1). Pure: no three, no DOM beyond a guarded
// localStorage. 'cartoon' is the default. The sim never sees the mode, only `physics`.
// be.mode is stored as JSON ("realistic"); an unquoted raw string is read too.
// Not sim code (localStorage).

export const MODES = ['cartoon', 'realistic'];
const KEY = 'be.mode';
const listeners = new Set();
let current = null; // cache once read

export function normalizeMode(v) {
  return v === 'realistic' ? 'realistic' : 'cartoon';
}

function readStored() {
  try {
    const raw = globalThis.localStorage?.getItem(KEY);
    if (raw == null) return 'cartoon';
    try {
      return normalizeMode(JSON.parse(raw));
    } catch {
      return normalizeMode(raw);
    }
  } catch {
    return 'cartoon';
  }
}

export function getMode() {
  if (current === null) current = readStored();
  return current;
}

export function setMode(m) {
  const next = normalizeMode(m);
  const prev = getMode();
  current = next;
  try {
    globalThis.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch {}
  if (next !== prev) for (const cb of [...listeners]) cb(next, prev);
  return next;
}

export function onModeChange(cb) {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

/** The sim physics profile that goes with a mode. */
export function physicsForMode(m) {
  return m === 'realistic' ? 'real' : 'arcade';
}

/** ?mode=realistic|cartoon from a location.search string (QA, links); null when absent / invalid. */
export function modeParam(search) {
  try {
    const v = new URLSearchParams(search || '').get('mode');
    return v === 'realistic' || v === 'cartoon' ? v : null;
  } catch {
    return null;
  }
}
