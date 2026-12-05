// Visual system of the approved mockup: black, gold accent, orange like, blue dislike.
export const colors = {
  bg: '#0E0F13',
  bgElevated: '#15171D',
  card: '#1A1D24',
  cardHi: '#22262F',
  line: '#2A2E38',
  lineSoft: '#1F232B',
  text: '#F4F2EC',
  textDim: '#A3A7B3',
  textMute: '#6B7080',
  gold: '#FFC83D',
  goldDeep: '#E0A512',
  goldSoft: 'rgba(255,200,61,0.14)',
  like: '#FF8A1F',
  likeSoft: 'rgba(255,138,31,0.16)',
  dislike: '#6FA4FF',
  dislikeSoft: 'rgba(111,164,255,0.16)',
  ok: '#3DDC97',
  okSoft: 'rgba(61,220,151,0.14)',
  danger: '#FF5A6A',
  dangerSoft: 'rgba(255,90,106,0.14)',
  overlay: 'rgba(8,9,12,0.72)',
} as const;

/** Font families (loaded in app/_layout.tsx). Georgian text uses Noto Sans Georgian; numbers/Latin display Space Grotesk. */
export const fonts = {
  ka: 'NotoSansGeorgian_400Regular',
  kaMedium: 'NotoSansGeorgian_500Medium',
  kaBold: 'NotoSansGeorgian_700Bold',
  kaBlack: 'NotoSansGeorgian_800ExtraBold',
  display: 'SpaceGrotesk_500Medium',
  displayBold: 'SpaceGrotesk_700Bold',
} as const;

export const radius = { sm: 10, md: 14, lg: 20, xl: 28, pill: 999 } as const;
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Max content width on web/tablets so the phone layout stays phone-shaped. */
export const MAX_WIDTH = 480;
