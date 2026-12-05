// Vertical action rail on the right edge of a full-screen post: like / dislike (with counts), save (private
// bookmark), share, sound (videos: muted by default, remembered), report and, in the feed, next. Every button has a dark translucent disc so it stays legible
// over light and dark posts.
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { PostJson } from '@/lib/chain/types';
import { fmtCount } from '@/lib/format';
import { captionText } from '@/lib/content/media';
import { applyMutedNow } from '@/lib/video/sound';
import { useMedia, useMediaInfo } from '@/hooks/useMedia';
import { useMuted } from '@/hooks/usePlayback';
import { useSharePost } from '@/hooks/useSharePost';
import { useBookmarks } from '@/state/bookmarks';
import { useSettings } from '@/state/settings';
import { colors } from '@/theme';
import { toast } from './Toast';
import { Icon, type IconName } from './Icon';
import { Txt } from './ui';

/** width reserved on the right of a post for the rail (text and chips stay left of it) */
export const RAIL_WIDTH = 60;
export const RAIL_RIGHT = 8;
export const RAIL_GUTTER = RAIL_WIDTH + RAIL_RIGHT + 6;

const BTN = 46;
const BTN_SMALL = 38;
/** every button is at least this tall/wide to touch (hitSlop does nothing on web) */
const MIN_TAP = 44;
/** space between buttons; tighter on short screens (iPhone SE in Safari) so the rail stays clear of the header */
export function railGap(windowHeight: number): number {
  return windowHeight < 620 ? 6 : 12;
}
/** a count under a button: marginTop + lineHeight */
const COUNT_H = 3 + 16;

/** Height of the rail (in the feed: with "next" and the sound button); its top button is the heart. */
export function railHeight(withSkip: boolean, gap: number, withSound = withSkip): number {
  const big = BTN + COUNT_H; // like, dislike
  const small = Math.max(BTN_SMALL, MIN_TAP);
  const items = [big, big, BTN, BTN, ...(withSound ? [small] : []), small, ...(withSkip ? [small] : [])];
  const height = items.reduce((a, b) => a + b, 0) + gap * (items.length - 1);
  return height;
}

