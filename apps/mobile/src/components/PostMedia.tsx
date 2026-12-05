import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { useVideoPlayer, VideoView } from 'expo-video';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { paletteFor, type CardDoc } from '@/lib/content/card';
import { useMedia } from '@/hooks/useMedia';
import { useSettings } from '@/state/settings';
import { colors, space } from '@/theme';
import { Icon } from './Icon';
import { Txt } from './ui';

/** Room kept free around full-screen text (header on top, author block below, action rail on the right). */
export interface MediaInset {
  top: number;
  right: number;
  bottom: number;
}

export function CardArt({ doc, contentHash, compact, inset }: { doc: CardDoc; contentHash: string; compact?: boolean; inset?: MediaInset }) {
  const { lang } = useSettings();
  const [a, b, c] = paletteFor(contentHash, doc.palette);
  const text = (lang === 'en' ? doc.en || doc.ka : doc.ka || doc.en).trim();
  const long = text.length > 90;
  return (
    <LinearGradient colors={[a, b, c]} locations={[0, 0.55, 1]} start={{ x: 0, y: 0 }} end={{ x: 0.8, y: 1 }} style={StyleSheet.absoluteFill}>
      <View style={[styles.orb, { top: -60, right: -50, backgroundColor: 'rgba(255,255,255,0.10)' }]} />
      <View style={[styles.orb, { bottom: 80, left: -90, width: 220, height: 220, backgroundColor: 'rgba(0,0,0,0.18)' }]} />
      <View
        style={
          compact
            ? { flex: 1, justifyContent: 'center', paddingHorizontal: space.sm }
            : { flex: 1, justifyContent: 'center', paddingLeft: space.xl, paddingRight: inset?.right ?? space.xl, paddingTop: inset?.top ?? 0, paddingBottom: inset?.bottom ?? 90 }
        }
      >
        {doc.emoji ? <Txt style={{ fontSize: compact ? 24 : 64, lineHeight: compact ? 30 : 78, marginBottom: compact ? 2 : space.md }}>{doc.emoji}</Txt> : null}
        <Txt
          v={compact ? 'bodyStrong' : long ? 'h2' : 'h1'}
          numberOfLines={compact ? 4 : 8}
          style={[
            { textShadowColor: 'rgba(0,0,0,0.35)', textShadowRadius: 12, textShadowOffset: { width: 0, height: 2 } },
            !compact && !long && { fontSize: 31, lineHeight: 40 },
            compact && { fontSize: 11.5, lineHeight: 15 },
          ]}
        >
          {text}
        </Txt>
      </View>
    </LinearGradient>
  );
}

function VideoMedia({ uri, active }: { uri: string; active: boolean }) {
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
    p.muted = true;
    if (active) p.play();
  });
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <VideoView player={player} style={StyleSheet.absoluteFill} contentFit="cover" nativeControls={false} />
    </View>
  );
}

/** Full-bleed media of a post, verified against its on-chain SHA-256 before display. */
export function PostMedia({ contentHash, mediaType, active = true, compact, inset }: { contentHash: string; mediaType: string; active?: boolean; compact?: boolean; inset?: MediaInset }) {
  const { t } = useSettings();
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
      return <CardArt doc={m.doc} contentHash={contentHash} compact={compact} inset={inset} />;
    case 'text':
      return (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: '#1F2230', padding: compact ? space.sm : space.xl, justifyContent: 'center' },
            !compact && inset ? { paddingTop: inset.top, paddingRight: inset.right, paddingBottom: inset.bottom } : null,
          ]}
        >
          <Txt v={compact ? 'small' : 'h2'} numberOfLines={compact ? 4 : 10}>
            {m.text}
          </Txt>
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
    case 'video':
      return compact ? (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#111', alignItems: 'center', justifyContent: 'center' }]}>
          <Icon name="image" color={colors.textDim} />
        </View>
      ) : (
        <VideoMedia uri={m.uri} active={active} />
      );
    case 'tampered':
      return (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: '#2A0E13', alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: 12 }]}>
          <Icon name="shield" size={44} color={colors.danger} />
          <Txt v="h3" center color={colors.danger}>
            {t('feed.tampered')}
          </Txt>
        </View>
      );
    default:
      return (
        <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bgElevated, alignItems: 'center', justifyContent: 'center' }]}>
          <Icon name="image" size={36} color={colors.textMute} />
        </View>
      );
  }
}

const styles = StyleSheet.create({
  orb: { position: 'absolute', width: 260, height: 260, borderRadius: 200 },
});
