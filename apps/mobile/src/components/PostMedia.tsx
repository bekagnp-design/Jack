import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useState, type ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, useWindowDimensions, View } from 'react-native';
import { paletteFor, type CardDoc } from '@/lib/content/card';
import { fitWordFont } from '@/lib/format';
import type { CardPlayback } from '@/lib/video/autoplay';
import { fmtClipDuration } from '@/lib/video/policy';
import { useMedia, useMediaInfo } from '@/hooks/useMedia';
import { useSettings } from '@/state/settings';
import { colors, MAX_WIDTH, radius, space } from '@/theme';
import { Icon } from './Icon';
import { Txt } from './ui';
import { PostVideo } from './video/PostVideo';

/** grid thumbnails (compact): room kept free at the bottom for the counts bar of PostThumb */
export const THUMB_FOOTER_H = 28;

/** Room kept free around full-screen text (header on top, author block below, action rail on the right). */
export interface MediaInset {
  top: number;
  right: number;
  bottom: number;
}

/**
 * underlay: drawn over the background but beneath the post's own text (the bottom scrim of a full-screen post:
 * it darkens the background behind the author block without greying out the post text)
 */
export function CardArt({ doc, contentHash, compact, inset, underlay }: { doc: CardDoc; contentHash: string; compact?: boolean; inset?: MediaInset; underlay?: ReactNode }) {
  const { lang } = useSettings();
  const [a, b, c] = paletteFor(contentHash, doc.palette);
  const text = (lang === 'en' ? doc.en || doc.ka : doc.ka || doc.en).trim();
  const long = text.length > 90;
  // short text is big; on a 320-px phone a little smaller, so a long Georgian word still fits on one line
  const big = Math.min(31, Math.round(Math.min(useWindowDimensions().width, MAX_WIDTH) * 0.08));
  // thumbnail: as large as possible (10.5 px) while the longest word still fits the tile's width whole
  const [boxW, setBoxW] = useState(0);
  const small = fitWordFont(text, boxW - 12, 10.5, 8.5);
  return (
    <LinearGradient colors={[a, b, c]} locations={[0, 0.55, 1]} start={{ x: 0, y: 0 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill}>
      <View style={[styles.orb, { top: -60, right: -50, backgroundColor: 'rgba(255,255,255,0.10)' }]} />
      <View style={[styles.orb, { bottom: 80, left: -90, width: 220, height: 220, backgroundColor: 'rgba(0,0,0,0.18)' }]} />
      {underlay}
      <View
        style={
          compact
            ? { flex: 1, justifyContent: 'center', paddingHorizontal: 6, paddingTop: 6, paddingBottom: THUMB_FOOTER_H }
            : { flex: 1, justifyContent: 'center', paddingLeft: space.xl, paddingRight: inset?.right ?? space.xl, paddingTop: inset?.top ?? 0, paddingBottom: inset?.bottom ?? 90 }
        }
        onLayout={compact ? (e) => setBoxW(e.nativeEvent.layout.width) : undefined}
      >
        {doc.emoji ? <Txt style={{ fontSize: compact ? 24 : 64, lineHeight: compact ? 30 : 78, marginBottom: compact ? 2 : space.md }}>{doc.emoji}</Txt> : null}
        <Txt
          v={compact ? 'bodyStrong' : long ? 'h2' : 'h1'}
          // a line limit clips the element (overflow hidden on web), and with it the soft text shadow, into a visible
          // box: short full-screen text (at most ~6 lines) needs no limit, and the padding (cancelled by the negative
          // margin) gives the shadow room inside the clip
          numberOfLines={compact ? (doc.emoji ? 4 : 5) : long ? 8 : undefined}
          style={[
            { textShadowColor: 'rgba(0,0,0,0.35)', textShadowRadius: 12, textShadowOffset: { width: 0, height: 2 } },
            !compact && { paddingHorizontal: 14, marginHorizontal: -14, paddingTop: 12, marginTop: -12 },
            compact && { textShadowRadius: 3, textShadowOffset: { width: 0, height: 1 }, paddingHorizontal: 4, marginHorizontal: -4, paddingTop: 3, marginTop: -3 },
            !compact && !long && { paddingBottom: 16, marginBottom: -16 },
            !compact && !long && { fontSize: big, lineHeight: Math.round(big * 1.3) },
            // small enough that a long Georgian word still fits a third of a 320-px screen whole
            compact && { fontSize: small, lineHeight: Math.round(small * 1.35) },
          ]}
        >
          {text}
        </Txt>
      </View>
    </LinearGradient>
  );
}

function Tampered() {
  const { t } = useSettings();
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: '#2A0E13', alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: 12 }]}>
      <Icon name="shield" size={44} color={colors.danger} />
      <Txt v="h3" center color={colors.danger}>
        {t('feed.tampered')}
      </Txt>
    </View>
  );
}

