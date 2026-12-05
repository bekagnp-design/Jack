// Builds, signs (on device) and submits transactions. Tracks the next nonce locally so several social txs
// (votes) can be in the mempool at once; on BAD_NONCE it re-reads the account and retries once.
import { addressFromPubKey, makeTx, signTx, type KeyPair, type SignedTx, type Tx, type TxBody } from '@ste/core';
import type { ChainClient, ChainInfoJson, SubmitResultJson } from './types';

export type SendResult = SubmitResultJson & { stx: SignedTx };

export class TxSender {
  private nextNonce: number | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly client: ChainClient) {}

  /** Forget the local nonce (e.g. after switching backend). */
  reset(): void {
    this.nextNonce = null;
  }

  /** Serialized: txs from one wallet are signed one after another so nonces never collide. */
  send(body: TxBody, keys: KeyPair, info?: ChainInfoJson): Promise<SendResult> {
    const run = this.queue.then(() => this.sendNow(body, keys, info, true));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async sendNow(body: TxBody, keys: KeyPair, infoIn: ChainInfoJson | undefined, retry: boolean): Promise<SendResult> {
    const from = addressFromPubKey(keys.pubKey);
    const [info, acct] = await Promise.all([
      infoIn ? Promise.resolve(infoIn) : this.client.call('ste_chainInfo', {}),
      this.client.call('ste_getAccount', { address: from }),
    ]);
    const nonce = Math.max(acct.nonce, this.nextNonce ?? 0);
    const fee = body.type === 'transfer' ? BigInt(info.params.transferFee) : 0n;
    const life = info.params.maxTxLifetimeBlocks;
    const expiry = info.height + Math.max(2, Math.floor((life * 4) / 5));
    const tx = makeTx(body, { chainId: info.chainId, from, nonce, fee, expiry }) as Tx;
    const stx = signTx(tx, keys.privKey);
    const res = await this.client.call('ste_submitTx', { tx: stx });
    if (res.accepted) {
      this.nextNonce = nonce + 1;
      return { ...res, stx };
    }
    if (res.code === 'BAD_NONCE' && retry) {
      this.nextNonce = null;
      return this.sendNow(body, keys, undefined, false);
    }
    return { ...res, stx };
  }
}
