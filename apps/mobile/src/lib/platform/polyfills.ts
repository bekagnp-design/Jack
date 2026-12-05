// Native: @ste/core (noble) needs crypto.getRandomValues. Provide it from expo-crypto (OS CSPRNG)
// before any key is generated. Imported first by app/_layout.tsx.
import * as ExpoCrypto from 'expo-crypto';

const g = globalThis as { crypto?: { getRandomValues?: unknown } };
if (typeof g.crypto?.getRandomValues !== 'function') {
  const getRandomValues = <T extends ArrayBufferView | null>(arr: T): T => {
    if (arr) ExpoCrypto.getRandomValues(arr as unknown as Uint8Array);
    return arr;
  };
  if (g.crypto) (g.crypto as { getRandomValues: unknown }).getRandomValues = getRandomValues;
  else (globalThis as { crypto?: unknown }).crypto = { getRandomValues };
}
