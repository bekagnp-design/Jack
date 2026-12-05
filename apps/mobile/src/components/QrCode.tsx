// QR code drawn as one SVG path (works on native and web).
import { useMemo } from 'react';
import Svg, { Path, Rect } from 'react-native-svg';
import { qrPath } from '@/lib/qr';

export function QrCode({ value, size = 240, fg = '#0E0F13', bg = '#FFFFFF' }: { value: string; size?: number; fg?: string; bg?: string }) {
  const { size: n, d } = useMemo(() => qrPath(value), [value]);
  const quiet = 2;
  const vb = n + quiet * 2;
  return (
    <Svg width={size} height={size} viewBox={`${-quiet} ${-quiet} ${vb} ${vb}`}>
      <Rect x={-quiet} y={-quiet} width={vb} height={vb} fill={bg} />
      <Path d={d} fill={fg} />
    </Svg>
  );
}
