import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import Animated, { FadeIn, useAnimatedStyle, useSharedValue, withSequence, withTiming, Easing } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { BalancePill } from '@/components/BalancePill';
import { Logo } from '@/components/Brand';
import { Icon } from '@/components/Icon';
import { SwipeDeck, type DeckHandle, type SwipeDir } from '@/components/SwipeDeck';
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
    <Animated.View pointerEvents="none" style={[{ position: 'absolute', alignSelf: 'center', bottom: 120, alignItems: 'center' }, st]}>
      <Txt v="numXl" color={colors.gold} style={{ textShadowColor: 'rgba(0,0,0,0.6)', textShadowRadius: 14 }}>
        +1
      </Txt>
      <Txt v="label" color={c} style={{ marginTop: -2 }}>
        {t('pointOne')}
      </Txt>
    </Animated.View>
  );
}

function RoundBtn({ icon, color, size = 64, onPress, label, testID, disabled }: { icon: 'x' | 'heart' | 'up'; color: string; size?: number; onPress: () => void; label: string; testID?: string; disabled?: boolean }) {
  return (
    <Pressable
      testID={testID}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={({ pressed }) => ({
        opacity: disabled ? 0.35 : 1,
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.bgElevated,
        borderWidth: 1.5,
        borderColor: color + '66',
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ scale: pressed ? 0.92 : 1 }],
        shadowColor: color,
        shadowOpacity: 0.25,
        shadowRadius: 14,
        shadowOffset: { width: 0, height: 4 },
      })}
    >
      <Icon name={icon} size={size * 0.42} color={color} stroke={2.6} />
    </Pressable>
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
          // +1 only once the vote was actually accepted
          const id = ++burstSeq.current;
          setBursts((b) => [...b.slice(-3), { id, dir }]);
        })
        .catch((e) => toast(t('feed.voteFailed', { code: errorText(lang, errCode(e)) }), 'error'));
    },
    [wallet, t, lang],
  );

  const empty = (
    <Animated.View entering={FadeIn} style={{ flex: 1, borderRadius: radius.xl, backgroundColor: colors.bgElevated, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.md, borderWidth: 1, borderColor: colors.lineSoft }}>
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
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      <View style={{ width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', flex: 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space.lg, height: 54 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Logo size={30} />
            {clock ? (
              <Pressable onPress={() => router.push('/rewards')} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.bgElevated, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5, borderWidth: 1, borderColor: colors.lineSoft }}>
                <Icon name="clock" size={14} color={colors.textDim} />
                <Txt v="num" style={{ fontSize: 13 }} color={colors.textDim}>
                  {t('rewards.epoch', { n: clock.epoch + 1 })} · {fmtCountdown(clock.msLeft)}
                </Txt>
              </Pressable>
            ) : null}
          </View>
          <BalancePill />
        </View>
        <View style={{ flex: 1, paddingHorizontal: 10, paddingTop: 4 }}>
          <SwipeDeck ref={deck} posts={queue} onSwiped={onSwiped} canVote={canVote} empty={empty} />
          {bursts.map((b) => (
            <Burst key={b.id} id={b.id} dir={b.dir} onDone={removeBurst} />
          ))}
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 26, paddingVertical: 12 }}>
          <RoundBtn icon="x" color={colors.dislike} onPress={() => deck.current?.fly('dislike')} label={t('feed.nope')} testID="btn-nope" disabled={queue.length === 0} />
          <RoundBtn icon="up" color={colors.textDim} size={48} onPress={() => deck.current?.fly('skip')} label={t('a11y.skip')} testID="btn-skip" disabled={queue.length === 0} />
          <RoundBtn icon="heart" color={colors.like} onPress={() => deck.current?.fly('like')} label={t('feed.like')} testID="btn-like" disabled={queue.length === 0} />
        </View>
      </View>
    </View>
  );
}
