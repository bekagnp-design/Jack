// Profile: identity, stats, my posts (from my own post txs, so hidden/removed ones show too), my reports,
// links to community moderation and settings.
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { PostMedia } from '@/components/PostMedia';
import { Avatar, Card, Note, Pill, Screen, SectionTitle, Txt } from '@/components/ui';
import type { PostJson, TxLookupJson } from '@/lib/chain/types';
import { fmtInt, shortAddr } from '@/lib/format';
import type { MessageKey } from '@/lib/i18n';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, radius, space } from '@/theme';

interface MyReport {
  txId: string;
  postId: string;
  reason: string;
  height: number;
  post: PostJson | null;
}

function Stat({ value, label, color }: { value: string; label: string; color?: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center', gap: 2, paddingVertical: space.md }}>
      <Txt v="numLg" color={color}>
        {value}
      </Txt>
      <Txt v="small" center numberOfLines={1}>
        {label}
      </Txt>
    </View>
  );
}

function LinkRow({ icon, title, sub, onPress, testID }: { icon: IconName; title: string; sub?: string; onPress: () => void; testID?: string }) {
  return (
    <Pressable onPress={onPress} testID={testID} accessibilityRole="button" style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
        <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={19} color={colors.gold} />
        </View>
        <View style={{ flex: 1 }}>
          <Txt v="bodyStrong">{title}</Txt>
          {sub ? <Txt v="small">{sub}</Txt> : null}
        </View>
        <Icon name="chevron" size={18} color={colors.textMute} />
      </Card>
    </Pressable>
  );
}

const STATUS_COLOR = { visible: colors.ok, hidden: colors.like, removed: colors.danger } as const;

