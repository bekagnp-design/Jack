// Why an on-chain action is not possible yet, with a message for THAT action (pure, unit tested).
import type { MessageKey } from './i18n';

export type GatedAction = 'post' | 'report' | 'moderate' | 'vote';

/** null = allowed; otherwise the message to show */
export function registrationGate(account: { registered: boolean } | null | undefined, action: GatedAction): MessageKey | null {
  if (account === null || account === undefined) return 'gate.notLoaded';
  if (!account.registered) return `gate.notRegistered.${action}`;
  return null;
}
