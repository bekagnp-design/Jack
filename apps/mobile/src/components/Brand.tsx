import { Pressable, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { useChain } from '@/state/chain';
import { useSettings } from '@/state/settings';
import { colors, radius } from '@/theme';
import { Txt } from './ui';

/** App mark: two stacked cards, the front one swiping right, in gold. */
export function Logo({ size = 64 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Defs>
        <LinearGradient id="g" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#FFE08A" />
          <Stop offset="0.55" stopColor="#FFC83D" />
          <Stop offset="1" stopColor="#E0A512" />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="64" height="64" rx="18" fill="#17181E" />
      <Rect x="14" y="13" width="26" height="36" rx="6" fill="#2A2D36" transform="rotate(-10 27 31)" />
      <Rect x="22" y="14" width="26" height="36" rx="6" fill="url(#g)" transform="rotate(10 35 32)" />
      <Path d="M30 34l5 5 9-11" stroke="#16130A" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round" fill="none" transform="rotate(10 35 32)" />
    </Svg>
  );
}

export function LangToggle() {
  const { settings, update } = useSettings();
  return (
    <View style={{ flexDirection: 'row', backgroundColor: colors.bgElevated, borderRadius: radius.pill, padding: 3, borderWidth: 1, borderColor: colors.lineSoft }}>
      {(['ka', 'en'] as const).map((l) => {
        const on = settings.lang === l;
        return (
          <Pressable
            key={l}
            onPress={() => update({ lang: l })}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={{ paddingHorizontal: 12, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: on ? colors.gold : 'transparent' }}
          >
            <Txt v="label" color={on ? '#16130A' : colors.textDim} style={{ fontSize: 12 }}>
              {l === 'ka' ? 'ქარ' : 'EN'}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

/** "TESTNET · DEMO" badge. */
export function NetBadge() {
  const { backend } = useChain();
  const { t } = useSettings();
  return (
    <View style={{ flexDirection: 'row', gap: 6 }}>
      <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, borderWidth: 1, borderColor: 'rgba(255,200,61,0.4)' }}>
        <Txt v="label" color={colors.gold} style={{ fontSize: 10.5, letterSpacing: 1 }}>
          {t('testnetBadge')}
        </Txt>
      </View>
      {backend.mode === 'demo' ? (
        <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: radius.pill, backgroundColor: colors.dislikeSoft }}>
          <Txt v="label" color={colors.dislike} style={{ fontSize: 10.5, letterSpacing: 1 }}>
            {t('demoBadge')}
          </Txt>
        </View>
      ) : null}
    </View>
  );
}
