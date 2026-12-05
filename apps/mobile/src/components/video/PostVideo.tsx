// A post's video, full bleed: the poster shows at once (and stays underneath, so loading never flashes black), the
// video surface is mounted only when this card may play (lib/video/autoplay.ts), a play icon shows while the user
// paused, a thin progress bar runs at the bottom, and a failed video falls back to the poster with a retry button.
import { Image } from 'expo-image';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, FadeIn, FadeOut, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import type { ImageSource } from '@/lib/content/media';
import { jumpedBack, progressFraction, type CardPlayback } from '@/lib/video/autoplay';
import { resumedBlockedRecently } from '@/lib/video/gesture';
import { useMuted } from '@/hooks/usePlayback';
import { useT } from '@/state/settings';
import { colors, radius } from '@/theme';
import { Icon } from '../Icon';
import { Txt } from '../ui';
import { preloadVideo } from './preload';
import type { VideoSource, VideoState } from './types';
import { TIME_UPDATE_S, VideoSurface } from './VideoSurface';

export const PROGRESS_H = 3;

let controlPressAt = 0;
/**
 * the card's tap-to-pause gesture ignores the tap that pressed a control on the video (retry), and the tap that
 * started a clip the browser had refused to autoplay (it must not pause it again right away)
 */
export function pressedVideoControlRecently(): boolean {
  return Date.now() - controlPressAt < 700 || resumedBlockedRecently();
}

export interface PostVideoProps {
  /** null while the (verified) video is still loading: the poster shows meanwhile */
  source: VideoSource | null;
  poster: ImageSource | null;
  playback: CardPlayback;
  /** the user paused this card (shows the play icon) */
  userPaused: boolean;
  /** warm the cache for this clip (the card behind the top one) */
  preload?: boolean;
  /** distance of the progress bar from the bottom edge */
  progressBottom?: number;
}

function PostVideoImpl({ source, poster, playback, userPaused, preload, progressBottom = 0 }: PostVideoProps) {
  const t = useT();
  const { muted } = useMuted();
  const [state, setState] = useState<VideoState | 'idle'>('idle');
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [slow, setSlow] = useState(false);
  const progress = useSharedValue(0);
  const last = useRef(0);

  const mount = playback !== 'poster' && !failed && source !== null;
  const playing = playback === 'play';

  useEffect(() => {
    if (preload && source !== null) preloadVideo(source);
  }, [preload, source]);

  // a spinner only when loading takes a while (most clips start within a frame or two)
  useEffect(() => {
    if (!(mount && playing && (state === 'loading' || state === 'idle'))) {
      setSlow(false);
      return;
    }
    const id = setTimeout(() => setSlow(true), 700);
    return () => clearTimeout(id);
  }, [mount, playing, state]);

  const onState = useCallback((s: VideoState | 'idle') => {
    setState(s);
    if (s === 'error') setFailed(true);
  }, []);
  const onTime = useCallback(
    (cur: number, dur: number) => {
      const f = progressFraction(cur, dur);
      if (jumpedBack(last.current, f)) progress.value = f;
      else progress.value = withTiming(f, { duration: TIME_UPDATE_S * 1000 + 40, easing: Easing.linear });
      last.current = f;
    },
    [progress],
  );
  const bar = useAnimatedStyle(() => ({ width: `${progress.value * 100}%` }));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <View style={[StyleSheet.absoluteFill, styles.bg]} pointerEvents="none">
        {poster !== null ? <Image source={poster} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} cachePolicy="memory-disk" draggable={false} /> : null}
      </View>
      {mount ? <VideoSurface key={retry} source={source} playing={playing} muted={muted} retryKey={0} onState={onState} onTime={onTime} /> : null}
      {/* paused by the user, or refused by the browser (Low Power Mode): a tap plays */}
      {mount && (userPaused || (playing && state === 'blocked')) ? (
        <Animated.View entering={FadeIn.duration(120)} exiting={FadeOut.duration(120)} style={styles.center} pointerEvents="none" testID="video-paused">
          <View style={styles.playDisc}>
            <Icon name="play" size={34} color="rgba(255,255,255,0.92)" filled />
          </View>
        </Animated.View>
      ) : null}
      {slow && !failed ? (
        <View style={styles.center} pointerEvents="none">
          <ActivityIndicator color={colors.text} />
        </View>
      ) : null}
      {failed && playback !== 'poster' ? (
        <View style={styles.center} pointerEvents="box-none">
          <Pressable
            testID="video-retry"
            accessibilityRole="button"
            accessibilityLabel={t('video.retry')}
            onPressIn={() => {
              controlPressAt = Date.now();
            }}
            onPress={() => {
              controlPressAt = Date.now();
              setFailed(false);
              setState('idle');
              setRetry((r) => r + 1);
            }}
            style={({ pressed }) => [styles.retry, { opacity: pressed ? 0.8 : 1 }]}
          >
            <Icon name="refresh" size={16} color={colors.text} />
            <Txt v="small" color={colors.text}>
              {t('video.failed')}
            </Txt>
          </Pressable>
        </View>
      ) : null}
      {mount ? (
        <View style={[styles.track, { bottom: progressBottom }]} pointerEvents="none">
          <Animated.View style={[styles.fill, bar]} testID="video-progress" />
        </View>
      ) : null}
    </View>
  );
}

/** memoized: a new block (fresh vote counts) re-renders the card but never re-mounts or reloads its video */
export const PostVideo = memo(PostVideoImpl);

const styles = StyleSheet.create({
  bg: { backgroundColor: '#0A0B0E' },
  center: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  playDisc: { width: 76, height: 76, borderRadius: 38, backgroundColor: 'rgba(8,9,12,0.38)', alignItems: 'center', justifyContent: 'center', paddingLeft: 5 },
  retry: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(8,9,12,0.7)', borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 9, minHeight: 44, borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  track: { position: 'absolute', left: 0, right: 0, height: PROGRESS_H, backgroundColor: 'rgba(255,255,255,0.18)' },
  fill: { height: '100%', backgroundColor: 'rgba(255,255,255,0.92)' },
});
