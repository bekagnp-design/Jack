// Platform-neutral note of a tap that (re)started a video the browser had refused to autoplay (iPhone Low Power
// Mode refuses even muted autoplay). The deck's single-tap pause toggle fires ~260 ms after that tap: it must not
// pause the clip the same tap just started.
let resumedAt = 0;

export function noteBlockedResume(now = Date.now()): void {
  resumedAt = now;
}

export function resumedBlockedRecently(now = Date.now()): boolean {
  return now - resumedAt < 700;
}
