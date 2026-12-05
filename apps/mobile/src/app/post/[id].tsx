// Full-screen viewer of one post (opened from the profile grids: my posts / liked / saved), with the same rail
// as the feed. Liking here sends the same signed vote tx as a swipe; a post can be rated once. A video plays here
// (muted unless sound is on); tap = pause / play, double-tap = like.
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { GestureDetector, useExclusiveGestures, useTapGesture } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';
import { HeartBurst } from '@/components/HeartBurst';
import { Icon } from '@/components/Icon';
import { PostCard } from '@/components/PostCard';
import { PostRail, RAIL_GUTTER } from '@/components/PostRail';
import { DOUBLE_TAP_WINDOW_MS } from '@/components/SwipeDeck';
import { pressedVideoControlRecently } from '@/components/video/PostVideo';
import { toast } from '@/components/Toast';
import { Button, Txt } from '@/components/ui';
import type { PostJson } from '@/lib/chain/types';
import { errCode } from '@/lib/errors';
import { registrationGate } from '@/lib/gate';
import { errorText, type MessageKey } from '@/lib/i18n';
import { cardPlayback } from '@/lib/video/autoplay';
import { usePlaybackAllowed } from '@/hooks/usePlayback';
import { useBookmarks } from '@/state/bookmarks';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, MAX_WIDTH, radius, space } from '@/theme';

const STATUS_COLOR = { visible: colors.ok, hidden: colors.like, removed: colors.danger } as const;

