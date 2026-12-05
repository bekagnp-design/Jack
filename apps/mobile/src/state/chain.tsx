// Backend selection (DEMO: chain in the app / REAL: node RPC + server) and the live chain head.
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { chainClientForSource, chainClientForUrl } from '@/lib/chain/rpcClient';
import { TxSender } from '@/lib/chain/txSender';
import type { ChainClient, ChainInfoJson } from '@/lib/chain/types';
import { createDemoNetwork, type DemoNetwork } from '@/lib/demo/network';
import { connectionState, type ConnState } from '@/lib/connection';
import { createHttpServer } from '@/lib/server/http';
import type { ServerApi } from '@/lib/server/types';
import { useSettings } from './settings';

export interface Backend {
  mode: 'demo' | 'real';
  chain: ChainClient;
  server: ServerApi;
  sender: TxSender;
  demo: DemoNetwork | null;
}

interface ChainCtx {
  backend: Backend;
  info: ChainInfoJson | null;
  height: number;
  /** demo: prefilled history done; real: first chainInfo received */
  ready: boolean;
  error: string | null;
  /** what the UI may claim about the link: green 'live' only after a real answer */
  conn: ConnState;
  /** REAL: poll the node again right now (offline banner) */
  retry(): void;
  /** best estimate of "now" on chain time (ms): demo = virtual clock, real = wall clock */
  chainNow(): number;
}

const Ctx = createContext<ChainCtx | null>(null);

function makeBackend(mode: 'demo' | 'real', rpcUrl: string, serverUrl: string): Backend {
  if (mode === 'demo') {
    const demo = createDemoNetwork({ nowMs: Date.now() });
    const chain = chainClientForSource(demo.sim);
    return { mode, chain, server: demo.server, sender: new TxSender(chain), demo };
  }
  const chain = chainClientForUrl(rpcUrl);
  return { mode, chain, server: createHttpServer(serverUrl), sender: new TxSender(chain), demo: null };
}

export function ChainProvider({ children }: { children: ReactNode }) {
  const { settings } = useSettings();
  const backend = useMemo(
    () => makeBackend(settings.backend, settings.rpcUrl, settings.serverUrl),
    [settings.backend, settings.rpcUrl, settings.serverUrl],
  );
  const [height, setHeight] = useState(0);
  const [info, setInfo] = useState<ChainInfoJson | null>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failures, setFailures] = useState(0);
  const [retryTick, setRetryTick] = useState(0);
  const infoSeq = useRef(0);

  // demo driver: let the in-app chain follow the wall clock in small CPU-bounded steps
  useEffect(() => {
    setReady(false);
    setInfo(null);
    setHeight(0);
    setFailures(0);
    setError(null);
    const demo = backend.demo;
    if (!demo) return;
    const unsub = demo.sim.subscribe((ev) => {
      if (ev.type === 'block') setHeight(ev.block.header.height);
    });
    let stopped = false;
    const step = () => {
      if (stopped) return;
      const target = Date.now();
      demo.pump(target, 45);
      if (demo.isReady(target)) setReady(true);
    };
    step();
    const timer = setInterval(step, 150);
    return () => {
      stopped = true;
      clearInterval(timer);
      unsub();
    };
  }, [backend]);

  // real node: poll the head
  useEffect(() => {
    if (backend.demo) return;
    let stopped = false;
    const poll = async () => {
      try {
        const i = await backend.chain.call('ste_chainInfo', {});
        if (stopped) return;
        setInfo(i);
        setHeight(i.height);
        setReady(true);
        setError(null);
        setFailures(0);
      } catch (e) {
        if (stopped) return;
        setError(e instanceof Error ? e.message : String(e));
        setFailures((f) => f + 1);
      }
    };
    void poll();
    const timer = setInterval(poll, 2000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [backend, retryTick]);

  // demo: refresh chainInfo on every block
  useEffect(() => {
    if (!backend.demo || height === 0) return;
    const seq = ++infoSeq.current;
    backend.chain
      .call('ste_chainInfo', {})
      .then((i) => {
        if (seq === infoSeq.current) setInfo(i);
      })
      .catch(() => undefined);
  }, [backend, height]);

  const value = useMemo<ChainCtx>(
    () => ({
      backend,
      info,
      height,
      ready,
      error,
      conn: connectionState({ mode: backend.mode, ready, hasInfo: info !== null, failures }),
      retry: () => setRetryTick((n) => n + 1),
      chainNow: () => (backend.demo ? backend.demo.sim.now() : Date.now()),
    }),
    [backend, info, height, ready, error, failures],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useChain(): ChainCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useChain outside ChainProvider');
  return c;
}
