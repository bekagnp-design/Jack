// Web: real WebAuthn passkey ceremony with the registrar's options (@simplewebauthn/browser).
import { browserSupportsWebAuthn, startRegistration } from '@simplewebauthn/browser';

export function passkeySupported(): boolean {
  try {
    return browserSupportsWebAuthn();
  } catch {
    return false;
  }
}

export async function createPasskey(optionsJSON: Record<string, unknown>): Promise<unknown> {
  return startRegistration({ optionsJSON: optionsJSON as unknown as Parameters<typeof startRegistration>[0]['optionsJSON'] });
}
