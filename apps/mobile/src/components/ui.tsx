// Design system primitives (black theme of the approved mockup).
import { router } from 'expo-router';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts, MAX_WIDTH, radius, space } from '@/theme';
import { useSettings } from '@/state/settings';
import { Icon, type IconName } from './Icon';

type Variant = 'hero' | 'h1' | 'h2' | 'h3' | 'body' | 'bodyStrong' | 'small' | 'label' | 'num' | 'numLg' | 'numXl' | 'mono';

const webFallback = Platform.OS === 'web' ? ', system-ui, -apple-system, Segoe UI, sans-serif' : '';

function familyFor(v: Variant, lang: 'ka' | 'en'): string {
  switch (v) {
    case 'hero':
    case 'h1':
      return (lang === 'ka' ? fonts.kaBlack : fonts.displayBold) + webFallback;
    case 'h2':
    case 'h3':
      return (lang === 'ka' ? fonts.kaBold : fonts.displayBold) + webFallback;
    case 'bodyStrong':
    case 'label':
      return fonts.kaMedium + webFallback;
    case 'num':
    case 'numLg':
    case 'numXl':
      return fonts.displayBold + webFallback;
    case 'mono':
      return Platform.OS === 'web' ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : Platform.OS === 'ios' ? 'Menlo' : 'monospace';
    default:
      return fonts.ka + webFallback;
  }
}

const sizes: Record<Variant, TextStyle> = {
  hero: { fontSize: 40, lineHeight: 46, letterSpacing: -0.5 },
  h1: { fontSize: 28, lineHeight: 34, letterSpacing: -0.3 },
  h2: { fontSize: 21, lineHeight: 28 },
  h3: { fontSize: 17, lineHeight: 23 },
  body: { fontSize: 15, lineHeight: 22 },
  bodyStrong: { fontSize: 15, lineHeight: 22 },
  small: { fontSize: 12.5, lineHeight: 17 },
  label: { fontSize: 12, lineHeight: 16, letterSpacing: 0.4 },
  num: { fontSize: 16, lineHeight: 20 },
  numLg: { fontSize: 26, lineHeight: 30, letterSpacing: -0.3 },
  numXl: { fontSize: 40, lineHeight: 44, letterSpacing: -1 },
  mono: { fontSize: 12.5, lineHeight: 18 },
};

export function Txt({
  v = 'body',
  color,
  style,
  children,
  numberOfLines,
  center,
  selectable,
  testID,
}: {
  testID?: string;
  v?: Variant;
  color?: string;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
  center?: boolean;
  selectable?: boolean;
}) {
  const { lang } = useSettings();
  const dim = v === 'small' || v === 'label';
  return (
    <Text
      testID={testID}
      numberOfLines={numberOfLines}
      selectable={selectable}
      style={[
        { fontFamily: familyFor(v, lang), color: color ?? (dim ? colors.textDim : colors.text) },
        sizes[v],
        v === 'label' && { textTransform: 'uppercase' },
        center && { textAlign: 'center' },
        style,
      ]}
    >
      {children}
    </Text>
  );
}

/** Phone-shaped content column with safe-area padding. */
export function Screen({
  children,
  scroll = true,
  padded = true,
  header,
  footer,
  style,
}: {
  children: ReactNode;
  scroll?: boolean;
  padded?: boolean;
  header?: ReactNode;
  footer?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const insets = useSafeAreaInsets();
  const inner = (
    <View style={[{ width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' }, padded && { paddingHorizontal: space.lg }, style]}>{children}</View>
  );
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: insets.top }}>
      {header}
      {scroll ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: space.xxl + insets.bottom }}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {inner}
        </ScrollView>
      ) : (
        <View style={{ flex: 1 }}>{inner}</View>
      )}
      {footer ? (
        <View style={{ width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center', paddingHorizontal: space.lg, paddingTop: space.sm, paddingBottom: Math.max(insets.bottom, space.lg), backgroundColor: colors.bg }}>
          {footer}
        </View>
      ) : null}
    </View>
  );
}

