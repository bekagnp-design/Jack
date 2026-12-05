// Create: text card (generated gradient) or photo/video -> upload to the media server (signed request)
// -> the server returns the SHA-256 -> sign a `post` tx with that hash on the device.
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, TextInput, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { POST_CATEGORIES, type PostCategory } from '@ste/core';
import { Icon } from '@/components/Icon';
import { CardArt } from '@/components/PostMedia';
import { toast } from '@/components/Toast';
import { Button, Card, Note, Screen, Segmented, SectionTitle, Txt } from '@/components/ui';
import { CARD_TEXT_MAX, PALETTES, type CardDoc, encodeCard } from '@/lib/content/card';
import { errCode } from '@/lib/errors';
import { registrationGate } from '@/lib/gate';
import { errorText, type MessageKey } from '@/lib/i18n';
import { readPickedFile } from '@/lib/platform/readFile';
import { MAX_BYTES, mediaTypeOfMime, verifyStoredUpload } from '@/lib/server/media';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, fonts, radius, space } from '@/theme';

const EMOJIS = ['✨', '🔥', '😂', '🎨', '🎵', '⚽', '🍷', '🏔️', '💡', '❤️', '🚀', '🌿'];

type Picked = { uri: string; mime: string; kind: 'image' | 'video'; width?: number; height?: number; name: string };
type Stage = 'idle' | 'uploading' | 'signing';
type Done = { txId: string; contentHash: string; flagged: boolean; score: number };

function mimeFromName(name: string, kind: 'image' | 'video'): string {
  const ext = name.toLowerCase().split('.').pop() ?? '';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'mov') return 'video/quicktime';
  if (ext === 'mp4' || kind === 'video') return 'video/mp4';
  return 'image/jpeg';
}

