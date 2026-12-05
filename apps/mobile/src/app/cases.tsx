// Community moderation: AI-flagged or reported posts; registered accounts vote keep / remove (weight = STE).
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';
import { Icon } from '@/components/Icon';
import { PostMedia } from '@/components/PostMedia';
import { toast } from '@/components/Toast';
import { Button, Card, Header, Note, Pill, Screen, Segmented, Txt } from '@/components/ui';
import type { CaseJson, PostJson } from '@/lib/chain/types';
import { errCode } from '@/lib/errors';
import { registrationGate } from '@/lib/gate';
import { coarseDuration, fmtSte } from '@/lib/format';
import { errorText, type MessageKey } from '@/lib/i18n';
import { usePeople } from '@/hooks/usePeople';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, radius, space } from '@/theme';

type Item = { c: CaseJson; post: PostJson | null };

/** my vote weight = min(available + locked, cap) (same rule as the chain; display only) */
function myWeight(balance: string, locked: string, cap: string): bigint {
  const w = BigInt(balance) + BigInt(locked);
  const c = BigInt(cap);
  return w < c ? w : c;
}

function CaseCard({ item, onVote, busy }: { item: Item; onVote: (c: CaseJson, choice: 'keep' | 'remove') => void; busy: string | null }) {
  const { t } = useSettings();
  const { height, info } = useChain();
  const { address } = useWallet();
  const people = usePeople();
  const { c, post } = item;
  const keep = BigInt(c.keepWeight);
  const remove = BigInt(c.removeWeight);
  const sum = keep + remove;
  const keepPct = sum > 0n ? Number((keep * 1000n) / sum) / 10 : 50;
  const mine = c.votes.find((v) => v.voter === address);
  const isAuthor = !!post && post.author === address;
  const bt = info?.params.blockTimeMs ?? 2000;
  const left = coarseDuration(Math.max(0, c.closesHeight - height) * bt);
  const quorum = info ? BigInt(info.params.moderation.quorumWeight) : 0n;
  return (
    <Card style={{ gap: space.md }}>
      <View style={{ flexDirection: 'row', gap: space.md }}>
        <View style={{ width: 74, height: 96, borderRadius: radius.sm, overflow: 'hidden', backgroundColor: colors.bgElevated }}>
          {post ? <PostMedia contentHash={post.contentHash} mediaType={post.mediaType} author={post.author} compact /> : null}
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
            <Pill color={colors.danger} bg={colors.dangerSoft}>
              {t(('reason.' + c.reason) as MessageKey)}
            </Pill>
            {c.status !== 'open' ? (
              <Pill color={c.status === 'removed' ? colors.danger : colors.ok} bg={c.status === 'removed' ? colors.dangerSoft : colors.okSoft}>
                {t(('cases.outcome.' + c.status) as MessageKey)}
              </Pill>
            ) : null}
          </View>
          <Txt v="bodyStrong" numberOfLines={1}>
            {post ? people(post.author).name : c.postId.slice(0, 12)}
          </Txt>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name={c.openedBy === 'oracle' ? 'zap' : 'flag'} size={13} color={colors.textDim} />
            <Txt v="small">{c.openedBy === 'oracle' ? t('cases.openedByOracle', { score: c.aiScore ?? 0 }) : t('cases.openedByReports')}</Txt>
          </View>
          {c.status === 'open' ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Icon name="clock" size={13} color={colors.textDim} />
              <Txt v="small">{t('cases.closesIn', { t: `${left.value} ${t(('unit.' + left.unit) as MessageKey)}` })}</Txt>
            </View>
          ) : null}
        </View>
      </View>
      <View style={{ gap: 6 }}>
        <View style={{ flexDirection: 'row', height: 8, borderRadius: 4, overflow: 'hidden', backgroundColor: colors.lineSoft }}>
          <View style={{ width: `${keepPct}%`, backgroundColor: sum > 0n ? colors.ok : colors.lineSoft }} />
          <View style={{ flex: 1, backgroundColor: sum > 0n ? colors.danger : colors.lineSoft }} />
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <Txt v="small" color={colors.ok}>
            {t('cases.keep')} {fmtSte(keep, 2)}
          </Txt>
          <Txt v="small" color={colors.textMute}>
            {c.votes.length} {t('cases.voters')}
          </Txt>
          <Txt v="small" color={colors.danger}>
            {t('cases.remove')} {fmtSte(remove, 2)}
          </Txt>
        </View>
        {c.status === 'open' && quorum > 0n ? (
          <Txt v="small" color={colors.textMute}>
            {t('cases.quorum', { q: fmtSte(quorum, 0) })}
          </Txt>
        ) : null}
      </View>
      {c.status === 'open' ? (
        mine ? (
          <Note icon="check" tone="ok">
            {t('cases.voted')}: {t(mine.choice === 'keep' ? 'cases.keep' : 'cases.remove')} · {fmtSte(mine.weight, 2)} STE
          </Note>
        ) : isAuthor ? (
          <Note icon="info">{t('err.AUTHOR_CANNOT_VOTE')}</Note>
        ) : (
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <Button title={t('cases.keep')} icon="check" kind="secondary" small style={{ flex: 1 }} onPress={() => onVote(c, 'keep')} loading={busy === c.id + 'keep'} disabled={!!busy} />
            <Button title={t('cases.remove')} icon="x" kind="danger" small style={{ flex: 1 }} onPress={() => onVote(c, 'remove')} loading={busy === c.id + 'remove'} disabled={!!busy} />
          </View>
        )
      ) : null}
    </Card>
  );
}