export default function Profile() {
  const { t } = useSettings();
  const { backend, info, height } = useChain();
  const { address, account, pub } = useWallet();
  const [txs, setTxs] = useState<TxLookupJson[] | null>(null);
  const [posts, setPosts] = useState<PostJson[]>([]);
  const [reports, setReports] = useState<MyReport[]>([]);
  const [openCases, setOpenCases] = useState(0);

  // my txs (refreshed every few blocks)
  const tick = Math.floor(height / 3);
  useEffect(() => {
    if (!address || height === 0) return;
    let alive = true;
    backend.chain
      .call('ste_getAccountTxs', { address, limit: 100 })
      .then((r) => alive && setTxs(r))
      .catch(() => alive && setTxs([]));
    backend.chain
      .call('ste_listCases', { status: 'open', limit: 50 })
      .then((c) => alive && setOpenCases(c.length))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, address, tick]);

  useEffect(() => {
    if (!txs) return;
    let alive = true;
    const postIds = txs.filter((x) => x.stx.tx.type === 'post').map((x) => x.txId);
    const reportTxs = txs.flatMap((x) => (x.stx.tx.type === 'report' ? [{ txId: x.txId, postId: x.stx.tx.postId, reason: x.stx.tx.reason, height: x.height }] : []));
    const ids = [...new Set([...postIds, ...reportTxs.map((r) => r.postId)])];
    Promise.all(ids.map((postId) => backend.chain.call('ste_getPost', { postId }).catch(() => null))).then((res) => {
      if (!alive) return;
      const byId = new Map(res.filter((p): p is PostJson => !!p).map((p) => [p.id, p]));
      setPosts(postIds.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : [])));
      setReports(reportTxs.map((r) => ({ ...r, post: byId.get(r.postId) ?? null })));
    });
    return () => {
      alive = false;
    };
  }, [backend, txs]);

  const totalLikes = useMemo(() => posts.reduce((s, p) => s + p.likes, 0), [posts]);
  const today = account && info && account.usage.epoch === info.epoch ? account.usage : null;
  const joinedEpoch = account?.joinedHeight != null && info ? Math.floor((account.joinedHeight - 1) / info.params.epochLengthBlocks) : null;
  const young = joinedEpoch !== null && info ? info.epoch - joinedEpoch < info.params.seniority.youngAccountEpochs : false;

  return (
    <Screen>
      <View style={{ paddingTop: space.md, gap: space.md }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Txt v="h1">{t('profile.title')}</Txt>
          <Pressable onPress={() => router.push('/settings')} accessibilityRole="button" accessibilityLabel={t('profile.settings')} testID="open-settings" style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: colors.bgElevated, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="settings" size={20} />
          </Pressable>
        </View>

        <Card glow style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <Avatar hue={45} label={address?.slice(4) ?? '?'} size={62} />
          <View style={{ flex: 1, gap: 4 }}>
            <Txt v="mono" style={{ fontSize: 14 }}>
              {address ? shortAddr(address, 12, 6) : '—'}
            </Txt>
            <View style={{ flexDirection: 'row', gap: 6, flexWrap: 'wrap' }}>
              {account?.registered ? (
                <Pill color={colors.ok} bg={colors.okSoft}>
                  {t('profile.registered')}
                </Pill>
              ) : (
                <Pill color={colors.danger} bg={colors.dangerSoft}>
                  {t('profile.unregistered')}
                </Pill>
              )}
              {young ? <Pill>{t('profile.young')}</Pill> : null}
            </View>
            {joinedEpoch !== null ? (
              <Txt v="small">
                {t('profile.joined')}: {t('rewards.epoch', { n: joinedEpoch + 1 })}
                {pub?.protection === 'biometric-keystore' ? ' · ' + t('profile.bioOn') : ''}
              </Txt>
            ) : null}
          </View>
        </Card>

        <Card style={{ flexDirection: 'row', paddingVertical: 0, paddingHorizontal: 0 }}>
          <Stat value={fmtInt(account?.reputation ?? 0)} label={t('profile.reputation')} color={colors.gold} />
          <View style={{ width: 1, backgroundColor: colors.lineSoft, marginVertical: space.md }} />
          <Stat value={fmtInt(totalLikes)} label={t('profile.likes')} color={colors.like} />
          <View style={{ width: 1, backgroundColor: colors.lineSoft, marginVertical: space.md }} />
          <Stat value={fmtInt(today?.votes ?? 0)} label={t('profile.votesToday')} />
          <View style={{ width: 1, backgroundColor: colors.lineSoft, marginVertical: space.md }} />
          <Stat value={fmtInt(posts.length)} label={t('profile.postsCount')} />
        </Card>

        <SectionTitle right={<Txt v="small">{posts.length}</Txt>}>{t('profile.myPosts')}</SectionTitle>
        {posts.length === 0 ? (
          <Pressable onPress={() => router.navigate('/create')}>
            <Note icon="plus">{txs === null ? t('loading') : t('profile.noPosts')}</Note>
          </Pressable>
        ) : (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {posts.map((p) => (
              <View key={p.id} style={{ width: '31.8%', aspectRatio: 0.72, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.bgElevated }}>
                <PostMedia contentHash={p.contentHash} mediaType={p.mediaType} active={false} compact />
                <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 6, backgroundColor: 'rgba(6,7,10,0.6)', flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <Icon name="heart" size={12} color={colors.like} />
                  <Txt v="small" style={{ fontSize: 11 }}>
                    {p.likes}
                  </Txt>
                  <Icon name="x" size={12} color={colors.dislike} />
                  <Txt v="small" style={{ fontSize: 11 }}>
                    {p.dislikes}
                  </Txt>
                  <View style={{ flex: 1 }} />
                  <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: STATUS_COLOR[p.status] }} />
                </View>
                {p.finalRank !== null ? (
                  <View style={{ position: 'absolute', top: 6, left: 6, backgroundColor: colors.gold, borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 1 }}>
                    <Txt v="num" color="#16130A" style={{ fontSize: 11 }}>
                      #{p.finalRank}
                    </Txt>
                  </View>
                ) : null}
                {p.status !== 'visible' ? (
                  <View style={{ position: 'absolute', top: 6, right: 6, backgroundColor: colors.overlay, borderRadius: radius.pill, paddingHorizontal: 6, paddingVertical: 1 }}>
                    <Txt v="small" style={{ fontSize: 10 }} color={STATUS_COLOR[p.status]}>
                      {t(('post.status.' + p.status) as MessageKey)}
                    </Txt>
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        )}

        <SectionTitle>{t('profile.reports')}</SectionTitle>
        {reports.length === 0 ? (
          <Note icon="flag">{t('profile.noReports')}</Note>
        ) : (
          <Card style={{ paddingVertical: space.xs }}>
            {reports.map((r, i) => (
              <View key={r.txId} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.lineSoft }}>
                <Icon name="flag" size={16} color={colors.danger} />
                <View style={{ flex: 1 }}>
                  <Txt v="bodyStrong">{t(('reason.' + r.reason) as MessageKey)}</Txt>
                  <Txt v="small" color={colors.textMute}>
                    {t('tx.block', { h: r.height })} · {r.postId.slice(0, 10)}
                    {r.post ? ` · ${r.post.reportCount} ${t('profile.reporters')}` : ''}
                  </Txt>
                </View>
                {r.post ? (
                  <Txt v="small" color={STATUS_COLOR[r.post.status]}>
                    {t(('post.status.' + r.post.status) as MessageKey)}
                  </Txt>
                ) : null}
              </View>
            ))}
          </Card>
        )}

        <View style={{ gap: space.sm, marginTop: space.lg }}>
          <LinkRow icon="scale" title={t('profile.moderation')} sub={t('profile.moderationSub') + (openCases ? ` · ${openCases}` : '')} onPress={() => router.push('/cases')} testID="open-cases" />
          <LinkRow icon="settings" title={t('profile.settings')} onPress={() => router.push('/settings')} />
        </View>
      </View>
    </Screen>
  );
}