export function Header({ title, back = true, right, onBack }: { title?: string; back?: boolean; right?: ReactNode; onBack?: () => void }) {
  const { t } = useSettings();
  return (
    <View style={styles.header}>
      <View style={{ width: 44 }}>
        {back ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('a11y.back')}
            testID="header-back"
            hitSlop={12}
            onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/feed')))}
            style={styles.iconBtn}
          >
            <Icon name="back" size={22} />
          </Pressable>
        ) : null}
      </View>
      <Txt v="h3" numberOfLines={1} style={{ flex: 1, textAlign: 'center' }}>
        {title ?? ''}
      </Txt>
      <View style={{ minWidth: 44, alignItems: 'flex-end' }}>{right}</View>
    </View>
  );
}

type BtnKind = 'primary' | 'secondary' | 'ghost' | 'danger' | 'like' | 'dislike';

export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  loading,
  disabled,
  style,
  small,
  testID,
}: {
  title: string;
  onPress?: () => void;
  kind?: BtnKind;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  small?: boolean;
  testID?: string;
}) {
  const bg: Record<BtnKind, string> = {
    primary: colors.gold,
    secondary: colors.cardHi,
    ghost: 'transparent',
    danger: colors.dangerSoft,
    like: colors.like,
    dislike: colors.dislike,
  };
  const fg: Record<BtnKind, string> = {
    primary: '#16130A',
    secondary: colors.text,
    ghost: colors.gold,
    danger: colors.danger,
    like: '#1A0E02',
    dislike: '#06122A',
  };
  const off = disabled || loading;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [
        styles.btn,
        small && styles.btnSmall,
        { backgroundColor: bg[kind] },
        kind === 'secondary' && { borderWidth: 1, borderColor: colors.line },
        pressed && { opacity: 0.85, transform: [{ scale: 0.985 }] },
        off && { opacity: 0.45 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={fg[kind]} />
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {icon ? <Icon name={icon} size={small ? 16 : 19} color={fg[kind]} stroke={2.2} /> : null}
          <Txt v={small ? 'label' : 'bodyStrong'} color={fg[kind]} style={small ? { textTransform: 'none', fontSize: 13 } : { fontSize: 16 }}>
            {title}
          </Txt>
        </View>
      )}
    </Pressable>
  );
}

export function Card({ children, style, glow }: { children: ReactNode; style?: StyleProp<ViewStyle>; glow?: boolean }) {
  return <View style={[styles.card, glow && styles.cardGlow, style]}>{children}</View>;
}

export function Pill({ children, color = colors.gold, bg = colors.goldSoft, style }: { children: ReactNode; color?: string; bg?: string; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.pill, { backgroundColor: bg }, style]}>
      {typeof children === 'string' ? (
        <Txt v="label" color={color} style={{ letterSpacing: 0.6 }}>
          {children}
        </Txt>
      ) : (
        children
      )}
    </View>
  );
}

export function Input(props: TextInputProps & { label?: string; error?: string | null; mono?: boolean }) {
  const { label, error, mono, style, ...rest } = props;
  return (
    <View style={{ gap: 6 }}>
      {label ? <Txt v="label">{label}</Txt> : null}
      <TextInput
        placeholderTextColor={colors.textMute}
        selectionColor={colors.gold}
        {...rest}
        style={[
          styles.input,
          mono && { fontFamily: familyFor('mono', 'en'), fontSize: 14 },
          !!error && { borderColor: colors.danger },
          Platform.OS === 'web' && ({ outlineStyle: 'none' } as object),
          style,
        ]}
      />
      {error ? (
        <Txt v="small" color={colors.danger}>
          {error}
        </Txt>
      ) : null}
    </View>
  );
}

export function Row({ label, value, valueColor, icon }: { label: string; value: ReactNode; valueColor?: string; icon?: IconName }) {
  return (
    <View style={styles.row}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 }}>
        {icon ? <Icon name={icon} size={16} color={colors.textDim} /> : null}
        <Txt v="body" color={colors.textDim} style={{ flexShrink: 1 }}>
          {label}
        </Txt>
      </View>
      {typeof value === 'string' || typeof value === 'number' ? (
        <Txt v="num" color={valueColor ?? colors.text} style={{ marginLeft: 12 }}>
          {value}
        </Txt>
      ) : (
        value
      )}
    </View>
  );
}

