// Full-screen swipe deck: right = like, left = dislike, up = next. LIKE / NOPE stamps follow the finger.
import { forwardRef, useImperativeHandle } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture } from 'react-native-gesture-handler';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import type { PostJson } from '@/lib/chain/types';
import { useT } from '@/state/settings';
import { colors, fonts } from '@/theme';
import { PostCard } from './PostCard';
import { Txt } from './ui';

export type SwipeDir = 'like' | 'dislike' | 'skip';

export interface DeckHandle {
  fly(dir: SwipeDir): void;
}

const SWIPE_X = 110;
const SWIPE_Y = 130;

function Stamp({ kind, x }: { kind: 'like' | 'nope'; x: SharedValue<number> }) {
  const t = useT();
  const like = kind === 'like';
  const st = useAnimatedStyle(() => ({
    opacity: interpolate(like ? x.value : -x.value, [20, 100], [0, 1], Extrapolation.CLAMP),
    transform: [{ rotate: like ? '-14deg' : '14deg' }, { scale: interpolate(like ? x.value : -x.value, [20, 110], [1.25, 1], Extrapolation.CLAMP) }],
  }));
  const c = like ? colors.like : colors.dislike;
  return (
    <Animated.View pointerEvents="none" style={[styles.stamp, like ? { left: 22 } : { right: 22 }, { borderColor: c }, st]}>
      <Txt style={{ fontFamily: fonts.displayBold, fontSize: 38, lineHeight: 44, color: c, letterSpacing: 2 }}>{like ? t('feed.like') : t('feed.nope')}</Txt>
    </Animated.View>
  );
}

const TopCard = forwardRef<DeckHandle, { post: PostJson; progress: SharedValue<number>; onSwiped: (dir: SwipeDir, post: PostJson) => void; canVote: () => boolean }>(
  function TopCard({ post, progress, onSwiped, canVote }, ref) {
    const { width, height } = useWindowDimensions();
    const x = useSharedValue(0);
    const y = useSharedValue(0);
    const allowed = useSharedValue(1);

    const done = (dir: SwipeDir) => onSwiped(dir, post);

    const flyOut = (dir: SwipeDir) => {
      'worklet';
      const w = Math.max(width, 420);
      if (dir === 'like') x.value = withTiming(w * 1.3, { duration: 260 }, () => scheduleOnRN(done, dir));
      else if (dir === 'dislike') x.value = withTiming(-w * 1.3, { duration: 260 }, () => scheduleOnRN(done, dir));
      else y.value = withTiming(-height * 1.1, { duration: 280 }, () => scheduleOnRN(done, dir));
      progress.value = withTiming(1, { duration: 260 });
    };

    useImperativeHandle(ref, () => ({
      fly(dir) {
        if (dir !== 'skip' && !canVote()) return;
        flyOut(dir);
      },
    }));

    const refreshAllowed = () => {
      allowed.value = canVote() ? 1 : 0;
    };

    const pan = usePanGesture({
      minDistance: 6,
      onBegin: () => {
        'worklet';
        scheduleOnRN(refreshAllowed);
      },
      onUpdate: (e) => {
        'worklet';
        x.value = e.translationX;
        y.value = Math.min(e.translationY, 40);
        progress.value = Math.min(1, Math.max(Math.abs(e.translationX), -Math.min(0, e.translationY)) / 220);
      },
      onDeactivate: (e) => {
        'worklet';
        const vx = e.velocityX;
        const vy = e.velocityY;
        if ((x.value > SWIPE_X || vx > 900) && allowed.value === 1) flyOut('like');
        else if ((x.value < -SWIPE_X || vx < -900) && allowed.value === 1) flyOut('dislike');
        else if (y.value < -SWIPE_Y || vy < -1100) flyOut('skip');
        else {
          x.value = withSpring(0, { damping: 16, stiffness: 180 });
          y.value = withSpring(0, { damping: 16, stiffness: 180 });
          progress.value = withSpring(0);
        }
      },
    });

    const st = useAnimatedStyle(() => ({
      transform: [
        { translateX: x.value },
        { translateY: y.value },
        { rotate: `${interpolate(x.value, [-300, 0, 300], [-12, 0, 12], Extrapolation.CLAMP)}deg` },
      ],
    }));
    const likeGlow = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [0, 140], [0, 0.35], Extrapolation.CLAMP) }));
    const nopeGlow = useAnimatedStyle(() => ({ opacity: interpolate(-x.value, [0, 140], [0, 0.35], Extrapolation.CLAMP) }));

    return (
      <GestureDetector gesture={pan}>
        <Animated.View style={[StyleSheet.absoluteFill, st]} testID="top-card">
          <PostCard post={post} active />
          <Animated.View pointerEvents="none" style={[styles.glow, { borderColor: colors.like }, likeGlow]} />
          <Animated.View pointerEvents="none" style={[styles.glow, { borderColor: colors.dislike }, nopeGlow]} />
          <Stamp kind="like" x={x} />
          <Stamp kind="nope" x={x} />
        </Animated.View>
      </GestureDetector>
    );
  },
);

function BehindCard({ post, progress }: { post: PostJson; progress: SharedValue<number> }) {
  const st = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(progress.value, [0, 1], [0.93, 1]) }, { translateY: interpolate(progress.value, [0, 1], [18, 0]) }],
    opacity: interpolate(progress.value, [0, 1], [0.6, 1]),
  }));
  return (
    // decorative preview of the next card: hidden from screen readers (only the top card is actionable)
    <Animated.View
      style={[StyleSheet.absoluteFill, st]}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      aria-hidden
    >
      <PostCard post={post} active={false} />
    </Animated.View>
  );
}

export const SwipeDeck = forwardRef<DeckHandle, { posts: PostJson[]; onSwiped: (dir: SwipeDir, post: PostJson) => void; canVote: () => boolean; empty: React.ReactNode }>(
  function SwipeDeck({ posts, onSwiped, canVote, empty }, ref) {
    const progress = useSharedValue(0);
    const top = posts[0];
    const next = posts[1];
    const handle = (dir: SwipeDir, p: PostJson) => {
      progress.value = 0;
      onSwiped(dir, p);
    };
    return (
      <View style={{ flex: 1 }}>
        {next ? <BehindCard key={'b' + next.id} post={next} progress={progress} /> : null}
        {top ? <TopCard key={'t' + top.id} ref={ref} post={top} progress={progress} onSwiped={handle} canVote={canVote} /> : empty}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  stamp: { position: 'absolute', top: 70, borderWidth: 4, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 2, backgroundColor: 'rgba(14,15,19,0.35)' },
  glow: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderRadius: 28, borderWidth: 3 },
});
