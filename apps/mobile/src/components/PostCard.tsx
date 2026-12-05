// A post, full screen and edge to edge (short-video style): media fills the screen, the author block sits
// bottom-left over a gradient scrim, the action rail (if given) sits on the right edge.
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { PostJson } from '@/lib/chain/types';
import { captionText } from '@/lib/content/media';
import { coarseDuration } from '@/lib/format';
import type { CardPlayback } from '@/lib/video/autoplay';
import { useMedia, useMediaInfo } from '@/hooks/useMedia';
import { usePeople } from '@/hooks/usePeople';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { colors, radius, space } from '@/theme';
import { Icon } from './Icon';
import { PostMedia } from './PostMedia';
import { RAIL_GUTTER, RAIL_RIGHT } from './PostRail';
import { Avatar, Txt } from './ui';

export function useAgo(): (timeMs: number) => string {
  const { t } = useSettings();
  const { chainNow } = useChain();
  return (timeMs: number) => {
    const d = coarseDuration(chainNow() - timeMs);
    return `${d.value} ${t(('unit.' + d.unit) as 'unit.min')}`;
  };
}

/** height kept free at the bottom of full-screen text for the author block */
const INFO_SPACE = 150;
/** the first voters of a post are "early spotters" */
const EARLY_WINDOW = 100;

export function PostCard({
  post,
  playback = 'poster',
  userPaused = false,
  preload = false,
  rail,
  insetTop = 0,
  insetBottom = 0,
  extra,
}: {
  post: PostJson;
  /** video posts: play / paused / poster only (lib/video/autoplay.ts) */
  playback?: CardPlayback;
  userPaused?: boolean;
  /** video posts: warm the cache for this clip (the card behind the top one) */
  preload?: boolean;
  /** action rail (PostRail) shown on the right edge */
  rail?: ReactNode;
  /** space covered by a floating header on top (safe area + header row) */
  insetTop?: number;
  /** space covered at the bottom (safe area when nothing else is below) */
  insetBottom?: number;
  /** an extra pill in the chips row (e.g. the post's moderation status in the viewer) */
  extra?: ReactNode;
}) {
  const { t, lang } = useSettings();
  const person = usePeople()(post.author);
  const info = useMediaInfo(post.contentHash, post.mediaType, post.author);
  const caption = captionText(info?.caption, lang);
  const ago = useAgo();
  const votes = post.likes + post.dislikes;
  const media = useMedia(post.contentHash, post.mediaType);
  const verified = !!media && 'verified' in media && media.verified;
  // the scrim behind the author block; a text post draws it beneath its own text (on top it would grey the text out)
  const textual = media?.kind === 'card' || media?.kind === 'text';
  const bottomShade = (
    <LinearGradient
      colors={['rgba(6,7,10,0)', 'rgba(6,7,10,0.5)', 'rgba(6,7,10,0.9)']}
      locations={[0, 0.45, 1]}
      style={[styles.bottomShade, { height: insetBottom + 280 }]}
      pointerEvents="none"
    />
  );
  return (
    <View style={styles.card}>
      <PostMedia
        contentHash={post.contentHash}
        mediaType={post.mediaType}
        author={post.author}
        playback={playback}
        userPaused={userPaused}
        preload={preload}
        progressBottom={insetBottom}
        inset={{ top: insetTop + space.md, right: RAIL_GUTTER, bottom: insetBottom + INFO_SPACE }}
        underlay={textual ? bottomShade : undefined}
      />
      <LinearGradient colors={['rgba(0,0,0,0.45)', 'rgba(0,0,0,0)']} style={[styles.topShade, { height: insetTop + 70 }]} pointerEvents="none" />
      {textual ? null : bottomShade}
      <View style={[styles.info, { bottom: insetBottom + space.lg + (post.mediaType === 'video' ? 2 : 0) }]} pointerEvents="box-none">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Avatar hue={person.hue} label={person.name} size={40} />
          <View style={{ flex: 1 }}>
            <Txt v="bodyStrong" numberOfLines={1} style={styles.shadow}>
              {person.name}
            </Txt>
            <Txt v="small" color="rgba(244,242,236,0.82)" numberOfLines={1} style={styles.shadow}>
              {person.handle} · {ago(post.timeMs)}
            </Txt>
          </View>
        </View>
        {caption ? (
          <Txt v="body" numberOfLines={3} style={[styles.shadow, styles.caption]} testID="post-caption">
            {caption}
          </Txt>
        ) : null}
        <View style={styles.chips}>
          <View style={styles.chip}>
            <Txt v="label" color={colors.text} style={{ fontSize: 11 }}>
              {t(('cat.' + post.category) as 'cat.general')}
            </Txt>
          </View>
          {verified ? (
            <View style={styles.verified} accessibilityLabel={t('feed.verified')}>
              <Icon name="check" size={12} color={colors.ok} stroke={3} />
              <Txt v="small" color={colors.ok} style={{ fontSize: 10.5, lineHeight: 14 }}>
                SHA-256
              </Txt>
            </View>
          ) : null}
          {votes < EARLY_WINDOW && post.status === 'visible' ? (
            <View style={styles.early}>
              <Icon name="zap" size={12} color="#16130A" stroke={2.4} />
              <Txt v="label" color="#16130A" style={{ fontSize: 10.5, lineHeight: 14, letterSpacing: 0.3, textTransform: 'none' }}>
                {t('feed.early')} #{votes + 1}
              </Txt>
            </View>
          ) : null}
          {extra}
        </View>
      </View>
      {rail ? (
        // soft dark edge behind the rail: icons and counts stay legible on white / light posts
        <LinearGradient
          colors={['rgba(6,7,10,0)', 'rgba(6,7,10,0.22)', 'rgba(6,7,10,0.42)']}
          locations={[0, 0.55, 1]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 0 }}
          style={styles.railShade}
          pointerEvents="none"
        />
      ) : null}
      {rail ? (
        <View style={[styles.railWrap, { bottom: insetBottom + space.lg }]} pointerEvents="box-none">
          {rail}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, overflow: 'hidden', backgroundColor: colors.bgElevated },
  topShade: { position: 'absolute', top: 0, left: 0, right: 0 },
  bottomShade: { position: 'absolute', bottom: 0, left: 0, right: 0 },
  info: { position: 'absolute', left: space.lg, right: RAIL_GUTTER, gap: 10 },
  railWrap: { position: 'absolute', right: RAIL_RIGHT },
  railShade: { position: 'absolute', right: 0, top: 0, bottom: 0, width: RAIL_GUTTER + 40 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  chip: { backgroundColor: 'rgba(14,15,19,0.55)', paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(255,255,255,0.16)' },
  early: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.gold, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(14,15,19,0.55)', paddingHorizontal: 8, paddingVertical: 4, borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(61,220,151,0.4)' },
  caption: { fontSize: 15, lineHeight: 21, color: colors.text, paddingTop: 4, marginTop: -4, paddingBottom: 4, marginBottom: -4 },
  shadow: { textShadowColor: 'rgba(0,0,0,0.7)', textShadowRadius: 8, textShadowOffset: { width: 0, height: 1 } },
});
