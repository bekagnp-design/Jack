// Hash routes (work on GitHub Pages without server rewrites). Every argument is validated here,
// so views receive only well-formed heights, hashes and addresses.

export type Route =
  | { name: 'home' }
  | { name: 'blocks'; before: number | null }
  | { name: 'block'; height: number }
  | { name: 'blockHash'; hash: string }
  | { name: 'tx'; txId: string }
  | { name: 'account'; address: string }
  | { name: 'post'; postId: string }
  | { name: 'top' }
  | { name: 'epoch'; epoch: number }
  | { name: 'moderation' }
  | { name: 'case'; caseId: string }
  | { name: 'validators' }
  | { name: 'supply' }
  | { name: 'search'; q: string }
  | { name: 'notFound'; path: string };

export const HASH_RE = /^[0-9a-f]{64}$/;
/** bech32m ste1 address shape (full checksum check is done by core's isValidAddress where needed) */
export const ADDRESS_RE = /^ste1[02-9ac-hj-np-z]{6,90}$/;
const INT_RE = /^(0|[1-9][0-9]{0,14})$/;

function int(s: string | undefined): number | null {
  if (s === undefined || !INT_RE.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

export function parseRoute(hash: string): Route {
  let path = hash.startsWith('#') ? hash.slice(1) : hash;
  if (path.length > 300) return { name: 'notFound', path: path.slice(0, 40) };
  if (path.startsWith('/')) path = path.slice(1);
  const qi = path.indexOf('?');
  if (qi >= 0) path = path.slice(0, qi);
  const parts = path.split('/').filter((p) => p.length > 0);
  const [head, arg] = parts;
  if (!head) return { name: 'home' };
  switch (head) {
    case 'blocks': {
      const before = int(arg);
      return { name: 'blocks', before: before !== null && before > 0 ? before : null };
    }
    case 'block': {
      const n = int(arg);
      if (n !== null && n >= 1) return { name: 'block', height: n };
      if (arg && HASH_RE.test(arg)) return { name: 'blockHash', hash: arg };
      break;
    }
    case 'tx':
      if (arg && HASH_RE.test(arg)) return { name: 'tx', txId: arg };
      break;
    case 'account':
      if (arg && ADDRESS_RE.test(arg)) return { name: 'account', address: arg };
      break;
    case 'post':
      if (arg && HASH_RE.test(arg)) return { name: 'post', postId: arg };
      break;
    case 'top':
      return { name: 'top' };
    case 'epoch': {
      const n = int(arg);
      if (n !== null) return { name: 'epoch', epoch: n };
      break;
    }
    case 'moderation':
      return { name: 'moderation' };
    case 'case':
      if (arg && HASH_RE.test(arg)) return { name: 'case', caseId: arg };
      break;
    case 'validators':
      return { name: 'validators' };
    case 'supply':
      return { name: 'supply' };
    case 'search': {
      let q = '';
      try {
        q = decodeURIComponent(arg ?? '');
      } catch {
        q = '';
      }
      return { name: 'search', q: q.trim().slice(0, 120) };
    }
    default:
      break;
  }
  return { name: 'notFound', path: path.slice(0, 40) };
}

export const href = {
  home: () => '#/',
  blocks: (before?: number) => (before ? `#/blocks/${before}` : '#/blocks'),
  block: (height: number) => `#/block/${height}`,
  tx: (id: string) => `#/tx/${id}`,
  account: (a: string) => `#/account/${a}`,
  post: (id: string) => `#/post/${id}`,
  top: () => '#/top',
  epoch: (e: number) => `#/epoch/${e}`,
  moderation: () => '#/moderation',
  case: (id: string) => `#/case/${id}`,
  validators: () => '#/validators',
  supply: () => '#/supply',
  search: (q: string) => `#/search/${encodeURIComponent(q)}`,
};

/** What a search string looks like. Hashes are ambiguous (tx, block, post, case) and are resolved by lookups. */
export type SearchKind = { kind: 'height'; height: number } | { kind: 'hash'; hash: string } | { kind: 'address'; address: string } | { kind: 'none' };

export function classifySearch(q: string): SearchKind {
  const v = q.trim().toLowerCase();
  const n = int(v);
  if (n !== null && n >= 1) return { kind: 'height', height: n };
  const hex = v.startsWith('0x') ? v.slice(2) : v;
  if (HASH_RE.test(hex)) return { kind: 'hash', hash: hex };
  if (ADDRESS_RE.test(v)) return { kind: 'address', address: v };
  return { kind: 'none' };
}
