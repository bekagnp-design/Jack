import { useEffect, useState } from 'react';
import { useChain } from '@/state/chain';

/** ms left in the current day (epoch), ticking every second; null before the first chainInfo. */
export function useEpochClock(): { epoch: number; msLeft: number; dayMs: number; progress: number } | null {
  const { info, chainNow } = useChain();
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, []);
  if (!info) return null;
  const bt = info.params.blockTimeMs;
  const blocksLeft = info.epochEndHeight - info.height;
  const sinceLast = Math.max(0, Math.min(bt, chainNow() - info.lastBlockTimeMs));
  const msLeft = Math.max(0, blocksLeft * bt - sinceLast);
  const dayMs = info.params.epochLengthBlocks * bt;
  return { epoch: info.epoch, msLeft, dayMs, progress: Math.min(1, Math.max(0, 1 - msLeft / dayMs)) };
}
