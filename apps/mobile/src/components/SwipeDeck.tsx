// Full-screen swipe deck: right = like, left = dislike, up = next. LIKE / NOPE stamps follow the finger.
// Double-tap = like (the screen shows a big heart), single tap = pause / play the video. The action rail is drawn on
// each card by `renderRail`. Only the top card may play its video; the card behind shows its poster and preloads.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, useSimultaneousGestures, useTapGesture } from 'react-native-gesture-handler';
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
import { cardPlayback } from '@/lib/video/autoplay';
import { useT } from '@/state/settings';
import { colors, fonts } from '@/theme';
import { PostCard } from './PostCard';
import { RAIL_GUTTER } from './PostRail';
import { Txt } from './ui';
import { pressedVideoControlRecently } from './video/PostVideo';

export type SwipeDir = 'like' | 'dislike' | 'skip';

export interface DeckHandle {
  fly(dir: SwipeDir): void;
}

const SWIPE_X = 110;
const SWIPE_Y = 130;
/** a double-tap shows the heart first; the card then leaves to the right after this long */
export const DOUBLE_TAP_FLY_MS = 380;
/** a single tap (pause) waits this long for a second tap (like) */
export const DOUBLE_TAP_WINDOW_MS = 260;

export type RenderRail = (post: PostJson, interactive: boolean) => ReactNode;

interface DeckLayout {
  /** space covered by the floating header */
  insetTop: number;
  renderRail?: RenderRail;
  /** the screen is focused and the page / app visible: the top card may play */
  playbackAllowed?: boolean;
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
  function TopCard({ post, progress, onSwiped, canVote, onDoubleTap, insetTop, renderRail, playbackAllowed = true }, ref) {
    const { width, height } = useWindowDimensions();
    const [userPaused, setUserPaused] = useState(false);
    const playback = cardPlayback({ isTop: true, screenFocused: playbackAllowed, pageVisible: true, userPaused, failed: false });
    const togglePause = () => {
      // a tap on the video's own retry button is not a pause
      if (gone.value === 1 || pressedVideoControlRecently()) return;
      setUserPaused((p) => !p);
    };
    const x = useSharedValue(0);
    const y = useSharedValue(0);
    const allowed = useSharedValue(1);
    /**
     * set once the card is leaving (or a double-tap like is about to send it): a second rating of the same card
     * (heart button + double-tap, a swipe right after a double-tap) must not vote twice
     */
    const gone = useSharedValue(0);
    /** the current touch dragged the card: it is a swipe, not (part of) a double-tap */
    const dragged = useSharedValue(0);
    const cardW = useSharedValue(width);
    const likeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(
      () => () => {
        if (likeTimer.current) clearTimeout(likeTimer.current);
      },
      [],
    );

    const done = (dir: SwipeDir) => onSwiped(dir, post);

    /** sends this card away; the caller has already claimed it (gone = 1) */
    const launch = (dir: SwipeDir) => {
      'worklet';
      const w = Math.max(width, 420);
      if (dir === 'like') x.value = withTiming(w * 1.3, { duration: 260 }, () => scheduleOnRN(done, dir));
      else if (dir === 'dislike') x.value = withTiming(-w * 1.3, { duration: 260 }, () => scheduleOnRN(done, dir));
      else y.value = withTiming(-height * 1.1, { duration: 280 }, () => scheduleOnRN(done, dir));
      progress.value = withTiming(1, { duration: 260 });
    };

    const flyOut = (dir: SwipeDir) => {
      'worklet';
      if (gone.value === 1) return;
      gone.value = 1;
      launch(dir);
    };

    // double-tap = like THIS card: it is claimed at once (so nothing else can rate it or send it away meanwhile),
    // the screen shows the heart, and the card itself leaves a moment later. The like can never land on the next post.
    const doubleTap = (tx: number, ty: number) => {
      if (gone.value === 1 || !canVote()) return;
      gone.value = 1;
      onDoubleTap?.(post, tx, ty);
      likeTimer.current = setTimeout(() => {
        likeTimer.current = null;
        launch('like');
      }, DOUBLE_TAP_FLY_MS);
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
        dragged.value = 0;
        scheduleOnRN(refreshAllowed);
      },
      onActivate: () => {
        'worklet';
        dragged.value = 1;
      },
      onUpdate: (e) => {
        'worklet';
        if (gone.value === 1) return; // already leaving (e.g. a double-tap like): the finger no longer moves it
        x.value = e.translationX;
        y.value = Math.min(e.translationY, 40);
        progress.value = Math.min(1, Math.max(Math.abs(e.translationX), -Math.min(0, e.translationY)) / 220);
      },
      onDeactivate: (e) => {
        'worklet';
        if (gone.value === 1) return;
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

    // double-tap anywhere except on the rail (double-tapping the bookmark button must not like the post).
    // A touch that dragged the card is a swipe, never the second tap of a double-tap.
    const tap = useTapGesture({
      numberOfTaps: 2,
      maxDistance: 24,
      maxDelay: DOUBLE_TAP_WINDOW_MS,
      onActivate: (e) => {
        'worklet';
        if (gone.value === 1 || dragged.value === 1 || e.x > cardW.value - RAIL_GUTTER) return;
        scheduleOnRN(doubleTap, e.x, e.y);
      },
    });
    // single tap = pause / play; it only fires once the double-tap failed (no second tap in time)
    const single = useTapGesture({
      numberOfTaps: 1,
      maxDistance: 14,
      onActivate: (e) => {
        'worklet';
        if (gone.value === 1 || dragged.value === 1 || e.x > cardW.value - RAIL_GUTTER) return;
        scheduleOnRN(togglePause);
      },
    });
    const taps = useExclusiveGestures(tap, single);
    const gesture = useSimultaneousGestures(pan, taps);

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
          <PostCard post={post} playback={playback} userPaused={userPaused} insetTop={insetTop} rail={renderRail?.(post, true)} />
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
      <PostCard post={post} playback="poster" preload insetTop={insetTop} rail={renderRail?.(post, false)} />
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
  function SwipeDeck({ posts, onSwiped, canVote, empty, onDoubleTap, insetTop = 0, renderRail, playbackAllowed = true }, ref) {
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
            playbackAllowed={playbackAllowed}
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
