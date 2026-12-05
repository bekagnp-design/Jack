// Rewards: day countdown, live pot + 45/40/15 split, my points and estimate, the points table (from chain
// params), vesting schedule and reward history.
import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import type { MessageKey } from '@/lib/i18n';
import { Icon, type IconName } from '@/components/Icon';
import { Card, Note, Screen, SectionTitle, Txt } from '@/components/ui';
import type { RewardItemJson } from '@/lib/chain/types';
import { coarseDuration, fmtCountdown, fmtInt, fmtSte } from '@/lib/format';
import { pointsTable, seniorityView, vestingSchedule } from '@/lib/rewards';
import { useDay } from '@/hooks/useDay';
import { useEpochClock } from '@/hooks/useEpochClock';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { useWallet } from '@/state/wallet';
import { colors, radius, space } from '@/theme';

const GROUP_COLOR = { scrollers: colors.gold, creators: colors.like, validators: colors.dislike } as const;
const GROUP_ICON: Record<'scrollers' | 'creators' | 'validators', IconName> = { scrollers: 'feed', creators: 'image', validators: 'layers' };

function Bar({ progress, color = colors.gold }: { progress: number; color?: string }) {
  return (
    <View style={{ height: 6, borderRadius: 3, backgroundColor: colors.lineSoft, overflow: 'hidden' }}>
      <View style={{ width: `${Math.round(Math.min(1, Math.max(0, progress)) * 1000) / 10}%`, height: '100%', backgroundColor: color, borderRadius: 3 }} />
    </View>
  );
}

