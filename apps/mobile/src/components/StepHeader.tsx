import { View } from 'react-native';
import { colors, space } from '@/theme';
import { Header, Txt } from './ui';

/** Onboarding step header: back button, progress bar, step label, title, subtitle. */
export function StepHeader({ step, of = 4, label, title, subtitle }: { step: number; of?: number; label: string; title: string; subtitle?: string }) {
  return (
    <View>
      <Header back right={<Txt v="label" numberOfLines={1} style={{ paddingRight: 8 }}>{label}</Txt>} />
      <View style={{ flexDirection: 'row', gap: 6, paddingHorizontal: space.lg, marginTop: 2, maxWidth: 480, width: '100%', alignSelf: 'center' }}>
        {Array.from({ length: of }, (_, i) => (
          <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i < step ? colors.gold : colors.line }} />
        ))}
      </View>
      <View style={{ paddingHorizontal: space.lg, marginTop: space.xl, gap: space.sm, maxWidth: 480, width: '100%', alignSelf: 'center' }}>
        <Txt v="h1">{title}</Txt>
        {subtitle ? (
          <Txt v="body" color={colors.textDim}>
            {subtitle}
          </Txt>
        ) : null}
      </View>
    </View>
  );
}