export default function Cases() {
  const { t, lang } = useSettings();
  const { backend, height, info } = useChain();
  const wallet = useWallet();
  const [tab, setTab] = useState<'open' | 'closed'>('open');
  const [items, setItems] = useState<Item[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const lists =
      tab === 'open'
        ? [await backend.chain.call('ste_listCases', { status: 'open', limit: 50 })]
        : await Promise.all([backend.chain.call('ste_listCases', { status: 'removed', limit: 25 }), backend.chain.call('ste_listCases', { status: 'kept', limit: 25 })]);
    const cases = lists.flat().sort((a, b) => b.openedHeight - a.openedHeight);
    const posts = await Promise.all(cases.map((c) => backend.chain.call('ste_getPost', { postId: c.postId }).catch(() => null)));
    return cases.map((c, i) => ({ c, post: posts[i] ?? null }));
  }, [backend, tab]);

  useEffect(() => {
    let alive = true;
    load()
      .then((r) => alive && setItems(r))
      .catch(() => alive && setItems([]));
    return () => {
      alive = false;
    };
  }, [load, height]);

  async function vote(c: CaseJson, choice: 'keep' | 'remove') {
    const blocked = registrationGate(wallet.account, 'moderate');
    if (blocked) return toast(t(blocked), 'error');
    setBusy(c.id + choice);
    try {
      const r = await wallet.send({ type: 'moderation_vote', caseId: c.id, choice });
      toast(r.accepted ? t('cases.voteSent') : errorText(lang, r.code), r.accepted ? 'ok' : 'error');
    } catch (e) {
      toast(errorText(lang, errCode(e)), 'error');
    } finally {
      setBusy(null);
    }
  }

  const w = wallet.account && info ? myWeight(wallet.account.balance, wallet.account.locked, info.params.moderation.voteWeightCap) : 0n;
  return (
    <Screen header={<Header title={t('cases.title')} />}>
      <View style={{ gap: space.md, paddingTop: space.sm }}>
        <Txt v="body" color={colors.textDim}>
          {t('cases.subtitle')}
        </Txt>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Icon name="scale" size={20} color={colors.gold} />
          <Txt v="body" style={{ flex: 1 }}>
            {t('cases.myWeight')}
          </Txt>
          <Txt v="num" color={w > 0n ? colors.gold : colors.textMute}>
            {fmtSte(w, 2)} STE
          </Txt>
        </Card>
        {w === 0n ? <Note icon="info">{t('cases.noWeight')}</Note> : null}
        <Segmented
          options={[
            { key: 'open', label: t('cases.open') },
            { key: 'closed', label: t('cases.closed') },
          ]}
          value={tab}
          onChange={(k) => {
            setItems(null);
            setTab(k);
          }}
        />
        {items === null ? (
          <Txt v="small">{t('loading')}</Txt>
        ) : items.length === 0 ? (
          <Note icon="check">{t('cases.none')}</Note>
        ) : (
          items.map((it) => <CaseCard key={it.c.id} item={it} onVote={vote} busy={busy} />)
        )}
      </View>
    </Screen>
  );
}
