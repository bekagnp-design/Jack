import { useMemo } from 'react';
import { summarizeDay, type DaySummary } from '@/lib/rewards';
import { useChain } from '@/state/chain';
import { useWallet } from '@/state/wallet';

/** Live estimate of today's rewards (demo: previewEpochRewards on the in-app state; real: not in the RPC yet). */
export function useDay(): DaySummary | null {
  const { backend, height } = useChain();
  const { address } = useWallet();
  return useMemo(() => {
    const demo = backend.demo;
    if (!demo || height === 0) return null;
    const st = demo.sim.getState();
    return summarizeDay(demo.preview(), st.params, address);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, height, address]);
}
