// On-device wallet: key lifecycle, unlock (biometrics), my account view and signed tx submission.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Platform } from 'react-native';
import { addressFromPubKey, toHex, type KeyPair, type TxBody } from '@ste/core';
import type { AccountJson } from '@/lib/chain/types';
import type { SendResult } from '@/lib/chain/txSender';
import {
  createWallet as ksCreate,
  importWallet as ksImport,
  markBackedUp as ksMarkBackedUp,
  readWalletPublic,
  unlockWallet,
  wipeWallet as ksWipe,
  type WalletPublic,
} from '@/lib/wallet/keystore';
import { authenticate, deviceHasLock } from '@/lib/platform/deviceAuth';
import { createSecretStorage } from '@/lib/platform/secureStorage';
import { confirmWithDevice, unlockNeedsAppAuth } from '@/lib/wallet/authPolicy';
import { DEMO_PASSKEY_BYPASS } from '@/lib/server/types';
import { useChain } from './chain';
import { useT } from './settings';

const storage = createSecretStorage();
/** wallets created before this launch are re-registered on the (fresh) demo chain automatically */
const APP_START_MS = Date.now();

interface WalletCtx {
  loading: boolean;
  pub: WalletPublic | null;
  address: string | null;
  account: AccountJson | null;
  unlocked: boolean;
  /** returns the key, unlocking (OS prompt) if needed */
  getKeys(): Promise<KeyPair>;
  lock(): void;
  create(): Promise<{ keys: KeyPair; meta: WalletPublic }>;
  restore(keys: KeyPair): Promise<WalletPublic>;
  wipe(): Promise<void>;
  markBackedUp(): Promise<void>;
  /** sign on device + submit */
  send(body: TxBody): Promise<SendResult>;
  refreshAccount(): void;
  /** DEMO only: register this wallet on the in-app chain with a demo phone (restore / restart) */
  demoRegister(): Promise<boolean>;
  /** posts I voted on in this session (plus those found in my tx history) */
  voted: Set<string>;
  /** direction of my votes that I know of (this session + my tx history): 1 = like, -1 = dislike */
  myVotes: ReadonlyMap<string, 1 | -1>;
  markVoted(postId: string, dir?: 1 | -1): void;
  /** a vote that did not land (rejected / failed): the post is no longer counted as rated */
  unmarkVoted(postId: string): void;
  /** posts I reported in this session: dropped from my feed */
  hidden: Set<string>;
  hidePost(postId: string): void;
}

const Ctx = createContext<WalletCtx | null>(null);

