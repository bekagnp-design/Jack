// Create: a short video (record or pick, at most 60 s) with an optional caption -> upload to the media server
// (signed request; the server scrubs metadata boxes and returns the SHA-256 of the stored bytes) -> the app checks
// that hash against what it sent -> caption, poster and duration are stored with the file (signed, once) -> sign a
// `post` tx with the hash on the device. New posts are videos only; older photo / text posts still display.
import { router, useIsFocused } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { POST_CATEGORIES, type PostCategory } from '@ste/core';
import { Icon } from '@/components/Icon';
import { toast } from '@/components/Toast';
import { Button, Card, Note, Screen, SectionTitle, Txt } from '@/components/ui';
import { VideoSurface } from '@/components/video/VideoSurface';
import { errCode } from '@/lib/errors';
import { registrationGate } from '@/lib/gate';
import { errorText, type MessageKey } from '@/lib/i18n';
import { pickVideo, videoPoster, type PickedVideo } from '@/lib/platform/pickVideo';
import { readPickedFile } from '@/lib/platform/readFile';
import { MAX_BYTES, verifyStoredUpload } from '@/lib/server/media';
import { mp4DurationMs } from '@/lib/video/mp4';
import { CAPTION_MAX, captionLength, checkPickedVideo, clipCaptionInput, fmtClipDuration, normalizeCaption, VIDEO_MAX_MS, videoUploadMime } from '@/lib/video/policy';
import { usePageVisible } from '@/hooks/usePlayback';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, fonts, radius, space } from '@/theme';

type Stage = 'idle' | 'uploading' | 'signing';
type Done = { txId: string; contentHash: string; flagged: boolean; score: number };
type Poster = { jpeg: Uint8Array; uri: string } | null;

const PREVIEW_H = 420;

function revoke(uri: string | null | undefined) {
  if (uri && uri.startsWith('blob:') && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(uri);
    } catch {
      // ignore
    }
  }
}

