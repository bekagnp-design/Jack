// Stroke icons drawn with react-native-svg (24x24 grid, Feather-style geometry; Feather is MIT licensed).
import Svg, { Circle, Line, Path, Polyline, Rect } from 'react-native-svg';
import { colors } from '@/theme';

export type IconName =
  | 'feed'
  | 'trophy'
  | 'plus'
  | 'wallet'
  | 'user'
  | 'send'
  | 'receive'
  | 'copy'
  | 'settings'
  | 'shield'
  | 'flag'
  | 'check'
  | 'x'
  | 'back'
  | 'chevron'
  | 'heart'
  | 'down'
  | 'clock'
  | 'lock'
  | 'key'
  | 'phone'
  | 'image'
  | 'type'
  | 'info'
  | 'zap'
  | 'scale'
  | 'globe'
  | 'eye'
  | 'fingerprint'
  | 'layers'
  | 'up'
  | 'bookmark'
  | 'share'
  | 'grid'
  | 'play'
  | 'pause'
  | 'volume'
  | 'volumeOff'
  | 'video'
  | 'camera'
  | 'refresh';

/** `filled` paints the closed shapes (heart, thumbs-down, bookmark) with the stroke color: the "on" state. */
export function Icon({ name, size = 22, color = colors.text, stroke = 2, filled = false }: { name: IconName; size?: number; color?: string; stroke?: number; filled?: boolean }) {
  const p = { stroke: color, strokeWidth: stroke, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const, fill: 'none' };
  const f = filled ? { ...p, fill: color } : p;
  let body: React.ReactNode;
  switch (name) {
    case 'feed':
      body = (
        <>
          <Rect x="4" y="3" width="16" height="18" rx="3" {...p} />
          <Line x1="8" y1="8" x2="16" y2="8" {...p} />
          <Line x1="8" y1="12" x2="14" y2="12" {...p} />
        </>
      );
      break;
    case 'trophy':
      body = (
        <>
          <Path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0V4z" {...p} />
          <Path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3" {...p} />
        </>
      );
      break;
    case 'plus':
      body = (
        <>
          <Line x1="12" y1="5" x2="12" y2="19" {...p} />
          <Line x1="5" y1="12" x2="19" y2="12" {...p} />
        </>
      );
      break;
    case 'wallet':
      body = (
        <>
          <Rect x="3" y="6" width="18" height="14" rx="3" {...p} />
          <Path d="M16 13h2M3 9h18M7 6V5a2 2 0 0 1 2-2h8" {...p} />
        </>
      );
      break;
    case 'user':
      body = (
        <>
          <Circle cx="12" cy="8" r="4" {...p} />
          <Path d="M4 21a8 8 0 0 1 16 0" {...p} />
        </>
      );
      break;
    case 'send':
      body = (
        <>
          <Line x1="7" y1="17" x2="17" y2="7" {...p} />
          <Polyline points="8 7 17 7 17 16" {...p} />
        </>
      );
      break;
    case 'receive':
      body = (
        <>
          <Line x1="17" y1="7" x2="7" y2="17" {...p} />
          <Polyline points="16 17 7 17 7 8" {...p} />
        </>
      );
      break;
    case 'up':
      body = (
        <>
          <Line x1="12" y1="19" x2="12" y2="5" {...p} />
          <Polyline points="5 12 12 5 19 12" {...p} />
        </>
      );
      break;
    case 'copy':
      body = (
        <>
          <Rect x="9" y="9" width="12" height="12" rx="2" {...p} />
          <Path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1" {...p} />
        </>
      );
      break;
    case 'settings':
      body = (
        <>
          <Circle cx="12" cy="12" r="3" {...p} />
          <Path
            d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
            {...p}
          />
        </>
      );
      break;
    case 'shield':
      body = <Path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" {...p} />;
      break;
    case 'flag':
      body = (
        <>
          <Path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z" {...p} />
          <Line x1="4" y1="22" x2="4" y2="15" {...p} />
        </>
      );
      break;
    case 'check':
      body = <Polyline points="20 6 9 17 4 12" {...p} />;
      break;
    case 'x':
      body = (
        <>
          <Line x1="18" y1="6" x2="6" y2="18" {...p} />
          <Line x1="6" y1="6" x2="18" y2="18" {...p} />
        </>
      );
      break;
    case 'back':
      body = <Polyline points="15 18 9 12 15 6" {...p} />;
      break;
    case 'chevron':
      body = <Polyline points="9 18 15 12 9 6" {...p} />;
      break;
    case 'heart':
      body = <Path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z" {...f} />;
      break;
    case 'down':
      body = (
        <>
          <Path d="M10 15v4a3 3 0 0 0 3 3l4-9V2H5.7a2 2 0 0 0-2 1.7l-1.4 9a2 2 0 0 0 2 2.3z" {...f} />
          <Path d="M17 2h2.7A2.3 2.3 0 0 1 22 4v7a2.3 2.3 0 0 1-2.3 2H17" {...f} />
        </>
      );
      break;
    case 'bookmark':
      body = <Path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" {...f} />;
      break;
    case 'share':
      body = (
        <>
          <Path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7" {...p} />
          <Polyline points="16 6 12 2 8 6" {...p} />
          <Line x1="12" y1="2" x2="12" y2="15" {...p} />
        </>
      );
      break;
    case 'grid':
      body = (
        <>
          <Rect x="3" y="3" width="7" height="7" rx="1.5" {...p} />
          <Rect x="14" y="3" width="7" height="7" rx="1.5" {...p} />
          <Rect x="3" y="14" width="7" height="7" rx="1.5" {...p} />
          <Rect x="14" y="14" width="7" height="7" rx="1.5" {...p} />
        </>
      );
      break;
    case 'clock':
      body = (
        <>
          <Circle cx="12" cy="12" r="9" {...p} />
          <Polyline points="12 7 12 12 15 14" {...p} />
        </>
      );
      break;
    case 'lock':
      body = (
        <>
          <Rect x="4" y="11" width="16" height="10" rx="2" {...p} />
          <Path d="M8 11V7a4 4 0 0 1 8 0v4" {...p} />
        </>
      );
      break;
    case 'key':
      body = (
        <>
          <Circle cx="7.5" cy="15.5" r="4.5" {...p} />
          <Path d="M10.7 12.3 21 2M17 6l3 3M15 8l2 2" {...p} />
        </>
      );
      break;
    case 'phone':
      body = (
        <>
          <Rect x="6" y="2" width="12" height="20" rx="3" {...p} />
          <Line x1="11" y1="18" x2="13" y2="18" {...p} />
        </>
      );
      break;
    case 'image':
      body = (
        <>
          <Rect x="3" y="3" width="18" height="18" rx="3" {...p} />
          <Circle cx="8.5" cy="8.5" r="1.5" {...p} />
          <Polyline points="21 15 16 10 5 21" {...p} />
        </>
      );
      break;
    case 'type':
      body = (
        <>
          <Polyline points="4 7 4 4 20 4 20 7" {...p} />
          <Line x1="9" y1="20" x2="15" y2="20" {...p} />
          <Line x1="12" y1="4" x2="12" y2="20" {...p} />
        </>
      );
      break;
    case 'info':
      body = (
        <>
          <Circle cx="12" cy="12" r="9" {...p} />
          <Line x1="12" y1="16" x2="12" y2="11" {...p} />
          <Line x1="12" y1="8" x2="12.01" y2="8" {...p} />
        </>
      );
      break;
    case 'zap':
      body = <Path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z" {...p} />;
      break;
    case 'scale':
      body = <Path d="M12 3v18M7 21h10M5 7h14M5 7l-3 7a3 3 0 0 0 6 0L5 7zM19 7l-3 7a3 3 0 0 0 6 0l-3-7z" {...p} />;
      break;
    case 'globe':
      body = (
        <>
          <Circle cx="12" cy="12" r="9" {...p} />
          <Path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" {...p} />
        </>
      );
      break;
    case 'eye':
      body = (
        <>
          <Path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" {...p} />
          <Circle cx="12" cy="12" r="3" {...p} />
        </>
      );
      break;
    case 'fingerprint':
      body = (
        <Path
          d="M12 11v3a8 8 0 0 1-1.5 4.7M8.5 8.6A4 4 0 0 1 16 11v1.5M7 12v1a12 12 0 0 1-.9 4.5M17.3 16a16 16 0 0 0 .7-4.5V11a6 6 0 0 0-10.4-4M4.2 15.5A12 12 0 0 0 5 11a7 7 0 0 1 1.3-4.1M14 15.2a10 10 0 0 1-1 4.3"
          {...p}
        />
      );
      break;
    case 'play':
      body = <Path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.4-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z" {...f} />;
      break;
    case 'pause':
      body = (
        <>
          <Rect x="6" y="4" width="4" height="16" rx="1" {...f} />
          <Rect x="14" y="4" width="4" height="16" rx="1" {...f} />
        </>
      );
      break;
    case 'volume':
      body = (
        <>
          <Path d="M11 5 6 9H2v6h4l5 4V5z" {...f} />
          <Path d="M15.5 8.5a5 5 0 0 1 0 7M18.6 5.4a9.5 9.5 0 0 1 0 13.2" {...p} />
        </>
      );
      break;
    case 'volumeOff':
      body = (
        <>
          <Path d="M11 5 6 9H2v6h4l5 4V5z" {...f} />
          <Line x1="22" y1="9" x2="16" y2="15" {...p} />
          <Line x1="16" y1="9" x2="22" y2="15" {...p} />
        </>
      );
      break;
    case 'video':
      body = (
        <>
          <Rect x="2" y="6" width="14" height="12" rx="2.5" {...p} />
          <Path d="m16 10.5 6-3.5v10l-6-3.5z" {...p} />
        </>
      );
      break;
    case 'camera':
      body = (
        <>
          <Path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" {...p} />
          <Circle cx="12" cy="13" r="4" {...p} />
        </>
      );
      break;
    case 'refresh':
      body = (
        <>
          <Polyline points="23 4 23 10 17 10" {...p} />
          <Path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10" {...p} />
        </>
      );
      break;
    case 'layers':
      body = (
        <>
          <Polyline points="12 2 2 7 12 12 22 7 12 2" {...p} />
          <Polyline points="2 17 12 22 22 17" {...p} />
          <Polyline points="2 12 12 17 22 12" {...p} />
        </>
      );
      break;
  }
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      {body}
    </Svg>
  );
}
