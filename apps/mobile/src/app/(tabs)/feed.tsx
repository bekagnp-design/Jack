import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, useWindowDimensions, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSequence, withTiming, Easing } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { BalancePill } from '@/components/BalancePill';
import { Logo } from '@/components/Brand';
import { HeartBurst } from '@/components/HeartBurst';
import { InstallHint } from '@/components/InstallHint';
import { Icon } from '@/components/Icon';
import { PostRail, RAIL_RIGHT, RAIL_WIDTH, railGap, railHeight } from '@/components/PostRail';
import { SwipeDeck, type DeckHandle, type RenderRail, type SwipeDir } from '@/components/SwipeDeck';
import { toast } from '@/components/Toast';
import { Button, Txt } from '@/components/ui';
import type { PostJson } from '@/lib/chain/types';
import { errCode } from '@/lib/errors';
import { mergeQueue, recycleSkipped } from '@/lib/feedQueue';
import { registrationGate } from '@/lib/gate';
import { fmtCountdown } from '@/lib/format';
import { errorText } from '@/lib/i18n';
import { useEpochClock } from '@/hooks/useEpochClock';
import { usePlaybackAllowed } from '@/hooks/usePlayback';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, MAX_WIDTH, radius, space } from '@/theme';

/** height of the floating header row (below the safe-area top inset) */
const HEADER_H = 54;
// the "+1" pops just above the rail's heart (the rail sits space.lg above the tab bar) and lifts a little, inside the
// rail column: it never covers the post text; on a very short screen it stays below the header / install hint
const BURST_H = 40;
const BURST_W = RAIL_WIDTH + 30;
const BURST_RISE = 18;

function Burst({ id, dir, onDone, areaH, coverTop }: { id: number; dir: 'like' | 'dislike'; onDone: (id: number) => void; areaH: number; coverTop: number }) {
  const { t } = useSettings();
  const aboveHeart = space.lg + railHeight(true, railGap(useWindowDimensions().height)) + 2;
  const bottom = areaH > 0 ? Math.min(aboveHeart, areaH - coverTop - 4 - BURST_H - BURST_RISE) : aboveHeart;
  const y = useSharedValue(0);
  const o = useSharedValue(0);
  const s = useSharedValue(0.6);
  useEffect(() => {
    o.value = withSequence(withTiming(1, { duration: 140 }), withTiming(1, { duration: 520 }), withTiming(0, { duration: 340 }));
    s.value = withTiming(1, { duration: 260, easing: Easing.out(Easing.back(2)) });
    y.value = withTiming(-BURST_RISE, { duration: 1000, easing: Easing.out(Easing.cubic) }, () => scheduleOnRN(onDone, id));
  }, [id, o, s, y, onDone]);
  const st = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateY: y.value }, { scale: s.value }] }));
  const c = dir === 'like' ? colors.like : colors.dislike;
  return (
    <Animated.View
      pointerEvents="none"
      testID="plus-one"
      style={[{ position: 'absolute', right: RAIL_RIGHT + RAIL_WIDTH / 2 - BURST_W / 2, width: BURST_W, height: BURST_H, bottom, alignItems: 'center', justifyContent: 'center' }, st]}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(8,9,12,0.88)', borderRadius: radius.pill, borderWidth: 1.5, borderColor: c, paddingLeft: 8, paddingRight: 9, paddingVertical: 2 }}>
        <Txt v="num" color={colors.gold} style={{ fontSize: 19, lineHeight: 24 }}>
          +1
        </Txt>
        <Txt v="label" color={colors.text} style={{ fontSize: 11, lineHeight: 15 }} numberOfLines={1}>
          {t('pointOne')}
        </Txt>
      </View>
    </Animated.View>
  );
}