export default function Create() {
  const { t, lang } = useSettings();
  const { backend, info } = useChain();
  const wallet = useWallet();
  const focused = useIsFocused();
  const visible = usePageVisible();
  const [caption, setCaption] = useState('');
  const [category, setCategory] = useState<PostCategory>('general');
  const [picked, setPicked] = useState<PickedVideo | null>(null);
  const [poster, setPoster] = useState<Poster>(null);
  const [durationMs, setDurationMs] = useState<number | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [done, setDone] = useState<Done | null>(null);
  const [serverVideoMax, setServerVideoMax] = useState<number | null>(null);
  const pickSeq = useRef(0);

  const limit = info?.params.limits.postsPerEpoch ?? 20;
  const used = wallet.account && info && wallet.account.usage.epoch === info.epoch ? wallet.account.usage.posts : 0;
  // the server's own limit when it reports one (never above the app's)
  const maxBytes = Math.min(MAX_BYTES.video, serverVideoMax ?? MAX_BYTES.video);

  useEffect(() => {
    let alive = true;
    backend.server
      .config()
      .then((c) => alive && setServerVideoMax(c.uploadLimits?.video ?? c.maxUploadBytes ?? null))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [backend]);

  // object URLs of the picked file and its poster are freed when replaced / on leaving
  const urls = useRef<{ video?: string; poster?: string }>({});
  useEffect(
    () => () => {
      revoke(urls.current.video);
      revoke(urls.current.poster);
    },
    [],
  );

  function clearPicked() {
    pickSeq.current++;
    revoke(urls.current.video);
    revoke(urls.current.poster);
    urls.current = {};
    setPicked(null);
    setPoster(null);
    setDurationMs(null);
  }

  // called straight from the button press: web file pickers only open inside the user's gesture
  function choose(from: 'camera' | 'library') {
    const seq = ++pickSeq.current;
    pickVideo(from)
      .then(async (r) => {
        if (r.kind === 'denied') return toast(t(from === 'camera' ? 'create.cameraPermission' : 'create.permission'), 'error');
        if (r.kind !== 'picked' || seq !== pickSeq.current) return;
        const v = r.video;
        const ok = checkPickedVideo({ type: v.type, mime: v.mime, sizeBytes: v.sizeBytes, durationMs: v.durationMs }, maxBytes);
        if (!ok.ok) {
          revoke(v.uri);
          return toast(t(ok.code === 'TOO_BIG' ? 'create.tooBig' : ok.code === 'TOO_LONG' ? 'create.tooLong' : 'create.notVideo'), 'error');
        }
        revoke(urls.current.video);
        revoke(urls.current.poster);
        urls.current = { video: v.uri };
        setPicked(v);
        setPoster(null);
        setDurationMs(v.durationMs);
        // first frame (web) + duration (web pickers do not report it)
        const p = await videoPoster(v.uri);
        if (seq !== pickSeq.current) return revoke(p?.uri);
        if (p) {
          urls.current.poster = p.uri;
          setPoster({ jpeg: p.jpeg, uri: p.uri });
        }
        const d = v.durationMs ?? p?.durationMs ?? null;
        setDurationMs(d);
        if (d !== null && !checkPickedVideo({ type: 'video', durationMs: d }, maxBytes).ok) {
          clearPicked();
          toast(t('create.tooLong'), 'error');
        }
      })
      .catch(() => toast(t('create.pickFailed'), 'error'));
  }

  async function publish() {
    const blocked = registrationGate(wallet.account, 'post');
    if (blocked) return toast(t(blocked), 'error');
    if (!picked) return toast(t('create.noFile'), 'error');
    setStage('uploading');
    try {
      const bytes = await readPickedFile(picked.uri, maxBytes);
      // MP4 and iPhone .mov are both ISO-BMFF ("ftyp"): the server takes them as video/mp4 and scrubs metadata
      const mime = videoUploadMime(bytes);
      if (!mime) {
        toast(t('create.notVideo'), 'error');
        return;
      }
      // the duration stated in the file itself (pickers do not always report one; the server checks the same)
      const fileMs = mp4DurationMs(bytes);
      if (fileMs !== null && !checkPickedVideo({ type: 'video', durationMs: fileMs }, maxBytes).ok) {
        toast(t('create.tooLong'), 'error');
        return;
      }
      const keys = await wallet.getKeys();
      const up = await backend.server.uploadMedia(keys, bytes, mime);
      // never trust the server blindly: the hash we sign must be the hash of what will be served
      await verifyStoredUpload(backend.server, bytes, up, mime);
      const text = normalizeCaption(caption);
      const ms = durationMs ?? fileMs;
      const meta = {
        ...(text ? { caption: text } : {}),
        ...(poster ? { poster: poster.jpeg } : {}),
        ...(ms !== null && ms <= VIDEO_MAX_MS + 600 ? { durationMs: Math.max(1, Math.round(ms)) } : {}),
      };
      // the description (signed by this wallet) is stored before the post: a retried publish with an edited caption
      // replaces it. Nothing to describe: no request at all.
      let verdict = up.moderation;
      if (Object.keys(meta).length > 0) {
        const r = await backend.server.setMediaMeta(keys, up.contentHash, meta);
        if (r.moderation.score > verdict.score) verdict = r.moderation;
      }
      setStage('signing');
      const r = await wallet.send({ type: 'post', contentHash: up.contentHash, mediaRef: up.mediaRef, mediaType: up.mediaType, category, size: up.size });
      if (!r.accepted) {
        toast(errorText(lang, r.code), 'error');
        return;
      }
      backend.demo?.setPostQuality(r.txId, 0.8);
      // the stronger of the two verdicts: the video's, and the one after its caption and poster were checked
      setDone({ txId: r.txId, contentHash: up.contentHash, flagged: verdict.flagged, score: verdict.score });
    } catch (e) {
      const c = errCode(e);
      toast(
        c === 'TOO_BIG' || c === 'PAYLOAD_TOO_LARGE'
          ? t('create.tooBig')
          : c === 'VIDEO_TOO_LONG'
            ? t('create.tooLong')
            : c === 'CONFLICT'
              ? t('create.alreadyPosted')
              : c === 'FORBIDDEN'
                ? t('create.fileTaken')
                : errorText(lang, c),
        'error',
      );
    } finally {
      setStage('idle');
    }
  }

  function reset() {
    setDone(null);
    setCaption('');
    clearPicked();
  }

  if (done) {
    return (
      <Screen>
        <Animated.View entering={FadeIn} style={{ paddingTop: space.xxl, gap: space.lg }}>
          <View style={{ alignItems: 'center', gap: space.md }}>
            <View style={{ width: 84, height: 84, borderRadius: 42, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="check" size={42} color={colors.gold} stroke={2.6} />
            </View>
            <Txt v="h2" center>
              {t('create.published')}
            </Txt>
          </View>
          {done.flagged ? (
            <Note icon="shield" tone="danger">
              {t('create.flagged', { score: done.score })}
            </Note>
          ) : null}
          <Card style={{ gap: space.sm }}>
            <Txt v="label">SHA-256</Txt>
            <Txt v="mono" selectable>
              {done.contentHash}
            </Txt>
            <Txt v="label" style={{ marginTop: space.sm }}>
              {t('create.txId')}
            </Txt>
            <Txt v="mono" selectable>
              {done.txId}
            </Txt>
          </Card>
          <Note icon="info">{t('create.howItWorks')}</Note>
          <Button title={t('create.another')} icon="plus" onPress={reset} testID="create-another" />
          <Button title={t('tab.feed')} kind="secondary" onPress={() => router.navigate('/feed')} />
        </Animated.View>
      </Screen>
    );
  }

  const busy = stage !== 'idle';
  const capLen = captionLength(caption);
  const shownCaption = normalizeCaption(caption);
  return (
    <Screen
      footer={
        <Button
          title={stage === 'uploading' ? t('create.uploading') : stage === 'signing' ? t('create.signing') : t('create.publish')}
          icon="send"
          onPress={publish}
          loading={busy}
          disabled={used >= limit || !picked}
          testID="publish"
        />
      }
    >
      <View style={{ paddingTop: space.md, gap: space.md }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Txt v="h1">{t('create.title')}</Txt>
          <Txt v="small" color={colors.textMute}>
            {t('create.usedToday', { used, n: limit })}
          </Txt>
        </View>

        {picked ? (
          <View style={styles.preview} testID="create-preview">
            {poster ? <Image source={{ uri: poster.uri }} style={StyleSheet.absoluteFill} contentFit="cover" transition={0} /> : null}
            <VideoSurface source={{ uri: picked.uri }} playing={focused && visible && !busy} muted retryKey={0} />
            <LinearGradient colors={['rgba(6,7,10,0)', 'rgba(6,7,10,0.75)']} style={styles.previewShade} pointerEvents="none" />
            {shownCaption ? (
              <Txt v="body" numberOfLines={3} style={styles.previewCaption}>
                {shownCaption}
              </Txt>
            ) : null}
            <View style={styles.previewTop} pointerEvents="box-none">
              <View style={styles.pill}>
                <Icon name="volumeOff" size={13} color={colors.text} filled />
                <Txt v="num" style={{ fontSize: 12, lineHeight: 16 }} color={colors.text} testID="create-duration">
                  {durationMs !== null ? fmtClipDuration(durationMs) : '…'}
                </Txt>
              </View>
              <Pressable
                onPress={clearPicked}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel={t('create.remove')}
                testID="create-remove"
                style={styles.round}
              >
                <Icon name="x" size={18} />
              </Pressable>
            </View>
          </View>
        ) : (
          <View style={styles.empty}>
            <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="video" size={30} color={colors.gold} />
            </View>
            <Txt v="bodyStrong" center>
              {t('create.videoOnly')}
            </Txt>
            <Txt v="small" color={colors.textMute} center>
              {t('create.limits', { mb: Math.floor(maxBytes / (1024 * 1024)) })}
            </Txt>
            <View style={{ flexDirection: 'row', gap: space.sm, alignSelf: 'stretch', marginTop: space.sm }}>
              <Button title={t('create.record')} icon="camera" onPress={() => choose('camera')} style={{ flex: 1 }} testID="record-video" />
              <Button title={t('create.library')} icon="video" kind="secondary" onPress={() => choose('library')} style={{ flex: 1 }} testID="pick-video" />
            </View>
          </View>
        )}

        <View>
          <TextInput
            testID="create-caption"
            value={caption}
            onChangeText={(s) => setCaption(clipCaptionInput(s))}
            placeholder={t('create.captionPlaceholder')}
            placeholderTextColor={colors.textMute}
            selectionColor={colors.gold}
            maxLength={CAPTION_MAX * 2}
            multiline
            style={
              {
                minHeight: 64,
                borderRadius: radius.md,
                backgroundColor: colors.bgElevated,
                borderWidth: 1,
                borderColor: colors.line,
                color: colors.text,
                padding: space.md,
                paddingRight: 64,
                fontFamily: fonts.ka,
                fontSize: 16,
                textAlignVertical: 'top',
                outlineStyle: 'none',
              } as object
            }
          />
          <Txt v="small" color={capLen >= CAPTION_MAX ? colors.like : colors.textMute} style={{ position: 'absolute', right: 12, bottom: 8 }} testID="caption-count">
            {capLen}/{CAPTION_MAX}
          </Txt>
        </View>

        <SectionTitle>{t('create.category')}</SectionTitle>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: -space.sm }}>
          {POST_CATEGORIES.map((c) => {
            const on = c === category;
            return (
              <Pressable
                key={c}
                onPress={() => setCategory(c)}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
                testID={'cat-' + c}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: radius.pill,
                  backgroundColor: on ? colors.gold : colors.bgElevated,
                  borderWidth: 1,
                  borderColor: on ? colors.gold : colors.lineSoft,
                }}
              >
                <Txt v="bodyStrong" style={{ fontSize: 13.5 }} color={on ? '#16130A' : colors.textDim}>
                  {t(('cat.' + c) as MessageKey)}
                </Txt>
              </Pressable>
            );
          })}
        </View>
        <Note icon="shield">{t('create.howItWorks')}</Note>
        {used >= limit ? <Note tone="danger">{t('create.limit', { n: limit })}</Note> : null}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  preview: { height: PREVIEW_H, borderRadius: radius.xl, overflow: 'hidden', backgroundColor: '#0A0B0E', borderWidth: 1, borderColor: colors.lineSoft },
  previewShade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 150 },
  previewCaption: {
    position: 'absolute',
    left: space.lg,
    right: space.lg,
    bottom: space.lg,
    fontSize: 15,
    lineHeight: 21,
    color: colors.text,
    textShadowColor: 'rgba(0,0,0,0.7)',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 1 },
  },
  previewTop: { position: 'absolute', top: 10, left: 10, right: 10, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: 'rgba(8,9,12,0.6)', borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 4 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(8,9,12,0.6)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.14)' },
  empty: {
    minHeight: 300,
    borderRadius: radius.xl,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: colors.line,
    backgroundColor: colors.bgElevated,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    padding: space.lg,
  },
});
