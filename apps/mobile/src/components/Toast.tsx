import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, radius } from '@/theme';
import { Icon } from './Icon';
import { Txt } from './ui';

type Tone = 'ok' | 'error' | 'info';
interface ToastMsg {
  id: number;
  text: string;
  tone: Tone;
}

const listeners = new Set<(m: ToastMsg) => void>();
let seq = 0;

export function toast(text: string, tone: Tone = 'info'): void {
  const m = { id: ++seq, text, tone };
  for (const l of listeners) l(m);
}

export function ToastHost() {
  const insets = useSafeAreaInsets();
  const [msg, setMsg] = useState<ToastMsg | null>(null);
  useEffect(() => {
    const l = (m: ToastMsg) => setMsg(m);
    listeners.add(l);
    return () => {
      listeners.delete(l);
    };
  }, []);
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(() => setMsg((cur) => (cur?.id === msg.id ? null : cur)), 2600);
    return () => clearTimeout(t);
  }, [msg]);
  if (!msg) return null;
  const c = msg.tone === 'ok' ? colors.ok : msg.tone === 'error' ? colors.danger : colors.gold;
  return (
    <View
      pointerEvents="none"
      accessibilityLiveRegion={msg.tone === 'error' ? 'assertive' : 'polite'}
      role={msg.tone === 'error' ? 'alert' : 'status'}
      aria-live={msg.tone === 'error' ? 'assertive' : 'polite'}
      style={{ position: 'absolute', top: insets.top + 8, left: 0, right: 0, alignItems: 'center', zIndex: 1000 }}>
      <Animated.View
        key={msg.id}
        entering={FadeInUp.duration(220)}
        exiting={FadeOutUp.duration(200)}
        style={{
          maxWidth: 440,
          marginHorizontal: 16,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          backgroundColor: '#1E2129',
          borderRadius: radius.pill,
          paddingHorizontal: 16,
          paddingVertical: 10,
          borderWidth: 1,
          borderColor: colors.line,
          shadowColor: '#000',
          shadowOpacity: 0.4,
          shadowRadius: 16,
          shadowOffset: { width: 0, height: 6 },
        }}
      >
        <Icon name={msg.tone === 'error' ? 'x' : msg.tone === 'ok' ? 'check' : 'info'} size={16} color={c} stroke={2.6} />
        <Txt v="bodyStrong" style={{ fontSize: 14 }}>
          {msg.text}
        </Txt>
      </Animated.View>
    </View>
  );
}
