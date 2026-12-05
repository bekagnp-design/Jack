import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSequence, withTiming, Easing } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { BalancePill } from '@/components/BalancePill';
import { Logo } from '@/components/Brand';
import { HeartBurst } from '@/components/HeartBurst';
import { InstallHint } from '@/components/InstallHint';
import { Icon } from '@/components/Icon';
import { PostRail, RAIL_GUTTER } from '@/components/PostRail';
import { SwipeDeck, type DeckHandle, type RenderRail, type SwipeDir } from '@/components/SwipeDeck';
import { toast } from '@/components/Toast';
import { Button, Txt } from '@/components/ui';
import type { PostJson } from '@/lib/chain/types';
import { errCode } from '@/lib/errors';
import { mergeQueue } from '@/lib/feedQueue';
import { registrationGate } from '@/lib/gate';
import { fmtCountdown } from '@/lib/format';
import { errorText } from '@/lib/i18n';
import { useEpochClock } from '@/hooks/useEpochClock';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, MAX_WIDTH, radius, space } from '@/theme';

/** height of the floating header row (below the safe-area top inset) */
const HEADER_H = 54;

function Burst({ id, dir, onDone }: { id: number; dir: 'like' | 'dislike'; onDone: (id: number) => void }) {
  const { t } = useSettings();
  const y = useSharedValue(0);
  const o = useSharedValue(0);
  const s = useSharedValue(0.6);
  useEffect(() => {
    o.value = withSequence(withTiming(1, { duration: 140 }), withTiming(1, { duration: 520 }), withTiming(0, { duration: 340 }));
    s.value = withTiming(1, { duration: 260, easing: Easing.out(Easing.back(2)) });
    y.value = withTiming(-110, { duration: 1000, easing: Easing.out(Easing.cubic) }, () => scheduleOnRN(onDone, id));
  }, [id, o, s, y, onDone]);
  const st = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateY: y.value }, { scale: s.value }] }));
  const c = dir === 'like' ? colors.like : colors.dislike;
  return (
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, right: RAIL_GUTTER, bottom: 190, alignItems: 'center' }, st]}>
      <Txt v="numXl" color={colors.gold} style={{ textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 14 }}>
        +1
      </Txt>
      <Txt v="label" color={c} style={{ marginTop: -2 }}>
        {t('pointOne')}
      </Txt>
    </Animated.View>
  );
}

export default function Feed() {
  const { t, lang } = useSettings();
  const { backend, height, ready } = useChain();
  const wallet = useWallet();
  const insets = useSafeAreaInsets();
  const clock = useEpochClock();
  const [queue, setQueue] = useState<PostJson[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [bursts, setBursts] = useState<{ id: number; dir: 'like' | 'dislike' }[]>([]);
  const [hearts, setHearts] = useState<{ id: number; x: number; y: number }[]>([]);
  const seen = useRef(new Set<string>());
  const deck = useRef<DeckHandle>(null);
  const burstSeq = useRef(0);
  const { voted, hidden, address, account } = wallet;

  // refresh the queue on every block
  useEffect(() => {
    if (!ready) return;
    let alive = true;
    backend.chain
      .call('ste_getFeed', { sort: 'new', limit: 50 })
      .then((page) => {
        if (!alive) return;
        const exclude = new Set([...seen.current, ...voted, ...hidden]);
        setQueue((q) => mergeQueue(q, page.posts, address, exclude));
        setLoaded(true);
      })
      .catch(() => alive && setLoaded(true));
    return () => {
      alive = false;
    };
  }, [backend, height, ready, address, voted, hidden]);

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

  // double-tap = like: a big heart where the finger was, then the card leaves to the right like a swipe
  const onDoubleTap = useCallback(
    (_post: PostJson, x: number, y: number) => {
      if (!canVote()) return;
      const id = ++burstSeq.current;
      setHearts((h) => [...h.slice(-2), { id, x, y }]);
      if (Platform.OS !== 'web') void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
      setTimeout(() => deck.current?.fly('like'), 380);
    },
    [canVote],
  );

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
      />
    ),
    [],
  );

  const onSwiped = useCallback(
    (dir: SwipeDir, post: PostJson) => {
      seen.current.add(post.id);
      setQueue((q) => q.filter((p) => p.id !== post.id));
      if (dir === 'skip') return;
      wallet.markVoted(post.id);
      if (Platform.OS !== 'web') void Haptics.impactAsync(dir === 'like' ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
      wallet
        .send({ type: 'vote', postId: post.id, dir: dir === 'like' ? 1 : -1 })
        .then((r) => {
          if (!r.accepted) {
            toast(t('feed.voteFailed', { code: errorText(lang, r.code) }), 'error');
            return;
          }
          // +1 (and "liked" in the profile) only once the vote was actually accepted
          wallet.markVoted(post.id, dir === 'like' ? 1 : -1);
          const id = ++burstSeq.current;
          setBursts((b) => [...b.slice(-3), { id, dir }]);
        })
        .catch((e) => toast(t('feed.voteFailed', { code: errorText(lang, errCode(e)) }), 'error'));
    },
    [wallet, t, lang],
  );

  const headerH = insets.top + HEADER_H;
  const empty = (
    <Animated.View entering={FadeIn} style={{ flex: 1, marginTop: headerH + 4, marginHorizontal: 10, marginBottom: 10, borderRadius: radius.xl, backgroundColor: colors.bgElevated, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.md, borderWidth: 1, borderColor: colors.lineSoft }}>
      <View style={{ width: 76, height: 76, borderRadius: 38, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Icon name="check" size={36} color={colors.gold} stroke={2.4} />
      </View>
      <Txt v="h2" center>
        {loaded ? t('feed.empty') : t('loading')}
      </Txt>
      {loaded ? (
        <>
          <Txt v="body" center color={colors.textDim}>
            {t('feed.emptySub')}
          </Txt>
          <Button title={t('tab.create')} icon="plus" onPress={() => router.push('/create')} style={{ marginTop: space.sm, alignSelf: 'stretch' }} />
        </>
      ) : null}
    </Animated.View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', flex: 1, overflow: 'hidden' }}>
        {/* the post fills the whole screen; the header floats over it */}
        <SwipeDeck ref={deck} posts={queue} onSwiped={onSwiped} canVote={canVote} empty={empty} onDoubleTap={onDoubleTap} insetTop={headerH} renderRail={renderRail} />
        {hearts.map((h) => (
          <HeartBurst key={h.id} id={h.id} x={h.x} y={h.y} onDone={removeHeart} />
        ))}
        {bursts.map((b) => (
          <Burst key={b.id} id={b.id} dir={b.dir} onDone={removeBurst} />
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
          <InstallHint />
        </View>
      </View>
    </View>
  );
}
