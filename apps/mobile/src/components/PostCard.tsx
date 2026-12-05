import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import type { PostJson } from '@/lib/chain/types';
import { coarseDuration } from '@/lib/format';
import { useMedia } from '@/hooks/useMedia';
import { usePeople } from '@/hooks/usePeople';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { colors, radius, space } from '@/theme';
import { Icon } from './Icon';
import { PostMedia } from './PostMedia';
import { Avatar, Txt } from './ui';

export function useAgo(): (timeMs: number) => string {
  const { t } = useSettings();
  const { chainNow } = useChain();
  return (timeMs: number) => {
    const d = coarseDuration(chainNow() - timeMs);
    return `${d.value} ${t(('unit.' + d.unit) as 'unit.min')}`;
  };
}

export function PostCard({ post, active = true }: { post: PostJson; active?: boolean }) {
  const { t } = useSettings();
  const person = usePeople()(post.author);
  const ago = useAgo();
  const votes = post.likes + post.dislikes;
  const media = useMedia(post.contentHash, post.mediaType);
  const verified = !!media && 'verified' in media && media.verified;
  const window = 100;
  return (
    <View style={styles.card}>
      <PostMedia contentHash={post.contentHash} mediaType={post.mediaType} active={active} />
      <LinearGradient colors={['rgba(0,0,0,0.35)', 'transparent']} style={styles.topShade} pointerEvents="none" />
      <View style={styles.top}>
        <View style={styles.chip}>
          <Txt v="label" color={colors.text} style={{ fontSize: 11 }}>
            {t(('cat.' + post.category) as 'cat.general')}
          </Txt>
        </View>
        <Pressable
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel={t('feed.report')}
          onPress={() => router.push({ pathname: '/report', params: { postId: post.id } })}
          style={styles.flag}
        >
          <Icon name="flag" size={17} color={colors.text} />
        </Pressable>
      </View>
      <LinearGradient colors={['transparent', 'rgba(6,7,10,0.55)', 'rgba(6,7,10,0.92)']} style={styles.bottomShade} pointerEvents="none" />
      <View style={styles.bottom} pointerEvents="box-none">
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Avatar hue={person.hue} label={person.name} size={38} />
          <View style={{ flex: 1 }}>
            <Txt v="bodyStrong" numberOfLines={1}>
              {person.name}
            </Txt>
            <Txt v="small" color={colors.textDim} numberOfLines={1}>
              {person.handle} · {ago(post.timeMs)}
            </Txt>
          </View>
          {verified ? (
            <View style={styles.verified} accessibilityLabel={t('feed.verified')}>
              <Icon name="check" size={12} color={colors.ok} stroke={3} />
              <Txt v="small" color={colors.ok} style={{ fontSize: 10.5 }}>
                SHA-256
              </Txt>
            </View>
          ) : null}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 12 }}>
          <View style={styles.stat}>
            <Icon name="heart" size={15} color={colors.like} stroke={2.4} />
            <Txt v="num" style={{ fontSize: 14 }}>
              {post.likes}
            </Txt>
          </View>
          <View style={styles.stat}>
            <Icon name="down" size={15} color={colors.dislike} stroke={2.2} />
            <Txt v="num" style={{ fontSize: 14 }}>
              {post.dislikes}
            </Txt>
          </View>
          {votes < window ? (
            <View style={styles.early}>
              <Icon name="zap" size={13} color="#16130A" stroke={2.4} />
              <Txt v="label" color="#16130A" style={{ fontSize: 10.5, letterSpacing: 0.3, textTransform: 'none' }}>
                {t('feed.early')} #{votes + 1}
              </Txt>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flex: 1, borderRadius: radius.xl, overflow: 'hidden', backgroundColor: colors.bgElevated, borderWidth: 1, borderColor: 'rgba(255,255,255,0.06)' },
  topShade: { position: 'absolute', top: 0, left: 0, right: 0, height: 110 },
  top: { position: 'absolute', top: space.md, left: space.md, right: space.md, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  chip: { backgroundColor: 'rgba(14,15,19,0.55)', paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(255,255,255,0.12)' },
  flag: { width: 36, height: 36, borderRadius: 18, backgroundColor: 'rgba(14,15,19,0.55)', alignItems: 'center', justifyContent: 'center' },
  bottomShade: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 210 },
  bottom: { position: 'absolute', left: space.lg, right: space.lg, bottom: space.lg },
  stat: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  early: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.gold, paddingHorizontal: 9, paddingVertical: 4, borderRadius: radius.pill, marginLeft: 'auto' },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: 'rgba(61,220,151,0.12)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill },
});
