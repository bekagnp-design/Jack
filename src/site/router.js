// KartCoin site: hash routes (pure). '#/' home, '#/markets', '#/coin/<coingeckoId>',
// '#/league', '#/me'. Unknown routes fall back to home.

export const ROUTES = Object.freeze(['home', 'markets', 'coin', 'league', 'me']);

/** '#/coin/pepe' -> { name: 'coin', id: 'pepe' }; '#/markets' -> { name: 'markets' }. */
export function parseHash(hash) {
  const raw = String(hash ?? '').replace(/^#/, '').replace(/^\/+/, '');
  const [path] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map((p) => {
    try { return decodeURIComponent(p); } catch { return p; }
  });
  const name = (parts[0] || 'home').toLowerCase();
  if (name === 'coin') {
    const id = String(parts[1] || '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 80);
    return id ? { name: 'coin', id } : { name: 'markets' };
  }
  if (ROUTES.includes(name)) return { name };
  return { name: 'home' };
}

/** Route -> hash href. */
export function hrefFor(name, id) {
  if (name === 'coin' && id) return `#/coin/${encodeURIComponent(id)}`;
  if (!name || name === 'home') return '#/';
  return `#/${name}`;
}

/** Bottom-nav tab that is highlighted for a route (coin pages belong to Markets). */
export function tabFor(route) {
  const n = route && route.name;
  if (n === 'coin') return 'markets';
  return ROUTES.includes(n) ? n : 'home';
}