/** Grid thumbnail of a video: its poster, a play icon and the duration (no video bytes are loaded). */
function VideoThumb({ contentHash, author }: { contentHash: string; author: string }) {
  const info = useMediaInfo(contentHash, 'video', author);
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: '#101116' }]} pointerEvents="none">
      {info?.poster != null ? (
        <Image source={info.poster} style={StyleSheet.absoluteFill} contentFit="cover" transition={150} cachePolicy="memory-disk" draggable={false} />
      ) : (
        <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', paddingBottom: THUMB_FOOTER_H }]}>
          <Icon name="video" size={26} color={colors.textMute} />
        </View>
      )}
      <View style={styles.thumbBadge} testID="thumb-video">
        <Icon name="play" size={10} color={colors.text} filled />
        {info?.durationMs ? (
          <Txt v="num" style={{ fontSize: 10.5, lineHeight: 13 }} color={colors.text}>
            {fmtClipDuration(info.durationMs)}
          </Txt>
        ) : null}
      </View>
    </View>
  );
}

/** Full-screen video post: poster at once, the verified video when this card may play. */
function VideoFull({
  contentHash,
  author,
  playback,
  userPaused,
  preload,
  progressBottom,
}: {
  contentHash: string;
  author: string;
  playback: CardPlayback;
  userPaused: boolean;
  preload: boolean;
  progressBottom: number;
}) {
  const info = useMediaInfo(contentHash, 'video', author);
  const m = useMedia(contentHash, 'video');
  if (m?.kind === 'tampered') return <Tampered />;
  const source = m?.kind === 'video' ? m.source : null;
  if (m && m.kind !== 'video' && !info?.poster) {
    return (
      <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bgElevated, alignItems: 'center', justifyContent: 'center' }]}>
        <Icon name="video" size={36} color={colors.textMute} />
      </View>
    );
  }
  return <PostVideo source={source} poster={info?.poster ?? null} playback={playback} userPaused={userPaused} preload={preload} progressBottom={progressBottom} />;
}

/** Full-bleed media of a post, verified against its on-chain SHA-256 before display. */
export function PostMedia(props: {
  contentHash: string;
  mediaType: string;
  /** the post's author: a video's caption / poster show only when signed by them */
  author: string;
  compact?: boolean;
  inset?: MediaInset;
  /** see CardArt; only text posts draw it (for images and videos the caller puts its scrim on top) */
  underlay?: ReactNode;
  /** videos: what this card does (autoplay controller); default poster only */
  playback?: CardPlayback;
  userPaused?: boolean;
  preload?: boolean;
  /** videos: distance of the progress bar from the bottom edge */
  progressBottom?: number;
}) {
  if (props.mediaType === 'video') {
    return props.compact ? (
      <VideoThumb contentHash={props.contentHash} author={props.author} />
    ) : (
      <VideoFull
        contentHash={props.contentHash}
        author={props.author}
        playback={props.playback ?? 'poster'}
        userPaused={props.userPaused ?? false}
        preload={props.preload ?? false}
        progressBottom={props.progressBottom ?? 0}
      />
    );
  }
  return <StillMedia {...props} />;
}

/** older posts: generated text cards, plain text and photos (the app no longer creates them, but still shows them) */
function StillMedia({
  contentHash,
  mediaType,
  compact,
  inset,
  underlay,
}: {
  contentHash: string;
  mediaType: string;
  compact?: boolean;
  inset?: MediaInset;
  underlay?: ReactNode;
}) {
  const m = useMedia(contentHash, mediaType);
  if (!m) {
    return (
      <View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bgElevated }]}>
        <ActivityIndicator color={colors.gold} />
      </View>
    );
  }
  switch (m.kind) {
    case 'card':
      return <CardArt doc={m.doc} contentHash={contentHash} compact={compact} inset={inset} underlay={underlay} />;
    case 'text':
      return (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#1F2230' }]}>
          {underlay}
          <View
            style={[
              { flex: 1, padding: compact ? 6 : space.xl, justifyContent: 'center' },
              compact ? { paddingBottom: THUMB_FOOTER_H } : null,
              !compact && inset ? { paddingTop: inset.top, paddingRight: inset.right, paddingBottom: inset.bottom } : null,
            ]}
          >
            <Txt v={compact ? 'small' : 'h2'} numberOfLines={compact ? 5 : 10} style={compact ? { fontSize: 10.5, lineHeight: 14 } : undefined}>
              {m.text}
            </Txt>
          </View>
        </View>
      );
    case 'image':
      // pointerEvents none: the media is not interactive, and on web an <img> would otherwise start the browser's
      // native image drag and swallow the swipe gesture of the card
      return (
        <View style={StyleSheet.absoluteFill} pointerEvents="none">
          <Image source={{ uri: m.uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={200} draggable={false} />
        </View>
      );
    case 'tampered':
      return <Tampered />;
    default:
      return (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bgElevated, alignItems: 'center', justifyContent: 'center' }]}>
          <Icon name="image" size={36} color={colors.textMute} />
        </View>
      );
  }
}

const styles = StyleSheet.create({
  thumbBadge: {
    position: 'absolute',
    bottom: THUMB_FOOTER_H + 5,
    left: 6,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(8,9,12,0.62)',
    borderRadius: radius.pill,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  orb: { position: 'absolute', width: 260, height: 260, borderRadius: 200 },
});
