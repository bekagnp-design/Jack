// Full-screen swipe deck: right = like, left = dislike, up = next. LIKE / NOPE stamps follow the finger.
// Double-tap = like (the screen shows a big heart). The action rail is drawn on each card by `renderRail`.
import { forwardRef, useImperativeHandle, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, usePanGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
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
import { RAIL_GUTTER } from './PostRail';
import { Txt } from './ui';

export type SwipeDir = 'like' | 'dislike' | 'skip';

export interface DeckHandle {
  fly(dir: SwipeDir): void;
}

const SWIPE_X = 110;
const SWIPE_Y = 130;

export type RenderRail = (post: PostJson, interactive: boolean) => ReactNode;

interface DeckLayout {
  /** space covered by the floating header */
  insetTop: number;
  renderRail?: RenderRail;
}

function Stamp({ kind, x, top }: { kind: 'like' | 'nope'; x: SharedValue<number>; top: number }) {
  const t = useT();
  const like = kind === 'like';
  const st = useAnimatedStyle(() => ({
    opacity: interpolate(like ? x.value : -x.value, [20, 100], [0, 1], Extrapolation.CLAMP),
    transform: [{ rotate: like ? '-14deg' : '14deg' }, { scale: interpolate(like ? x.value : -x.value, [20, 110], [1.25, 1], Extrapolation.CLAMP) }],
  }));
  const c = like ? colors.like : colors.dislike;
  return (
    <Animated.View pointerEvents="none" style={[styles.stamp, { top }, like ? { left: 22 } : { right: 22 + RAIL_GUTTER - 30 }, { borderColor: c }, st]}>
      <Txt style={{ fontFamily: fonts.displayBold, fontSize: 38, lineHeight: 44, color: c, letterSpacing: 2 }}>{like ? t('feed.like') : t('feed.nope')}</Txt>
    </Animated.View>
  );
}

type TopCardProps = DeckLayout & {
  post: PostJson;
  progress: SharedValue<number>;
  onSwiped: (dir: SwipeDir, post: PostJson) => void;
  canVote: () => boolean;
  onDoubleTap?: (post: PostJson, x: number, y: number) => void;
};

const TopCard = forwardRef<DeckHandle, TopCardProps>(
  function TopCard({ post, progress, onSwiped, canVote, onDoubleTap, insetTop, renderRail }, ref) {
    const { width, height } = useWindowDimensions();
    const x = useSharedValue(0);
    const y = useSharedValue(0);
    const allowed = useSharedValue(1);
    /** set once the card is leaving: a second like (button + double-tap) must not vote twice */
    const gone = useSharedValue(0);
    const cardW = useSharedValue(width);

    const done = (dir: SwipeDir) => onSwiped(dir, post);
    const doubleTap = (tx: number, ty: number) => onDoubleTap?.(post, tx, ty);

    const flyOut = (dir: SwipeDir) => {
      'worklet';
      if (gone.value === 1) return;
      gone.value = 1;
      const w = Math.max(width, 420);
      if (dir === 'like') x.value = withTiming(w * 1.3, { duration: 260 }, () => scheduleOnRN(done, dir));
      else if (dir === 'dislike') x.value = withTiming(-w * 1.3, { duration: 260 }, () => scheduleOnRN(done, dir));
      else y.value = withTiming(-height * 1.1, { duration: 280 }, () => scheduleOnRN(done, dir));
      progress.value = withTiming(1, { duration: 260 });
    };

    useImperativeHandle(ref, () => ({
      fly(dir) {
        if (gone.value === 1) return;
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

    // double-tap anywhere except on the rail (double-tapping the bookmark button must not like the post)
    const tap = useTapGesture({
      numberOfTaps: 2,
      maxDistance: 24,
      onActivate: (e) => {
        'worklet';
        if (gone.value === 1 || e.x > cardW.value - RAIL_GUTTER) return;
        scheduleOnRN(doubleTap, e.x, e.y);
      },
    });
    const gesture = useSimultaneousGestures(pan, tap);

    const st = useAnimatedStyle(() => ({
      transform: [
        { translateX: x.value },
        { translateY: y.value },
        { rotate: `${interpolate(x.value, [-300, 0, 300], [-9, 0, 9], Extrapolation.CLAMP)}deg` },
      ],
    }));
    const likeGlow = useAnimatedStyle(() => ({ opacity: interpolate(x.value, [0, 140], [0, 0.35], Extrapolation.CLAMP) }));
    const nopeGlow = useAnimatedStyle(() => ({ opacity: interpolate(-x.value, [0, 140], [0, 0.35], Extrapolation.CLAMP) }));

    return (
      <GestureDetector gesture={gesture}>
        <Animated.View
          style={[StyleSheet.absoluteFill, st]}
          testID="top-card"
          onLayout={(e) => {
            cardW.value = e.nativeEvent.layout.width;
          }}
        >
          <PostCard post={post} active insetTop={insetTop} rail={renderRail?.(post, true)} />
          <Animated.View pointerEvents="none" style={[styles.glow, { borderColor: colors.like }, likeGlow]} />
          <Animated.View pointerEvents="none" style={[styles.glow, { borderColor: colors.dislike }, nopeGlow]} />
          <Stamp kind="like" x={x} top={insetTop + 36} />
          <Stamp kind="nope" x={x} top={insetTop + 36} />
        </Animated.View>
      </GestureDetector>
    );
  },
);

function BehindCard({ post, progress, insetTop, renderRail }: DeckLayout & { post: PostJson; progress: SharedValue<number> }) {
  const st = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(progress.value, [0, 1], [0.94, 1]) }],
    opacity: interpolate(progress.value, [0, 1], [0.5, 1]),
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
      <PostCard post={post} active={false} insetTop={insetTop} rail={renderRail?.(post, false)} />
    </Animated.View>
  );
}

type DeckProps = Partial<DeckLayout> & {
  posts: PostJson[];
  onSwiped: (dir: SwipeDir, post: PostJson) => void;
  canVote: () => boolean;
  empty: ReactNode;
  onDoubleTap?: (post: PostJson, x: number, y: number) => void;
};

export const SwipeDeck = forwardRef<DeckHandle, DeckProps>(
  function SwipeDeck({ posts, onSwiped, canVote, empty, onDoubleTap, insetTop = 0, renderRail }, ref) {
    const progress = useSharedValue(0);
    const top = posts[0];
    const next = posts[1];
    const handle = (dir: SwipeDir, p: PostJson) => {
      progress.value = 0;
      onSwiped(dir, p);
    };
    return (
      <View style={{ flex: 1 }}>
        {next ? <BehindCard key={'b' + next.id} post={next} progress={progress} insetTop={insetTop} renderRail={renderRail} /> : null}
        {top ? (
          <TopCard
            key={'t' + top.id}
            ref={ref}
            post={top}
            progress={progress}
            onSwiped={handle}
            canVote={canVote}
            onDoubleTap={onDoubleTap}
            insetTop={insetTop}
            renderRail={renderRail}
          />
        ) : (
          empty
        )}
      </View>
    );
  },
);

const styles = StyleSheet.create({
  stamp: { position: 'absolute', borderWidth: 4, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 2, backgroundColor: 'rgba(14,15,19,0.35)' },
  glow: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, borderWidth: 4 },
});
