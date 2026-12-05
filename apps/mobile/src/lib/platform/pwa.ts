// Native: nothing to do (the home-screen links only exist in the web export).
export function fixPwaLinks(): void {}

/** native apps are already full screen */
export function offerHomeScreenInstall(): boolean {
  return false;
}
