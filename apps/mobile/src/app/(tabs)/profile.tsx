// Profile: identity, stats, three grids (my posts — from my own post txs, so hidden/removed ones show too —,
// posts I liked, my private bookmarks), my reports, links to community moderation and settings.
import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, View } from 'react-native';
import { Icon, type IconName } from '@/components/Icon';
import { PostThumb } from '@/components/PostThumb';
import { Avatar, Button, Card, Note, Pill, Screen, Segmented, SectionTitle, Txt } from '@/components/ui';
import type { PostJson, TxLookupJson } from '@/lib/chain/types';
import { fmtInt, shortAddr } from '@/lib/format';
import type { MessageKey } from '@/lib/i18n';
import { likedPostIds } from '@/lib/likedPosts';
import { useBookmarks } from '@/state/bookmarks';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, space } from '@/theme';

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

type GridTab = 'posts' | 'liked' | 'saved';
/** thumbnails shown (and refreshed from chain) at a time: each one loads its own media */
const GRID_PAGE = 60;

function Grid({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View>;
}

export default function Profile() {
  const { t } = useSettings();
  const { backend, info, height } = useChain();
  const { address, account, pub, myVotes } = useWallet();
  const bookmarks = useBookmarks();
  const [tab, setTab] = useState<GridTab>('posts');
  const [savedLimit, setSavedLimit] = useState(GRID_PAGE);
  /** fresh chain data of liked / saved posts */
  const [byId, setById] = useState<ReadonlyMap<string, PostJson>>(() => new Map());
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

  // liked: my vote txs (dir 1) + this session's likes; saved: the device's bookmarks
  const likedIds = useMemo(() => (txs ? likedPostIds(txs, myVotes) : likedPostIds([], myVotes)), [txs, myVotes]);
  const savedIds = useMemo(() => bookmarks.list.map((b) => b.id), [bookmarks.list]);
  const wanted = tab === 'liked' ? likedIds.slice(0, GRID_PAGE) : tab === 'saved' ? savedIds.slice(0, savedLimit) : null;
  const wantedKey = wanted ? wanted.join(',') : '';
  useEffect(() => {
    if (!wanted || wanted.length === 0) return;
    let alive = true;
    Promise.all(wanted.map((postId) => backend.chain.call('ste_getPost', { postId }).catch(() => null))).then((res) => {
      if (!alive) return;
      const fresh = new Map(res.filter((p): p is PostJson => !!p).map((p) => [p.id, p]));
      setById((prev) => new Map([...prev, ...fresh]));
      if (tab === 'saved') bookmarks.refresh(fresh);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, tab, wantedKey, tick]);
  const likedPosts = likedIds.slice(0, GRID_PAGE).flatMap((pid) => (byId.has(pid) ? [byId.get(pid)!] : []));
  const savedMore = Math.max(0, bookmarks.list.length - savedLimit);
  const savedPosts = bookmarks.list.slice(0, savedLimit).flatMap((b) => {
    const p = byId.get(b.id) ?? b.post;
    return p ? [p] : [];
  });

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

        <View style={{ marginTop: space.lg, gap: space.md }}>
          <Segmented<GridTab>
            role="tab"
            value={tab}
            onChange={setTab}
            options={[
              { key: 'posts', label: t('profile.tab.posts'), testID: 'profile-tab-posts' },
              { key: 'liked', label: t('profile.tab.liked'), testID: 'profile-tab-liked' },
              { key: 'saved', label: t('profile.tab.saved'), testID: 'profile-tab-saved' },
            ]}
          />
          {tab === 'posts' ? (
            posts.length === 0 ? (
              <Pressable onPress={() => router.navigate('/create')} accessibilityRole="button">
                <Note icon="plus">{txs === null ? t('loading') : t('profile.noPosts')}</Note>
              </Pressable>
            ) : (
              <Grid>
                {posts.map((p, i) => (
                  <PostThumb key={p.id} post={p} showStatus saved={bookmarks.ids.has(p.id)} testID={'thumb-posts-' + i} />
                ))}
              </Grid>
            )
          ) : tab === 'liked' ? (
            likedPosts.length === 0 ? (
              <Note icon="heart">{txs === null || (likedIds.length > 0 && byId.size === 0) ? t('loading') : t('profile.noLiked')}</Note>
            ) : (
              <Grid>
                {likedPosts.map((p, i) => (
                  <PostThumb key={p.id} post={p} saved={bookmarks.ids.has(p.id)} testID={'thumb-liked-' + i} />
                ))}
              </Grid>
            )
          ) : (
            <>
              <Note icon="lock">{t('profile.savedPrivate')}</Note>
              {savedPosts.length === 0 ? (
                <Note icon="bookmark">{bookmarks.loaded ? t('profile.noSaved') : t('loading')}</Note>
              ) : (
                <Grid>
                  {savedPosts.map((p, i) => (
                    <PostThumb key={p.id} post={p} saved testID={'thumb-saved-' + i} />
                  ))}
                </Grid>
              )}
              {savedMore > 0 ? (
                <Button
                  title={t('profile.showMore', { n: savedMore })}
                  kind="secondary"
                  small
                  onPress={() => setSavedLimit((n) => n + GRID_PAGE)}
                  testID="saved-more"
                />
              ) : null}
            </>
          )}
        </View>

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
