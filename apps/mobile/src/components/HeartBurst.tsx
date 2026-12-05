// Big heart that pops where the post was double-tapped.
import { useEffect } from 'react';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSequence, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { colors } from '@/theme';
import { Icon } from './Icon';

const SIZE = 120;

export function HeartBurst({ id, x, y, onDone }: { id: number; x: number; y: number; onDone: (id: number) => void }) {
  const s = useSharedValue(0.3);
  const o = useSharedValue(0);
  const dy = useSharedValue(0);
  // a little tilt, alternating, like a hand-drawn stamp
  const tilt = id % 2 === 0 ? -12 : 12;
  useEffect(() => {
    o.value = withSequence(withTiming(1, { duration: 90 }), withTiming(1, { duration: 420 }), withTiming(0, { duration: 260 }));
    s.value = withSequence(withTiming(1.15, { duration: 180, easing: Easing.out(Easing.back(3)) }), withTiming(1, { duration: 120 }), withTiming(1.25, { duration: 460 }));
    dy.value = withSequence(withTiming(0, { duration: 420 }), withTiming(-70, { duration: 340, easing: Easing.in(Easing.cubic) }, () => scheduleOnRN(onDone, id)));
  }, [id, o, s, dy, onDone]);
  const st = useAnimatedStyle(() => ({ opacity: o.value, transform: [{ translateY: dy.value }, { scale: s.value }, { rotate: `${tilt}deg` }] }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        { position: 'absolute', left: x - SIZE / 2, top: y - SIZE / 2, width: SIZE, height: SIZE, alignItems: 'center', justifyContent: 'center' },
        st,
      ]}
    >
      <Icon name="heart" size={SIZE} color={colors.like} filled stroke={1.2} />
    </Animated.View>
  );
}