export default function Feed() {
  const { t, lang } = useSettings();
  const { backend, height, ready } = useChain();
  const wallet = useWallet();
  const insets = useSafeAreaInsets();
  const clock = useEpochClock();
  // videos play only while the feed tab is focused and the page / app is visible
  const playbackAllowed = usePlaybackAllowed();
  const [queue, setQueue] = useState<PostJson[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [bursts, setBursts] = useState<{ id: number; dir: 'like' | 'dislike' }[]>([]);
  const [hearts, setHearts] = useState<{ id: number; x: number; y: number }[]>([]);
  /** room taken by the "Add to Home Screen" hint under the header (0 when not shown) */
  const [hintH, setHintH] = useState(0);
  const [areaH, setAreaH] = useState(0);
  /** posts swiped away (voted or skipped), in swipe order */
  const seen = useRef(new Set<string>());
  const lastSwiped = useRef<string | null>(null);
  const deck = useRef<DeckHandle>(null);
  const burstSeq = useRef(0);
  const { voted, hidden, address, account } = wallet;

  const low = queue.length < 2;
  // refresh the queue on every block
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    backend.chain
      .call('ste_getFeed', { sort: 'new', limit: 50 })
      .then((page) => {
        if (!alive) return;
        const exclude = new Set([...seen.current, ...voted, ...hidden]);
        const rated = new Set([...voted, ...hidden]);
        setQueue((q) => {
          const next = mergeQueue(q, page.posts, address, exclude);
          // nearly through today's posts: the ones only skipped come back rather than an empty screen
          const back = recycleSkipped(next, page.posts, address, [...seen.current], rated, lastSwiped.current);
          return back.length > 0 ? [...next, ...back] : next;
        });
        setLoaded(true);
      })
      .catch(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
    // also right away when the queue runs low (skipped posts may come back), not only on the next block
  }, [backend, height, ready, address, voted, hidden, low]);

  // a post I just reported disappears at once (not only on the next block)
  useEffect(() => {
    if (hidden.size > 0) setQueue((q) => q.filter((p) => !hidden.has(p.id)));
  }, [hidden]);

  const canVote = useCallback(() => {
    const blocked = registrationGate(account, 'vote');
    if (blocked) {
      toast(t(blocked), 'error');
      return false;
    }
    return true;
  }, [account, t]);

  const removeBurst = useCallback((id: number) => setBursts((b) => b.filter((x) => x.id !== id)), []);
  const removeHeart = useCallback((id: number) => setHearts((h) => h.filter((x) => x.id !== id)), []);

  // double-tap = like: a big heart where the finger was. The deck has already claimed that card (no other
  // rating can reach it) and sends it to the right itself a moment later, so the like is always for this post.
  const onDoubleTap = useCallback((_post: PostJson, x: number, y: number) => {
    const id = ++burstSeq.current;
    setHearts((h) => [...h.slice(-2), { id, x, y }]);
    if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
  }, []);

  const renderRail = useCallback<RenderRail>(
    (post, interactive) => (
      <PostRail
        post={post}
        myVote={null}
        likes={post.likes}
        dislikes={post.dislikes}
        onLike={() => deck.current?.fly('like')}
        onDislike={() => deck.current?.fly('dislike')}
        onSkip={() => deck.current?.fly('skip')}
        interactive={interactive}
        sound
      />
    ),
    [],
  );

  const onSwiped = useCallback(
    (dir: SwipeDir, post: PostJson) => {
      // re-adding moves it to the end of the swipe order (a recycled skip that is skipped again)
      seen.current.delete(post.id);
      seen.current.add(post.id);
      lastSwiped.current = post.id;
      setQueue((q) => q.filter((p) => p.id !== post.id));
      if (dir === 'skip') return;
      wallet.markVoted(post.id);
      if (Platform.OS !== 'web') void Haptics.impactAsync(dir === 'like' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
      wallet
        .send({ type: 'vote', postId: post.id, dir: dir === 'like' ? 1 : -1 })
        .then((r) => {
          if (!r.accepted) {
            // not rated after all (daily limit, rate limit, ...): it may be rated later, e.g. from the viewer.
            // ALREADY_VOTED means the chain does have my vote.
            if (r.code !== 'ALREADY_VOTED') wallet.unmarkVoted(post.id);
            // the post was hidden by moderation while it was on screen (it is kept under the finger): not an error
            if (r.code === 'POST_HIDDEN') toast(t('feed.voteHidden'), 'info');
            else toast(t('feed.voteFailed', { code: errorText(lang, r.code) }), 'error');
            return;
          }
          // +1 (and "liked" in the profile) only once the vote was actually accepted
          wallet.markVoted(post.id, dir === 'like' ? 1 : -1);
          const id = ++burstSeq.current;
          setBursts((b) => [...b.slice(-3), { id, dir }]);
        })
        .catch((e) => {
          wallet.unmarkVoted(post.id);
          toast(t('feed.voteFailed', { code: errorText(lang, errCode(e)) }), 'error');
        });
    },
    [wallet, t, lang],
  );

  const headerH = insets.top + HEADER_H;
  /** what floats over the top of the post: the header, and the install hint while it is shown */
  const coverTop = headerH + hintH;
  const empty = (
    <Animated.View entering={FadeIn} style={{ flex: 1, marginTop: coverTop + 4, marginHorizontal: 10, marginBottom: 10, borderRadius: radius.xl, backgroundColor: colors.bgElevated, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.md, borderWidth: 1, borderColor: colors.lineSoft }}>
      <View style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="check" size={36} color={colors.gold} stroke={2.4} />
      </View>
      <Txt v="h2" center>
        {loaded ? t('feed.empty') : t('loading')}
      </Txt>
      {loaded ? (
        <>
          <Txt v="body" center color={colors.textDim}>
            {clock ? t('feed.emptyNextDay', { time: fmtCountdown(clock.msLeft) }) : t('feed.emptySub')}
          </Txt>
          <Button title={t('tab.create')} icon="plus" onPress={() => router.push('/create')} style={{ marginTop: space.sm, alignSelf: 'stretch' }} />
        </>
      ) : null}
    </Animated.View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', flex: 1, overflow: 'hidden' }} onLayout={(e) => setAreaH(e.nativeEvent.layout.height)}>
        {/* the post fills the whole screen; the header floats over it */}
        <SwipeDeck ref={deck} posts={queue} onSwiped={onSwiped} canVote={canVote} empty={empty} onDoubleTap={onDoubleTap} insetTop={coverTop} renderRail={renderRail} playbackAllowed={playbackAllowed} />
        {hearts.map((h) => (
          <HeartBurst key={h.id} id={h.id} x={h.x} y={h.y} onDone={removeHeart} />
        ))}
        {bursts.map((b) => (
          <Burst key={b.id} id={b.id} dir={b.dir} onDone={removeBurst} areaH={areaH} coverTop={coverTop} />
        ))}
        <View pointerEvents="box-none" style={{ position: 'absolute', top: 0, left: 0, right: 0, paddingTop: insets.top }}>
          <LinearGradient colors={['rgba(6,7,10,0.55)', 'rgba(6,7,10,0)']} pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: headerH + 24 }} />
          <View pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.md, height: HEADER_H, gap: 8 }}>
            <View pointerEvents="box-none" style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
              <Logo size={30} />
              {clock ? (
                <Pressable
                  onPress={() => router.push('/rewards')}
                  accessibilityRole="button"
                  accessibilityLabel={t('rewards.epoch', { n: clock.epoch + 1 }) + ' · ' + fmtCountdown(clock.msLeft)}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(14,15,19,0.55)', borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 5, borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)', flexShrink: 1 }}
                >
                  <Icon name="clock" size={13} color={colors.text} />
                  <Txt v="num" style={{ fontSize: 12.5, lineHeight: 16 }} color={colors.text} numberOfLines={1}>
                    {t('rewards.epoch', { n: clock.epoch + 1 })} · {fmtCountdown(clock.msLeft)}
                  </Txt>
                </Pressable>
              ) : null}
            </View>
            <BalancePill />
          </View>
          <InstallHint onHeight={setHintH} />
        </View>
      </View>
    </View>
  );
}
