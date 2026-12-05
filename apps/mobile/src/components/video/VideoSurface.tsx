// NATIVE video surface (expo-video). Mounted only for the card that may play (see lib/video/autoplay.ts): the player
// is created with the surface and released by useVideoPlayer when the surface unmounts, so at most one native
// player exists in the deck. The web build uses VideoSurface.web.tsx (one shared <video> element).
import { useEventListener } from 'expo';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { VideoSurfaceProps } from './types';

/** progress events per second (the bar animates linearly between them) */
export const TIME_UPDATE_S = 0.25;

export function VideoSurface({ source, playing, muted, retryKey, onState, onTime }: VideoSurfaceProps) {
  // bundled assets are asset ids natively (a URL string on web), URIs come as { uri }
  const src = typeof source === 'number' || typeof source === 'string' ? source : { uri: source.uri };
  const player = useVideoPlayer(src, (p) => {
    p.loop = true;
    p.muted = muted;
    p.timeUpdateEventInterval = TIME_UPDATE_S;
    p.audioMixingMode = 'mixWithOthers';
    if (playing) p.play();
  });
  const [shown, setShown] = useState(false);

  useEffect(() => {
    player.muted = muted;
    // with sound on, do not duck other apps' audio; muted clips never take the audio session
    player.audioMixingMode = muted ? 'mixWithOthers' : 'auto';
  }, [player, muted]);
  useEffect(() => {
    if (playing) player.play();
    else player.pause();
  }, [player, playing]);
  useEffect(() => {
    if (retryKey === 0) return;
    setShown(false);
    player.replace(src);
    if (playing) player.play();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [player, retryKey]);

  useEventListener(player, 'statusChange', ({ status }) => {
    if (status === 'error') onState?.('error');
    else if (status === 'loading') onState?.('loading');
    else if (status === 'readyToPlay') onState?.(player.playing ? 'playing' : 'ready');
  });
  useEventListener(player, 'playingChange', ({ isPlaying }) => onState?.(isPlaying ? 'playing' : 'paused'));
  useEventListener(player, 'timeUpdate', ({ currentTime }) => onTime?.(currentTime, player.duration));

  return (
    // pointerEvents none: the card's gestures handle taps and swipes; opacity 0 until the first frame (the poster
    // underneath stays visible, no black flash)
    <View style={[StyleSheet.absoluteFill, { opacity: shown ? 1 : 0 }]} pointerEvents="none">
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        contentFit="cover"
        nativeControls={false}
        allowsPictureInPicture={false}
        onFirstFrameRender={() => setShown(true)}
      />
    </View>
  );
}
