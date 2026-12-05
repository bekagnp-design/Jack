// Web test build: no biometrics API for arbitrary confirmation; the UI shows an explicit confirm step instead.
export type AuthResult = { ok: true; method: 'biometric' | 'passcode' } | { ok: false; reason: 'cancelled' | 'unavailable' | 'failed' };

export async function deviceAuthAvailable(): Promise<boolean> {
  return false;
}

export async function authenticate(_prompt: string, _cancelLabel: string): Promise<AuthResult> {
  return { ok: false, reason: 'unavailable' };
}
