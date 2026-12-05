// Native: biometrics / device passcode before sensitive actions (transfers, showing the phrase).
import * as LocalAuthentication from 'expo-local-authentication';

import type { AuthResult } from '@/lib/wallet/authPolicy';

export type { AuthResult };

export async function deviceAuthAvailable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

export async function authenticate(prompt: string, cancelLabel: string): Promise<AuthResult> {
  try {
    const level = await LocalAuthentication.getEnrolledLevelAsync();
    if (level === LocalAuthentication.SecurityLevel.NONE) return { ok: false, reason: 'unavailable' };
    const r = await LocalAuthentication.authenticateAsync({ promptMessage: prompt, cancelLabel, disableDeviceFallback: false });
    if (r.success) return { ok: true, method: level === LocalAuthentication.SecurityLevel.SECRET ? 'passcode' : 'biometric' };
    return { ok: false, reason: r.error === 'user_cancel' || r.error === 'system_cancel' || r.error === 'app_cancel' ? 'cancelled' : 'failed' };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}

/** true when a passcode or biometric lock is set up; true when unsure (fail closed) */
export async function deviceHasLock(): Promise<boolean> {
  try {
    return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE;
  } catch {
    return true;
  }
}