function randomSalt(): string {
  const b = new Uint8Array(8);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export default function Create() {
  const { t, lang } = useSettings();
  const { backend, info } = useChain();
  const wallet = useWallet();
  const [mode, setMode] = useState<'text' | 'media'>('text');
  const [text, setText] = useState('');
  const [emoji, setEmoji] = useState('✨');
  const [palette, setPalette] = useState(0);
  const [category, setCategory] = useState<PostCategory>('general');
  const [picked, setPicked] = useState<Picked | null>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [done, setDone] = useState<Done | null>(null);
  const [salt, setSalt] = useState(randomSalt);

  const preview: CardDoc = useMemo(() => ({ v: 1, kind: 'ste-card', ka: text || t('create.textPlaceholder'), en: '', emoji, palette, salt }), [text, emoji, palette, salt, t]);
  const limit = info?.params.limits.postsPerEpoch ?? 20;
  const used = wallet.account && info && wallet.account.usage.epoch === info.epoch ? wallet.account.usage.posts : 0;

  async function pick() {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return toast(t('create.permission'), 'error');
      const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images', 'videos'], quality: 0.85, allowsEditing: false, videoMaxDuration: 60 });
      if (r.canceled || !r.assets[0]) return;
      const a = r.assets[0];
      const kind = a.type === 'video' ? 'video' : 'image';
      const name = a.fileName ?? a.uri.split('/').pop() ?? kind;
      const mime = a.mimeType && mediaTypeOfMime(a.mimeType) ? a.mimeType : mimeFromName(name, kind);
      if (a.fileSize && a.fileSize > MAX_BYTES[kind]) return toast(t('create.tooBig'), 'error');
      setPicked({ uri: a.uri, mime, kind, width: a.width, height: a.height, name });
    } catch {
      toast(t('create.pickFailed'), 'error');
    }
  }

  async function publish() {
    const blocked = registrationGate(wallet.account, 'post');
    if (blocked) return toast(t(blocked), 'error');
    if (mode === 'text' && !text.trim()) return toast(t('create.noText'), 'error');
    if (mode === 'media' && !picked) return toast(t('create.noFile'), 'error');
    setStage('uploading');
    try {
      let bytes: Uint8Array;
      let mime: string;
      if (mode === 'text') {
        bytes = encodeCard({ ka: text.trim(), en: '', emoji, palette, salt });
        mime = 'text/plain';
      } else {
        const p = picked!;
        bytes = await readPickedFile(p.uri, MAX_BYTES[p.kind]);
        mime = p.mime;
      }
      const keys = await wallet.getKeys();
      const up = await backend.server.uploadMedia(keys, bytes, mime);
      // never trust the server blindly: the hash we sign must be the hash of what will be served
      await verifyStoredUpload(backend.server, bytes, up, mime);
      setStage('signing');
      const r = await wallet.send({ type: 'post', contentHash: up.contentHash, mediaRef: up.mediaRef, mediaType: up.mediaType, category, size: up.size });
      if (!r.accepted) {
        toast(errorText(lang, r.code), 'error');
        return;
      }
      backend.demo?.setPostQuality(r.txId, 0.8);
      setDone({ txId: r.txId, contentHash: up.contentHash, flagged: up.moderation.flagged, score: up.moderation.score });
    } catch (e) {
      const c = errCode(e);
      toast(c === 'TOO_BIG' ? t('create.tooBig') : errorText(lang, c), 'error');
    } finally {
      setStage('idle');
    }
  }

  function reset() {
    setDone(null);
    setText('');
    setPicked(null);
    setSalt(randomSalt());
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
          <Button title={t('create.another')} icon="plus" onPress={reset} />
          <Button title={t('tab.feed')} kind="secondary" onPress={() => router.navigate('/feed')} />
        </Animated.View>
      </Screen>
    );
  }

  const busy = stage !== 'idle';
  return (
    <Screen
      footer={
        <Button
          title={stage === 'uploading' ? t('create.uploading') : stage === 'signing' ? t('create.signing') : t('create.publish')}
          icon="send"
          onPress={publish}
          loading={busy}
          disabled={used >= limit}
          testID="publish"
        />
      }
    >
      <View style={{ paddingTop: space.md, gap: space.md }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <Txt v="h1">{t('create.title')}</Txt>
          <Txt v="small" color={colors.textMute}>
            {used}/{limit}
          </Txt>
        </View>
        <Segmented
          options={[
            { key: 'text', label: t('create.text') },
            { key: 'media', label: t('create.photo') },
          ]}
          value={mode}
          onChange={setMode}
        />

        {mode === 'text' ? (
          <>
            <View style={{ height: 300, borderRadius: radius.xl, overflow: 'hidden', borderWidth: 1, borderColor: colors.lineSoft }}>
              <CardArt doc={preview} contentHash={'0'.repeat(64)} />
              <View style={{ position: 'absolute', right: 12, bottom: 10, backgroundColor: 'rgba(0,0,0,0.35)', borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 2 }}>
                <Txt v="small" color={colors.text}>
                  {text.length}/{CARD_TEXT_MAX}
                </Txt>
              </View>
            </View>
            <TextInput
              testID="create-text"
              value={text}
              onChangeText={(s) => setText(s.slice(0, CARD_TEXT_MAX))}
              placeholder={t('create.textPlaceholder')}
              placeholderTextColor={colors.textMute}
              selectionColor={colors.gold}
              multiline
              maxLength={CARD_TEXT_MAX}
              style={{
                minHeight: 88,
                borderRadius: radius.md,
                backgroundColor: colors.bgElevated,
                borderWidth: 1,
                borderColor: colors.line,
                color: colors.text,
                padding: space.md,
                fontFamily: fonts.ka,
                fontSize: 16,
                textAlignVertical: 'top',
                outlineStyle: 'none',
              } as object}
            />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
              {EMOJIS.map((e) => (
                <Pressable
                  key={e}
                  onPress={() => setEmoji(e)}
                  accessibilityRole="button"
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 22,
                    alignItems: 'center',
                    justifyContent: 'center',
                    backgroundColor: e === emoji ? colors.goldSoft : colors.bgElevated,
                    borderWidth: 1.5,
                    borderColor: e === emoji ? colors.gold : colors.lineSoft,
                  }}
                >
                  <Txt v="h3">{e}</Txt>
                </Pressable>
              ))}
            </ScrollView>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingVertical: 2 }}>
              {PALETTES.map((p, i) => (
                <Pressable
                  key={i}
                  onPress={() => setPalette(i)}
                  accessibilityRole="button"
                  accessibilityLabel={'palette ' + (i + 1)}
                  style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 2, borderColor: i === palette ? colors.gold : 'transparent', padding: 2 }}
                >
                  <View style={{ flex: 1, borderRadius: 16, backgroundColor: p[1], borderWidth: 6, borderColor: p[0] }} />
                </Pressable>
              ))}
            </ScrollView>
          </>
        ) : (
          <Pressable
            onPress={pick}
            testID="pick-media"
            style={{
              height: 300,
              borderRadius: radius.xl,
              borderWidth: 1.5,
              borderStyle: picked ? 'solid' : 'dashed',
              borderColor: picked ? colors.lineSoft : colors.line,
              backgroundColor: colors.bgElevated,
              overflow: 'hidden',
              alignItems: 'center',
              justifyContent: 'center',
              gap: space.sm,
            }}
          >
            {picked?.kind === 'image' ? (
              <Image source={{ uri: picked.uri }} style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 }} contentFit="cover" />
            ) : picked?.kind === 'video' ? (
              <>
                <Icon name="image" size={40} color={colors.gold} />
                <Txt v="bodyStrong">{picked.name}</Txt>
              </>
            ) : (
              <>
                <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name="image" size={30} color={colors.gold} />
                </View>
                <Txt v="bodyStrong">{t('create.pick')}</Txt>
                <Txt v="small" color={colors.textMute}>
                  JPG · PNG · WebP · MP4 — ≤ 10 / 50 MB
                </Txt>
              </>
            )}
          </Pressable>
        )}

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
