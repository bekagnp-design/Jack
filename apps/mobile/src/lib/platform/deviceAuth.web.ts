// Web test build: no biometrics API for arbitrary confirmation; the UI shows an explicit confirm step instead.
import type { AuthResult } from '@/lib/wallet/authPolicy';

export type { AuthResult };

export async function deviceAuthAvailable(): Promise<boolean> {
  return false;
}

export async function authenticate(_prompt: string, _cancelLabel: string): Promise<AuthResult> {
  return { ok: false, reason: 'unavailable' };
}

/** web test build: no device lock API (the UI uses an explicit confirm step) */
export async function deviceHasLock(): Promise<boolean> {
  return false;
}