export default function Rewards() {
  const { t } = useSettings();
  const { backend, info, height } = useChain();
  const { address, account } = useWallet();
  const clock = useEpochClock();
  const day = useDay();
  const [history, setHistory] = useState<RewardItemJson[] | null>(null);

  const epoch = info?.epoch;
  useEffect(() => {
    if (!address || epoch === undefined) return;
    let alive = true;
    backend.chain
      .call('ste_getRewards', { address, limit: 100 })
      .then((h) => alive && setHistory(h))
      .catch(() => alive && setHistory([]));
    return () => {
      alive = false;
    };
  }, [backend, address, epoch]);

  const table = useMemo(() => (info ? pointsTable(info.params) : []), [info]);
  const vesting = useMemo(
    () => (account && info ? vestingSchedule(account.vesting, height, info.params.blockTimeMs) : []),
    [account, info, height],
  );

  // history grouped per day
  const byEpoch = useMemo(() => {
    const m = new Map<number, { total: bigint; locked: bigint; kinds: Map<string, bigint> }>();
    for (const h of history ?? []) {
      const g = m.get(h.epoch) ?? { total: 0n, locked: 0n, kinds: new Map<string, bigint>() };
      const a = BigInt(h.entry.amount);
      g.total += a;
      if (h.entry.unlockHeight !== null && h.entry.unlockHeight > height) g.locked += a;
      g.kinds.set(h.entry.kind, (g.kinds.get(h.entry.kind) ?? 0n) + a);
      m.set(h.epoch, g);
    }
    return [...m.entries()].sort((a, b) => b[0] - a[0]);
  }, [history, height]);

  const dur = (ms: number) => {
    const d = coarseDuration(ms);
    return `${d.value} ${t(('unit.' + d.unit) as MessageKey)}`;
  };
  const perPoint = day?.scrollers.perPoint ?? null;
  const seniority = account && info ? seniorityView(account.joinedHeight, height, info.params) : null;
  const votesLimit = info?.params.limits.votesPerEpoch ?? 500;
  const usedVotes = account && info && account.usage.epoch === info.epoch ? account.usage.votes : 0;

  return (
    <Screen>
      <View style={{ paddingTop: space.md, gap: space.md }}>
        <Txt v="h1">{t('rewards.title')}</Txt>

        {/* Day clock */}
        <LinearGradient
          colors={['#2A2210', '#17150F', colors.card]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={{ borderRadius: radius.xl, padding: space.lg, borderWidth: 1, borderColor: 'rgba(255,200,61,0.3)', gap: space.md }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ gap: 2 }}>
              <Txt v="label" color={colors.gold}>
                {clock ? t('rewards.epoch', { n: clock.epoch + 1 }) : '…'} · {t('rewards.endsIn')}
              </Txt>
              <Txt v="numXl" testID="epoch-countdown">
                {clock ? fmtCountdown(clock.msLeft) : '--:--'}
              </Txt>
            </View>
            <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: colors.goldSoft, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="clock" size={22} color={colors.gold} />
            </View>
          </View>
          <Bar progress={clock?.progress ?? 0} />
          {backend.demo && info ? (
            <Txt v="small" color={colors.textDim}>
              {t('rewards.demoDay', { m: Math.round((info.params.epochLengthBlocks * info.params.blockTimeMs) / 60000) })}
            </Txt>
          ) : null}
        </LinearGradient>

        {/* My day */}
        <Card glow style={{ gap: space.sm }}>
          <Txt v="label">{t('rewards.myPoints')}</Txt>
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
            <Txt v="numXl" color={colors.gold} testID="my-points">
              {day ? fmtInt(day.my.points) : '—'}
            </Txt>
            <Txt v="bodyStrong" color={colors.textDim} style={{ marginBottom: 6 }}>
              {t('points')}
            </Txt>
          </View>
          {seniority && seniority.weightPercent < 100 ? (
            <Note icon="clock" tone="gold">
              {t('rewards.youngWeight', {
                pct: seniority.weightPercent,
                t: dur(seniority.blocksLeft * (info?.params.blockTimeMs ?? 1000)),
              })}
            </Note>
          ) : null}
          {day ? (
            <>
              <Txt v="h3">{t('rewards.estimate', { ste: fmtSte(day.my.estimate, 2) })}</Txt>
              <Txt v="small" color={colors.textDim}>
                {t('rewards.perPoint', { ste: perPoint !== null ? fmtSte(perPoint, 4) : '—' })}
              </Txt>
            </>
          ) : (
            <Txt v="small" color={colors.textDim}>
              {t('rewards.noEstimate')}
            </Txt>
          )}
          <View style={{ marginTop: space.sm, gap: 6 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Txt v="small">{t('profile.votesToday')}</Txt>
              <Txt v="num" style={{ fontSize: 13 }} color={colors.textDim}>
                {usedVotes} / {votesLimit}
              </Txt>
            </View>
            <Bar progress={usedVotes / votesLimit} color={colors.like} />
          </View>
        </Card>

        {/* Pot */}
        {day ? (
          <Card style={{ gap: space.md }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Txt v="label">{t('rewards.pot')}</Txt>
                <Txt v="small" color={colors.textMute}>
                  {t('rewards.potSub')}
                </Txt>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Txt v="numLg">{fmtSte(day.pot, 0)}</Txt>
                <Txt v="label" color={colors.gold}>
                  STE
                </Txt>
              </View>
            </View>
            <View style={{ flexDirection: 'row', height: 10, borderRadius: 5, overflow: 'hidden', gap: 2 }}>
              {(['scrollers', 'creators', 'validators'] as const).map((g) => (
                <View key={g} style={{ flex: day[g].percent, backgroundColor: GROUP_COLOR[g] }} />
              ))}
            </View>
            {(['scrollers', 'creators', 'validators'] as const).map((g) => (
              <View key={g} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: GROUP_COLOR[g] + '22', alignItems: 'center', justifyContent: 'center' }}>
                  <Icon name={GROUP_ICON[g]} size={15} color={GROUP_COLOR[g]} />
                </View>
                <View style={{ flex: 1 }}>
                  <Txt v="bodyStrong">
                    {t(('rewards.' + g) as MessageKey)} · {day[g].percent}%
                  </Txt>
                  <Txt v="small" color={colors.textMute}>
                    {fmtInt(day[g].weightedPoints / 100)} {t('pointsShort')} · 1 {t('pointsShort')} ≈ {day[g].perPoint !== null ? fmtSte(day[g].perPoint!, 4) : '—'} STE
                  </Txt>
                </View>
                <Txt v="num">{fmtSte(day[g].share, 0)}</Txt>
              </View>
            ))}
          </Card>
        ) : null}

        {/* Points table */}
        <SectionTitle>{t('rewards.table')}</SectionTitle>
        <Card style={{ paddingVertical: space.sm }}>
          {table.map((r, i) => (
            <View
              key={r.key}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                paddingVertical: 11,
                gap: 10,
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: colors.lineSoft,
              }}
            >
              <View style={{ width: 4, height: 22, borderRadius: 2, backgroundColor: GROUP_COLOR[r.group] }} />
              <Txt v="body" style={{ flex: 1 }} color={colors.textDim}>
                {t(r.key as MessageKey)}
              </Txt>
              <Txt v="num" color={r.points >= 100 ? colors.gold : colors.text}>
                +{fmtInt(r.points)}
              </Txt>
            </View>
          ))}
        </Card>
        <Note icon="info">{t('rewards.limits', { votes: votesLimit })}</Note>

        {/* Vesting */}
        <SectionTitle>{t('rewards.vesting')}</SectionTitle>
        {vesting.length === 0 ? (
          <Note icon="lock">{t('rewards.noVesting')}</Note>
        ) : (
          <Card style={{ paddingVertical: space.sm }}>
            {vesting.map((v, i) => (
              <View
                key={v.unlockHeight}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderTopWidth: i === 0 ? 0 : 1, borderTopColor: colors.lineSoft }}
              >
                <Icon name="lock" size={16} color={colors.textDim} />
                <View style={{ flex: 1 }}>
                  <Txt v="body">{t('rewards.unlocksIn', { t: dur(v.etaMs) })}</Txt>
                  <Txt v="small" color={colors.textMute}>
                    {t('tx.block', { h: v.unlockHeight })}
                  </Txt>
                </View>
                <Txt v="num">{fmtSte(v.amount, 4)} STE</Txt>
              </View>
            ))}
          </Card>
        )}

        {/* History */}
        <SectionTitle>{t('rewards.history')}</SectionTitle>
        {byEpoch.length === 0 ? (
          <Note icon="trophy">{history === null ? t('loading') : t('rewards.noHistory')}</Note>
        ) : (
          byEpoch.map(([ep, g]) => (
            <Card key={ep} style={{ gap: 6 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Txt v="bodyStrong">{t('rewards.epoch', { n: ep + 1 })}</Txt>
                <Txt v="num" color={colors.gold}>
                  +{fmtSte(g.total, 4)} STE
                </Txt>
              </View>
              {[...g.kinds.entries()].map(([k, a]) => (
                <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Txt v="small">{t(('rewards.kind.' + k) as MessageKey)}</Txt>
                  <Txt v="small" color={colors.textDim}>
                    {fmtSte(a, 4)}
                  </Txt>
                </View>
              ))}
              {g.locked > 0n ? (
                <Txt v="small" color={colors.textMute}>
                  {t('rewards.vested')}: {fmtSte(g.locked, 4)} STE
                </Txt>
              ) : null}
            </Card>
          ))
        )}
        {info ? (
          <Txt v="small" center color={colors.textMute} style={{ marginTop: space.md }}>
            {t('rewards.mined', { ste: fmtSte(info.totalSupply, 0) })}
          </Txt>
        ) : null}
      </View>
    </Screen>
  );
}
