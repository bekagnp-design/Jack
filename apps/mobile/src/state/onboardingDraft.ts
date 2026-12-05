// In-memory state of the onboarding steps (never persisted: tokens are short-lived).
export interface OnboardingDraft {
  phone: string | null;
  requestId: string | null;
  devCode: string | null;
  verificationToken: string | null;
  passkeyCredential: unknown;
}

export const draft: OnboardingDraft = {
  phone: null,
  requestId: null,
  devCode: null,
  verificationToken: null,
  passkeyCredential: null,
};

export function resetDraft(): void {
  draft.phone = null;
  draft.requestId = null;
  draft.devCode = null;
  draft.verificationToken = null;
  draft.passkeyCredential = null;
}