function RailBtn({
  icon,
  color = colors.text,
  filled,
  count,
  label,
  onPress,
  testID,
  interactive,
  disabled,
  selected,
  small,
}: {
  icon: IconName;
  color?: string;
  filled?: boolean;
  count?: string;
  label: string;
  onPress?: () => void;
  testID?: string;
  interactive: boolean;
  disabled?: boolean;
  selected?: boolean;
  small?: boolean;
}) {
  const size = small ? BTN_SMALL : BTN;
  return (
    <Pressable
      testID={interactive ? testID : undefined}
      onPress={interactive ? onPress : undefined}
      disabled={!interactive || disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={selected === undefined ? { disabled: !!disabled } : { disabled: !!disabled, selected }}
      style={({ pressed }) => [styles.item, small && styles.itemSmall, { transform: [{ scale: pressed ? 0.88 : 1 }], opacity: disabled ? 0.5 : 1 }]}
    >
      <View style={[styles.disc, { width: size, height: size, borderRadius: size / 2 }, filled && { borderColor: color + '88' }]}>
        <Icon name={icon} size={small ? 19 : 24} color={color} stroke={2.3} filled={filled} />
      </View>
      {count !== undefined ? (
        <Txt v="num" style={styles.count} numberOfLines={1}>
          {count}
        </Txt>
      ) : null}
    </Pressable>
  );
}

export interface PostRailProps {
  post: PostJson;
  /** my vote on this post, if any: shows the heart / thumb filled */
  myVote: 1 | -1 | null;
  likes: number;
  dislikes: number;
  onLike: () => void;
  onDislike: () => void;
  /** feed only: next post (same as swipe up) */
  onSkip?: () => void;
  /** false for the decorative card behind the top one: no testIDs, no presses */
  interactive?: boolean;
  /** only a saved snapshot of the post exists (not on this chain): it cannot be reported */
  offChain?: boolean;
  /** show the sound button (feed: always, so the rail keeps its height; viewer: video posts) */
  sound?: boolean;
}

export function PostRail({ post, myVote, likes, dislikes, onLike, onDislike, onSkip, interactive = true, offChain = false, sound = false }: PostRailProps) {
  const { t, lang, update } = useSettings();
  const { muted } = useMuted();
  const info = useMediaInfo(post.contentHash, post.mediaType, post.author);
  const gap = railGap(useWindowDimensions().height);
  const bookmarks = useBookmarks();
  const share = useSharePost();
  const media = useMedia(post.contentHash, post.mediaType);
  const saved = bookmarks.isSaved(post.id);

  const onSave = () => {
    const now = bookmarks.toggle(post, info?.clip);
    if (Platform.OS !== 'web') void Haptics.selectionAsync();
    toast(t(now ? 'post.saved' : 'post.unsaved'), now ? 'ok' : 'info');
  };
  const onShare = () => {
    const text =
      media?.kind === 'card'
        ? lang === 'en'
          ? media.doc.en || media.doc.ka
          : media.doc.ka || media.doc.en
        : media?.kind === 'text'
          ? media.text
          : captionText(info?.caption, lang);
    share(text);
  };
  // iOS / Safari: a video may only start making sound inside the user's gesture, so the element is unmuted right
  // here in the press handler; the remembered preference follows
  const onSound = () => {
    const next = !muted;
    applyMutedNow(next);
    update({ muted: next });
  };
  const onReport = () => (offChain ? toast(t('post.offChain'), 'info') : router.push({ pathname: '/report', params: { postId: post.id } }));

  return (
    <View style={[styles.rail, { gap }]} pointerEvents={interactive ? 'box-none' : 'none'}>
      <RailBtn
        icon="heart"
        color={myVote === 1 ? colors.like : colors.text}
        filled={myVote === 1}
        count={fmtCount(likes)}
        label={t('post.likeA11y', { n: likes })}
        selected={myVote === 1}
        onPress={onLike}
        testID="btn-like"
        interactive={interactive}
      />
      <RailBtn
        icon="down"
        color={myVote === -1 ? colors.dislike : colors.text}
        filled={myVote === -1}
        count={fmtCount(dislikes)}
        label={t('post.dislikeA11y', { n: dislikes })}
        selected={myVote === -1}
        onPress={onDislike}
        testID="btn-nope"
        interactive={interactive}
      />
      <RailBtn
        icon="bookmark"
        color={saved ? colors.gold : colors.text}
        filled={saved}
        label={saved ? t('post.unsave') : t('post.save')}
        selected={saved}
        onPress={onSave}
        testID="btn-save"
        interactive={interactive}
        disabled={!bookmarks.loaded}
      />
      <RailBtn icon="share" label={t('post.share')} onPress={onShare} testID="btn-share" interactive={interactive} />
      {sound ? (
        <RailBtn
          icon={muted ? 'volumeOff' : 'volume'}
          label={muted ? t('video.unmute') : t('video.mute')}
          selected={!muted}
          onPress={onSound}
          testID="btn-sound"
          interactive={interactive}
          small
          filled
          color={muted ? colors.text : colors.gold}
        />
      ) : null}
      <RailBtn icon="flag" label={t('feed.report')} onPress={onReport} testID="btn-report" interactive={interactive} small />
      {onSkip ? <RailBtn icon="up" label={t('a11y.skip')} onPress={onSkip} testID="btn-skip" interactive={interactive} small color={colors.textDim} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rail: { width: RAIL_WIDTH, alignItems: 'center' },
  item: { alignItems: 'center', minWidth: RAIL_WIDTH, minHeight: MIN_TAP },
  itemSmall: { height: MIN_TAP, justifyContent: 'center' },
  disc: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(8,9,12,0.48)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
  },
  count: {
    fontSize: 13,
    lineHeight: 16,
    marginTop: 3,
    color: colors.text,
    textShadowColor: 'rgba(0,0,0,0.95)',
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 1 },
  },
});
