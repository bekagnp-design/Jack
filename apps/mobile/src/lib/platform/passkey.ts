// Native: platform passkeys need a native module (e.g. react-native-passkey) in a development build;
// Expo Go cannot create them. Until the dev build lands, native REAL mode reports "unsupported" and the
// UI explains it (DEMO mode uses the labelled bypass).
export function passkeySupported(): boolean {
  return false;
}

export async function createPasskey(_optionsJSON: Record<string, unknown>): Promise<unknown> {
  throw new Error('PASSKEY_NEEDS_DEV_BUILD');
}
