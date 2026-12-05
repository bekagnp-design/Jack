// Report a post: signed on-chain `report` tx (counts toward opening a community case) + optional details
// to the moderation server (signed request; details never go on chain).
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import { REPORT_REASONS, isHex, type ReportReason } from '@ste/core';
import { Icon } from '@/components/Icon';
import { PostMedia } from '@/components/PostMedia';
import { toast } from '@/components/Toast';
import { Button, Card, Header, Input, Note, Screen, SectionTitle, Txt } from '@/components/ui';
import type { PostJson } from '@/lib/chain/types';
import { errCode } from '@/lib/errors';
import { registrationGate } from '@/lib/gate';
import { errorText, type MessageKey } from '@/lib/i18n';
import type { ModerationRules } from '@/lib/server/types';
import { usePeople } from '@/hooks/usePeople';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, radius, space } from '@/theme';

const DETAILS_MAX = 500;

export default function Report() {
  const { t, lang } = useSettings();
  const { backend, info } = useChain();
  const wallet = useWallet();
  const people = usePeople();
  const params = useLocalSearchParams<{ postId?: string }>();
  const postId = typeof params.postId === 'string' && isHex(params.postId, 32) ? params.postId : null;
  const [post, setPost] = useState<PostJson | null>(null);
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);
  const [rules, setRules] = useState<ModerationRules | null>(null);
  const [showRules, setShowRules] = useState(false);

  useEffect(() => {
    if (!postId) return;
    backend.chain
      .call('ste_getPost', { postId })
      .then(setPost)
      .catch(() => setPost(null));
    backend.server
      .moderationRules()
      .then(setRules)
      .catch(() => undefined);
  }, [backend, postId]);

  async function send() {
    if (!postId || !reason) return;
    const blocked = registrationGate(wallet.account, 'report');
    if (blocked) return toast(t(blocked), 'error');
    setBusy(true);
    try {
      const r = await wallet.send({ type: 'report', postId, reason });
      if (!r.accepted) {
        toast(errorText(lang, r.code), 'error');
        return;
      }
      // details are optional and off-chain; a failure here does not undo the on-chain report
      const keys = await wallet.getKeys();
      await backend.server.report(keys, postId, reason, details.trim() || undefined).catch(() => undefined);
      // the reported post leaves my feed right away (also if it was the top card)
      wallet.hidePost(postId);
      toast(t('report.sent'), 'ok');
      router.back();
    } catch (e) {
      toast(errorText(lang, errCode(e)), 'error');
    } finally {
      setBusy(false);
    }
  }

  if (!postId) {
    return (
      <Screen header={<Header title={t('report.title')} />}>
        <Note tone="danger">{t('report.noPost')}</Note>
      </Screen>
    );
  }

  const threshold = info?.params.moderation.reportThreshold ?? 5;
  const author = post ? people(post.author) : null;
  return (
    <Screen
      header={<Header title={t('report.title')} />}
      footer={<Button title={t('report.send')} icon="flag" kind="danger" onPress={send} loading={busy} disabled={!reason} testID="report-send" />}
    >
      <View style={{ gap: space.md, paddingTop: space.sm }}>
        {post ? (
          <Card style={{ flexDirection: 'row', gap: space.md, alignItems: 'center', padding: space.sm }}>
            <View style={{ width: 56, height: 72, borderRadius: radius.sm, overflow: 'hidden' }}>
              <PostMedia contentHash={post.contentHash} mediaType={post.mediaType} author={post.author} compact />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Txt v="bodyStrong">{author?.name}</Txt>
              <Txt v="small" color={colors.textMute}>
                {t(('cat.' + post.category) as MessageKey)} · {post.reportCount}/{threshold} {t('profile.reporters')}
              </Txt>
            </View>
          </Card>
        ) : null}
        <Txt v="body" color={colors.textDim}>
          {t('report.subtitle', { n: threshold })}
        </Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {REPORT_REASONS.map((r) => {
            const on = r === reason;
            return (
              <Pressable
                key={r}
                testID={'reason-' + r}
                onPress={() => setReason(r)}
                accessibilityRole="radio"
                accessibilityState={{ checked: on }}
                style={{
                  width: '48.6%',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 12,
                  paddingVertical: 12,
                  borderRadius: radius.md,
                  backgroundColor: on ? colors.dangerSoft : colors.bgElevated,
                  borderWidth: 1.5,
                  borderColor: on ? colors.danger : colors.lineSoft,
                }}
              >
                <View style={{ width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: on ? colors.danger : colors.line, alignItems: 'center', justifyContent: 'center' }}>
                  {on ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: colors.danger }} /> : null}
                </View>
                <Txt v="bodyStrong" style={{ fontSize: 14 }} color={on ? colors.text : colors.textDim}>
                  {t(('reason.' + r) as MessageKey)}
                </Txt>
              </Pressable>
            );
          })}
        </View>
        <Input
          label={t('report.details')}
          value={details}
          onChangeText={(s) => setDetails(s.slice(0, DETAILS_MAX))}
          multiline
          style={{ height: 88, paddingTop: 12, textAlignVertical: 'top' }}
        />
        <Note icon="shield">{t('report.privacy')}</Note>
        {rules ? (
          <>
            <SectionTitle
              right={
                <Pressable onPress={() => setShowRules((s) => !s)} hitSlop={10}>
                  <Icon name={showRules ? 'up' : 'down'} size={18} color={colors.textDim} />
                </Pressable>
              }
            >
              {t('report.rules')}
            </SectionTitle>
            {showRules ? (
              <Card style={{ gap: 6 }}>
                <Txt v="small" color={colors.textDim}>
                  {rules.text[lang]}
                </Txt>
                <Txt v="mono" color={colors.textMute}>
                  sha256 {rules.rulesHash.slice(0, 16)}…
                </Txt>
              </Card>
            ) : null}
          </>
        ) : null}
      </View>
    </Screen>
  );
}
