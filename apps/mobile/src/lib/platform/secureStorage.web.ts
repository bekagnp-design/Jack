// Web secret storage (TEST BUILD ONLY — the web export exists for testing; real users use the phone app).
// Values are encrypted with AES-GCM under a NON-EXTRACTABLE WebCrypto key kept in IndexedDB, and the
// ciphertext is stored in localStorage. Script running on this origin could still use the key, so this
// is not hardware-backed; the UI says so.
import type { SecretStorage } from '@/lib/wallet/keystore';

const DB = 'ste-keystore';
const STORE = 'keys';
const WRAP_ID = 'wrap-v1';
const PREFIX = 'ste.sec.';

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function idbGet<T>(db: IDBDatabase, key: string): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const r = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    r.onsuccess = () => resolve(r.result as T | undefined);
    r.onerror = () => reject(r.error);
  });
}

function idbPut(db: IDBDatabase, key: string, value: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

let wrapKey: Promise<CryptoKey> | null = null;
function getWrapKey(): Promise<CryptoKey> {
  if (!wrapKey) {
    wrapKey = (async () => {
      const db = await idb();
      const existing = await idbGet<CryptoKey>(db, WRAP_ID);
      if (existing) return existing;
      const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
      await idbPut(db, WRAP_ID, k);
      return k;
    })();
    wrapKey.catch(() => {
      wrapKey = null;
    });
  }
  return wrapKey;
}

const b64 = {
  enc(u: Uint8Array): string {
    let s = '';
    for (const b of u) s += String.fromCharCode(b);
    return btoa(s);
  },
  dec(s: string): Uint8Array<ArrayBuffer> {
    const bin = atob(s);
    const u = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    return u;
  },
};

async function encrypt(key: string, value: string): Promise<string> {
  const k = await getWrapKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(key) }, k, new TextEncoder().encode(value)),
  );
  return 'v1:' + b64.enc(iv) + ':' + b64.enc(ct);
}

async function decrypt(key: string, blob: string): Promise<string | null> {
  const [v, ivS, ctS] = blob.split(':');
  if (v !== 'v1' || !ivS || !ctS) return null;
  const k = await getWrapKey();
  try {
    const pt = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64.dec(ivS), additionalData: new TextEncoder().encode(key) },
      k,
      b64.dec(ctS),
    );
    return new TextDecoder().decode(pt);
  } catch {
    return null;
  }
}

export function createSecretStorage(): SecretStorage {
  const ls = typeof localStorage !== 'undefined' ? localStorage : null;
  const mem = new Map<string, string>();
  const read = (k: string) => (ls ? ls.getItem(PREFIX + k) : (mem.get(k) ?? null));
  const write = (k: string, v: string) => (ls ? ls.setItem(PREFIX + k, v) : mem.set(k, v));
  return {
    protection: 'web-crypto',
    async get(key, opts) {
      const raw = read(key);
      if (raw === null) return null;
      return opts?.auth ? decrypt(key, raw) : raw;
    },
    async set(key, value, opts) {
      write(key, opts?.auth ? await encrypt(key, value) : value);
      return 'web-crypto';
    },
    async remove(key) {
      if (ls) ls.removeItem(PREFIX + key);
      else mem.delete(key);
    },
  };
}
