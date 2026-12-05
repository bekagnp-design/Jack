// Grid thumbnail of a post (profile: my posts / liked / saved). Tapping opens the full-screen viewer.
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import type { PostJson } from '@/lib/chain/types';
import { fmtCount } from '@/lib/format';
import type { MessageKey } from '@/lib/i18n';
import { useSettings } from '@/state/settings';
import { colors, radius } from '@/theme';
import { Icon } from './Icon';
import { PostMedia } from './PostMedia';
import { Txt } from './ui';

const STATUS_COLOR = { visible: colors.ok, hidden: colors.like, removed: colors.danger } as const;

export function PostThumb({ post, showStatus, saved, testID }: { post: PostJson; showStatus?: boolean; saved?: boolean; testID?: string }) {
  const { t } = useSettings();
  return (
    <Pressable
      testID={testID}
      onPress={() => router.push({ pathname: '/post/[id]', params: { id: post.id } })}
      accessibilityRole="button"
      accessibilityLabel={`${t('post.open')} · ${t(('cat.' + post.category) as 'cat.general')} · ${t('post.likeA11y', { n: post.likes })}`}
      style={({ pressed }) => ({ width: '31.8%', aspectRatio: 0.72, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.bgElevated, opacity: pressed ? 0.85 : 1 })}
    >
      <PostMedia contentHash={post.contentHash} mediaType={post.mediaType} author={post.author} compact />
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, padding: 6, backgroundColor: 'rgba(6,7,10,0.6)', flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Icon name="heart" size={12} color={colors.like} />
        <Txt v="small" style={{ fontSize: 11 }}>
          {fmtCount(post.likes)}
        </Txt>
        <Icon name="down" size={12} color={colors.dislike} />
        <Txt v="small" style={{ fontSize: 11 }}>
          {fmtCount(post.dislikes)}
        </Txt>
        <View style={{ flex: 1 }} />
        {showStatus ? <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: STATUS_COLOR[post.status] }} /> : null}
        {saved ? <Icon name="bookmark" size={12} color={colors.gold} filled /> : null}
      </View>
      {typeof post.finalRank === 'number' ? (
        <View style={{ position: 'absolute', top: 6, left: 6, backgroundColor: colors.gold, borderRadius: radius.pill, paddingHorizontal: 7, paddingVertical: 1 }}>
          <Txt v="num" color="#16130A" style={{ fontSize: 11 }}>
            #{post.finalRank}
          </Txt>
        </View>
      ) : null}
      {showStatus && post.status !== 'visible' ? (
        <View style={{ position: 'absolute', top: 6, right: 6, backgroundColor: colors.overlay, borderRadius: radius.pill, paddingHorizontal: 6, paddingVertical: 1 }}>
          <Txt v="small" style={{ fontSize: 10 }} color={STATUS_COLOR[post.status]}>
            {t(('post.status.' + post.status) as MessageKey)}
          </Txt>
        </View>
      ) : null}
    </Pressable>
  );
}
