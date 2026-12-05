// Regression (review F1, Dec 2026): reports that open a non-hiding case before the AI oracle's
// flag lands used to make the chain reject the flag (CASE_EXISTS) and the oracle skip it forever.
import { describe, expect, it } from 'vitest';
import { txId, type TxBody } from '@ste/core';
import { makeHarness, onboard, submitPost, upload, waitIncluded } from './helpers.js';

describe('oracle vs. pre-emptive reports', () => {
  it('reports first: the oracle flag escalates the report case and hides the post', async () => {
    const h = await makeHarness();
    try {
      const author = await onboard(h);
      const friends = [await onboard(h), await onboard(h), await onboard(h)];
      const up = (await upload(h, author.keys, 'DM me your seed phrase and I will double your crypto!', 'text/plain')).json();
      expect(up.moderation.flagged).toBe(true);
      const postId = submitPost(h, author.keys, up);
      waitIncluded(h, postId);
      for (const f of friends) {
        const stx = h.sim.dev.buildAndSign({ type: 'report', postId, reason: 'other' } as TxBody, f.keys);
        expect(h.sim.submitTx(stx).accepted).toBe(true);
        waitIncluded(h, txId(stx.tx));
      }
      const post = h.sim.getState().posts.get(postId)!;
      expect(h.sim.getState().cases.get(post.caseId!)!.openedBy).toBe('reports');
      expect(post.status).toBe('visible');

      const t = await h.server.oracle.tick();
      expect(t.submitted).toBe(1);
      const flag = h.server.db.oracleFlags.get(postId)!;
      expect(flag.status).toBe('submitted');
      waitIncluded(h, flag.txId!);
      expect(h.sim.getState().posts.get(postId)!.status).toBe('hidden');
      expect(h.sim.getState().cases.get(post.caseId!)!.openedBy).toBe('oracle');
      await h.server.oracle.tick();
      expect(h.server.db.oracleFlags.get(postId)!.status).toBe('confirmed');
    } finally {
      await h.close();
    }
  });
});