export default function PostViewer() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const postId = typeof id === 'string' ? id : '';
  const { t, lang } = useSettings();
  const { backend, height, ready } = useChain();
  const wallet = useWallet();
  const bookmarks = useBookmarks();
  const insets = useSafeAreaInsets();
  const [post, setPost] = useState<PostJson | null>(null);
  const [missing, setMissing] = useState(false);
  /** shown from a saved snapshot: the chain (DEMO restarted, or another network) does not have this post */
  const [offChain, setOffChain] = useState(false);
  /** my vote cast in this viewer (optimistic, until the chain data catches up) */
  const [pending, setPending] = useState<1 | -1 | null>(null);
  const [hearts, setHearts] = useState<{ id: number; x: number; y: number }[]>([]);
  const [userPaused, setUserPaused] = useState(false);
  const playbackAllowed = usePlaybackAllowed();
  const playback = cardPlayback({ isTop: true, screenFocused: playbackAllowed, pageVisible: true, userPaused, failed: false });
  const seq = useRef(0);
  const width = useRef(0);
  const sending = useRef(false);

  // the post from chain; a saved snapshot when the chain no longer has it (DEMO restarts every launch)
  const tick = Math.floor(height / 2);
  useEffect(() => {
    if (!postId || !ready) return;
    let alive = true;
    backend.chain
      .call('ste_getPost', { postId })
      .then((p) => {
        if (!alive) return;
        const snap = bookmarks.list.find((b) => b.id === postId)?.post ?? null;
        if (p) {
          setPost(p);
          setMissing(false);
          setOffChain(false);
          if (snap) bookmarks.refresh(new Map([[p.id, p]]));
        } else if (snap) {
          setPost((cur) => cur ?? snap);
          setOffChain(true);
        } else setMissing(true);
      })
      .catch(() => alive && setMissing((m) => m || post === null));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backend, postId, ready, tick]);

  const chainVote = wallet.myVotes.get(postId) ?? null;
  const myVote = pending ?? chainVote;
  const votedUnknownDir = myVote === null && wallet.voted.has(postId);
  const mine = !!post && post.author === wallet.address;

  const vote = useCallback(
    (dir: 1 | -1, at?: { x: number; y: number }) => {
      if (!post) return;
      if (offChain) {
        // a vote would be a signed tx for a post id this chain does not know
        toast(t('post.offChain'), 'info');
        return;
      }
      if (mine) {
        toast(errorText(lang, 'SELF_VOTE'), 'info');
        return;
      }
      if (myVote !== null || votedUnknownDir) {
        toast(t('post.alreadyVoted'), 'info');
        return;
      }
      const blocked = registrationGate(wallet.account, 'vote');
      if (blocked) {
        toast(t(blocked), 'error');
        return;
      }
      if (sending.current) return;
      sending.current = true;
      setPending(dir);
      if (dir === 1) {
        const hid = ++seq.current;
        const w = width.current || 360;
        setHearts((h) => [...h.slice(-2), { id: hid, x: at?.x ?? w / 2, y: at?.y ?? 320 }]);
      }
      if (Platform.OS !== 'web') void Haptics.impactAsync(dir === 1 ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light);
      wallet
        .send({ type: 'vote', postId: post.id, dir })
        .then((r) => {
          if (r.accepted) {
            wallet.markVoted(post.id, dir);
            return;
          }
          setPending(null);
          toast(t('feed.voteFailed', { code: errorText(lang, r.code) }), 'error');
        })
        .catch((e) => {
          setPending(null);
          toast(t('feed.voteFailed', { code: errorText(lang, errCode(e)) }), 'error');
        })
        .finally(() => {
          sending.current = false;
        });
    },
    [post, offChain, mine, myVote, votedUnknownDir, wallet, t, lang],
  );

  // the rail strip does not take part in double-tap (double-tapping "save" must not like the post)
  const onDoubleTap = (x: number, y: number) => {
    if (width.current && x > width.current - RAIL_GUTTER) return;
    vote(1, { x, y });
  };
  const onSingleTap = (x: number) => {
    if ((width.current && x > width.current - RAIL_GUTTER) || pressedVideoControlRecently()) return;
    setUserPaused((p) => !p);
  };
  const doubleTap = useTapGesture({
    numberOfTaps: 2,
    maxDistance: 24,
    maxDelay: DOUBLE_TAP_WINDOW_MS,
    onActivate: (e) => {
      'worklet';
      scheduleOnRN(onDoubleTap, e.x, e.y);
    },
  });
  const singleTap = useTapGesture({
    numberOfTaps: 1,
    maxDistance: 14,
    onActivate: (e) => {
      'worklet';
      scheduleOnRN(onSingleTap, e.x);
    },
  });
  const tap = useExclusiveGestures(doubleTap, singleTap);
  const removeHeart = useCallback((hid: number) => setHearts((h) => h.filter((x) => x.id !== hid)), []);

  // counts include my vote at once, until the chain reports it
  const likes = post ? post.likes + (pending === 1 && chainVote === null ? 1 : 0) : 0;
  const dislikes = post ? post.dislikes + (pending === -1 && chainVote === null ? 1 : 0) : 0;
  const back = () => (router.canGoBack() ? router.back() : router.replace('/profile'));

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View
        style={{ flex: 1, width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', overflow: 'hidden' }}
        onLayout={(e) => {
          width.current = e.nativeEvent.layout.width;
        }}
      >
        {post ? (
          <>
            <GestureDetector gesture={tap}>
              <View style={StyleSheet.absoluteFill} testID="post-viewer">
                <PostCard
                  post={post}
                  playback={playback}
                  userPaused={userPaused}
                  insetTop={insets.top + 56}
                  insetBottom={insets.bottom}
                  extra={
                    post.status !== 'visible' ? (
                      <View style={{ backgroundColor: colors.overlay, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 4 }}>
                        <Txt v="small" style={{ fontSize: 10.5, lineHeight: 14 }} color={STATUS_COLOR[post.status]}>
                          {t(('post.status.' + post.status) as MessageKey)}
                        </Txt>
                      </View>
                    ) : null
                  }
                  rail={
                    <PostRail
                      post={post}
                      myVote={myVote}
                      likes={likes}
                      dislikes={dislikes}
                      onLike={() => vote(1)}
                      onDislike={() => vote(-1)}
                      offChain={offChain}
                      sound={post.mediaType === 'video'}
                    />
                  }
                />
              </View>
            </GestureDetector>
          </>
        ) : (
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.md }}>
            {missing ? (
              <>
                <Icon name="image" size={40} color={colors.textMute} />
                <Txt v="h2" center>
                  {t('post.notFound')}
                </Txt>
                <Txt v="body" center color={colors.textDim}>
                  {t('post.notFoundSub')}
                </Txt>
                <Button title={t('back')} kind="secondary" onPress={back} style={{ alignSelf: 'stretch', marginTop: space.sm }} />
              </>
            ) : (
              <Txt v="body" color={colors.textDim}>
                {t('loading')}
              </Txt>
            )}
          </View>
        )}
        {hearts.map((h) => (
          <HeartBurst key={h.id} id={h.id} x={h.x} y={h.y} onDone={removeHeart} />
        ))}
        <View pointerEvents="box-none" style={{ position: 'absolute', top: insets.top + 8, left: space.md, right: space.md, flexDirection: 'row', alignItems: 'center' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('a11y.back')}
            testID="header-back"
            onPress={back}
            style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(8,9,12,0.5)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' }}
          >
            <Icon name="back" size={22} />
          </Pressable>
          {myVote !== null ? (
            <View style={{ marginLeft: 'auto', flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: 'rgba(8,9,12,0.5)', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 5 }}>
              <Icon name={myVote === 1 ? 'heart' : 'down'} size={13} color={myVote === 1 ? colors.like : colors.dislike} filled />
              <Txt v="small" color={colors.text}>
                {t(myVote === 1 ? 'post.youLiked' : 'post.youDisliked')}
              </Txt>
            </View>
          ) : null}
        </View>
      </View>
    </View>
  );
}
