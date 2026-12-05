// When does a sensitive action (showing the recovery phrase, sending STE, reading a key that the OS
// keystore does not gate itself) need device authentication, and what do we do when it fails?
// Pure logic with injected platform calls so it can be unit tested.
import type { Protection } from './keystore';

export type AuthResult = { ok: true; method: 'biometric' | 'passcode' } | { ok: false; reason: 'cancelled' | 'unavailable' | 'failed' };

export interface DeviceAuth {
  authenticate(prompt: string, cancelLabel: string): Promise<AuthResult>;
  /** true when the device has a passcode/biometric lock set up; must return true when unsure */
  deviceHasLock(): Promise<boolean>;
}

/**
 * Fail closed: success proceeds; cancel/failure stops; "unavailable" proceeds ONLY when the device
 * really has no lock at all (there is nothing to ask for). An error from the auth API on a device
 * that does have a lock is NOT a pass.
 */
export async function confirmWithDevice(d: DeviceAuth, prompt: string, cancelLabel: string): Promise<boolean> {
  let r: AuthResult;
  try {
    r = await d.authenticate(prompt, cancelLabel);
  } catch {
    r = { ok: false, reason: 'unavailable' };
  }
  if (r.ok) return true;
  if (r.reason !== 'unavailable') return false;
  try {
    return !(await d.deviceHasLock());
  } catch {
    return false;
  }
}

/**
 * Does reading the secret key need an app-level prompt? 'biometric-keystore' items make the OS ask
 * on every read; a plain 'keystore' item does not, so the app must ask before unlocking.
 */
export function unlockNeedsAppAuth(protection: Protection, isWeb: boolean): boolean {
  return !isWeb && protection === 'keystore';
}