export function Segmented<K extends string>({
  options,
  value,
  onChange,
  role = 'button',
}: {
  options: { key: K; label: string; testID?: string }[];
  value: K;
  onChange: (k: K) => void;
  /** 'tab' when the segments switch between panels */
  role?: 'button' | 'tab';
}) {
  // three or more labels on a small phone (320-px wide): smaller type, and a label may take two lines
  const narrow = useWindowDimensions().width / options.length < 120;
  return (
    <View style={styles.segment} accessibilityRole={role === 'tab' ? 'tablist' : undefined}>
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            testID={o.testID}
            onPress={() => onChange(o.key)}
            style={[styles.segmentItem, on && styles.segmentOn]}
            accessibilityRole={role}
            accessibilityLabel={o.label}
            accessibilityState={{ selected: on }}
          >
            <Txt
              v="bodyStrong"
              color={on ? '#16130A' : colors.textDim}
              center
              style={narrow ? { fontSize: 12, lineHeight: 15 } : { fontSize: 14 }}
              numberOfLines={narrow ? 2 : 1}
            >
              {o.label}
            </Txt>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: space.xl, marginBottom: space.md }}>
      <Txt v="h3">{children}</Txt>
      {right}
    </View>
  );
}

export function Divider() {
  return <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: colors.line, marginVertical: space.sm }} />;
}

export function Note({ icon = 'info', children, tone = 'dim' }: { icon?: IconName; children: ReactNode; tone?: 'dim' | 'gold' | 'danger' | 'ok' }) {
  const c = { dim: colors.textDim, gold: colors.gold, danger: colors.danger, ok: colors.ok }[tone];
  const bg = { dim: colors.bgElevated, gold: colors.goldSoft, danger: colors.dangerSoft, ok: colors.okSoft }[tone];
  return (
    <View style={[styles.note, { backgroundColor: bg }]}>
      <Icon name={icon} size={17} color={c} />
      <Txt v="small" color={tone === 'dim' ? colors.textDim : c} style={{ flex: 1 }}>
        {children}
      </Txt>
    </View>
  );
}

export function Avatar({ hue = 45, label, size = 36 }: { hue?: number; label: string; size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: `hsl(${hue}, 55%, 42%)`,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 2,
        borderColor: 'rgba(255,255,255,0.18)',
      }}
    >
      <Txt v="bodyStrong" style={{ fontSize: size * 0.42, lineHeight: size * 0.6 }}>
        {[...label][0]?.toUpperCase() ?? '?'}
      </Txt>
    </View>
  );
}

export const styles = StyleSheet.create({
  header: { height: 52, flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, width: '100%', maxWidth: MAX_WIDTH, alignSelf: 'center' },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bgElevated },
  btn: { height: 54, borderRadius: radius.lg, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.xl },
  btnSmall: { height: 38, borderRadius: radius.md, paddingHorizontal: space.md },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: space.lg, borderWidth: 1, borderColor: colors.lineSoft },
  cardGlow: { borderColor: 'rgba(255,200,61,0.35)', backgroundColor: '#1C1A14' },
  pill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, alignSelf: 'flex-start' },
  input: {
    height: 52,
    borderRadius: radius.md,
    backgroundColor: colors.bgElevated,
    borderWidth: 1,
    borderColor: colors.line,
    color: colors.text,
    paddingHorizontal: space.lg,
    fontFamily: fonts.ka,
    fontSize: 16,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10 },
  segment: { flexDirection: 'row', backgroundColor: colors.bgElevated, borderRadius: radius.md, padding: 4, borderWidth: 1, borderColor: colors.lineSoft },
  segmentItem: { flex: 1, height: 38, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 },
  segmentOn: { backgroundColor: colors.gold },
  note: { flexDirection: 'row', gap: 10, padding: space.md, borderRadius: radius.md, alignItems: 'flex-start' },
});
