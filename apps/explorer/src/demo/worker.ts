// Web Worker entry: runs the demo chain off the main thread (signature checks of 4 validators
// per block would otherwise make scrolling stutter). Messages: see engine.ts (HostToDemo / DemoToHost).
import { createDemoLoop, type DemoToHost, type HostToDemo } from './engine.js';

const ctx = self as unknown as {
  postMessage(msg: DemoToHost): void;
  onmessage: ((ev: MessageEvent<HostToDemo>) => void) | null;
};

const handle = createDemoLoop({
  post: (m) => ctx.postMessage(m),
  now: () => Date.now(),
  schedule: (fn, ms) => {
    setTimeout(fn, ms);
  },
});

ctx.onmessage = (ev) => {
  const m = ev.data;
  if (typeof m !== 'object' || m === null) return;
  handle(m);
};