export function WalletProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const { backend, height, info, ready } = useChain();
  const [loading, setLoading] = useState(true);
  const [pub, setPub] = useState<WalletPublic | null>(null);
  const [account, setAccount] = useState<AccountJson | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);
  const [voted, setVoted] = useState<Set<string>>(() => new Set());
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [myVotes, setMyVotes] = useState<ReadonlyMap<string, 1 | -1>>(() => new Map());
  const keysRef = useRef<KeyPair | null>(null);
  const unlocking = useRef<Promise<KeyPair> | null>(null);
  const reRegistering = useRef(false);

  useEffect(() => {
    readWalletPublic(storage)
      .then(setPub)
      .catch(() => setPub(null))
      .finally(() => setLoading(false));
  }, []);

  // native: forget the in-memory key when the app goes to the background
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') {
        keysRef.current = null;
        setUnlocked(false);
      }
    });
    return () => sub.remove();
  }, []);

  const getKeys = useCallback(async () => {
    if (keysRef.current) return keysRef.current;
    if (!unlocking.current) {
      // a plain-keystore key (no per-read OS prompt) is gated by an app-level device check
      const gate = readWalletPublic(storage).then(async (meta) => {
        if (meta !== null && unlockNeedsAppAuth(meta.protection, Platform.OS === 'web')) {
          if (!(await confirmWithDevice({ authenticate, deviceHasLock }, t('wallet.unlockPrompt'), t('cancel')))) throw new Error('LOCKED');
        }
      });
      unlocking.current = gate
        .then(() => unlockWallet(storage, t('wallet.unlockPrompt')))
        .then((k) => {
          keysRef.current = k;
          setUnlocked(true);
          return k;
        })
        .finally(() => {
          unlocking.current = null;
        });
    }
    return unlocking.current;
  }, [t]);

  const lock = useCallback(() => {
    keysRef.current = null;
    setUnlocked(false);
  }, []);

  const create = useCallback(async () => {
    const r = await ksCreate(storage, Date.now(), t('wallet.unlockPrompt'));
    keysRef.current = r.keys;
    setUnlocked(true);
    setPub(r.meta);
    return r;
  }, [t]);

  const restore = useCallback(
    async (keys: KeyPair) => {
      const meta = await ksImport(storage, keys, Date.now(), t('wallet.unlockPrompt'));
      keysRef.current = keys;
      setUnlocked(true);
      setPub(meta);
      return meta;
    },
    [t],
  );

  const wipe = useCallback(async () => {
    await ksWipe(storage);
    keysRef.current = null;
    setUnlocked(false);
    setPub(null);
    setAccount(null);
    // what this wallet rated / reported must not show up under the next one
    setVoted(new Set());
    setMyVotes(new Map());
    setHidden(new Set());
  }, []);

  // votes and reports belong to one account on one chain: start over when either changes (restore, a new
  // wallet, DEMO <-> REAL). Declared before the on-chain fetch below so the reset lands first.
  const address = pub?.address ?? null;
  useEffect(() => {
    setVoted((prev) => (prev.size ? new Set() : prev));
    setMyVotes((prev) => (prev.size ? new Map() : prev));
    setHidden((prev) => (prev.size ? new Set() : prev));
  }, [address, backend]);

  const markBackedUp = useCallback(async () => {
    await ksMarkBackedUp(storage);
    setPub(await readWalletPublic(storage));
  }, []);

  const send = useCallback(
    async (body: TxBody) => {
      const keys = await getKeys();
      const r = await backend.sender.send(body, keys, info ?? undefined);
      setRefreshTick((x) => x + 1);
      return r;
    },
    [backend, getKeys, info],
  );

  const markVoted = useCallback((postId: string, dir?: 1 | -1) => {
    setVoted((prev) => {
      if (prev.has(postId)) return prev;
      const n = new Set(prev);
      n.add(postId);
      return n;
    });
    if (dir) setMyVotes((prev) => (prev.get(postId) === dir ? prev : new Map(prev).set(postId, dir)));
  }, []);

  const unmarkVoted = useCallback((postId: string) => {
    setVoted((prev) => {
      if (!prev.has(postId)) return prev;
      const n = new Set(prev);
      n.delete(postId);
      return n;
    });
    setMyVotes((prev) => {
      if (!prev.has(postId)) return prev;
      const n = new Map(prev);
      n.delete(postId);
      return n;
    });
  }, []);

  const hidePost = useCallback((postId: string) => {
    setHidden((prev) => (prev.has(postId) ? prev : new Set(prev).add(postId)));
  }, []);

  // my account on every block
  useEffect(() => {
    if (!pub || height === 0) return;
    let alive = true;
    backend.chain
      .call('ste_getAccount', { address: pub.address })
      .then((a) => alive && setAccount(a))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [backend, pub, height, refreshTick]);

  // votes already on chain (survives restarts on a real node)
  useEffect(() => {
    if (!pub || !ready) return;
    let alive = true;
    backend.chain
      .call('ste_getAccountTxs', { address: pub.address, limit: 100 })
      .then((txs) => {
        if (!alive) return; // another wallet / chain by now
        const votes = txs.flatMap((x) => (x.stx.tx.type === 'vote' && x.receipt.ok ? [[x.stx.tx.postId, x.stx.tx.dir] as const] : []));
        // a vote tx that failed on chain is no vote: the post can still be rated
        const ids = votes.map(([postId]) => postId);
        if (ids.length) setVoted((prev) => new Set([...prev, ...ids]));
        if (votes.length) setMyVotes((prev) => new Map([...votes, ...prev]));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [backend, pub, ready]);

  const demoRegister = useCallback(async () => {
    const demo = backend.demo;
    if (!demo || reRegistering.current) return false;
    reRegistering.current = true;
    try {
      const keys = await getKeys();
      const address = addressFromPubKey(keys.pubKey);
      const s = await demo.server.otpStart(demo.demoPhoneFor(address));
      const v = await demo.server.otpVerify(s.requestId, s.devCode ?? '');
      if (v.alreadyRegistered) return false;
      const att = await demo.server.passkeyRegisterVerify(v.verificationToken, DEMO_PASSKEY_BYPASS, toHex(keys.pubKey));
      const r = await backend.sender.send({ type: 'register', attestation: att.attestation } as TxBody, keys);
      setRefreshTick((x) => x + 1);
      return r.accepted;
    } catch {
      return false;
    } finally {
      reRegistering.current = false;
    }
  }, [backend, getKeys]);

  // DEMO: the in-app chain restarts on every launch; re-register a wallet from an earlier launch so it can vote.
  useEffect(() => {
    if (!backend.demo || !ready || !pub || !account || account.registered) return;
    if (pub.createdAtMs >= APP_START_MS) return; // created in this session: onboarding registers it
    if (Platform.OS !== 'web' && !keysRef.current) return; // native: wait until the user unlocks
    void demoRegister();
  }, [backend, ready, pub, account, unlocked, demoRegister]);

  const value = useMemo<WalletCtx>(
    () => ({
      loading,
      pub,
      address,
      account,
      unlocked,
      getKeys,
      lock,
      create,
      restore,
      wipe,
      markBackedUp,
      send,
      refreshAccount: () => setRefreshTick((x) => x + 1),
      demoRegister,
      voted,
      myVotes,
      markVoted,
      unmarkVoted,
      hidden,
      hidePost,
    }),
    [loading, pub, account, unlocked, getKeys, lock, create, restore, wipe, markBackedUp, send, voted, myVotes, markVoted, unmarkVoted, hidden, hidePost, demoRegister, address],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWallet(): WalletCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useWallet outside WalletProvider');
  return c;
}
