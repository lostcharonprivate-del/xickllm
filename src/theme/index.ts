import { Platform, useColorScheme } from 'react-native';

export interface Palette {
  bg: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  textSecondary: string;
  textTertiary: string;
  separator: string;
  accent: string;
  onAccent: string;
  /** On-device work: private, free. */
  local: string;
  /** Cloud providers: leaves the device, may cost money. */
  cloud: string;
  /** Your own computer on the local network. */
  lan: string;
  warning: string;
  danger: string;
  success: string;
  userBubble: string;
  onUserBubble: string;
  code: string;
}

const light: Palette = {
  bg: '#F2F2F7',
  surface: '#FFFFFF',
  surfaceAlt: '#EDEDF2',
  text: '#0B0B0F',
  textSecondary: '#5F5F68',
  textTertiary: '#8E8E96',
  separator: 'rgba(60,60,67,0.16)',
  accent: '#3355E0',
  onAccent: '#FFFFFF',
  local: '#15803D',
  cloud: '#2563EB',
  lan: '#7C3AED',
  warning: '#B45309',
  danger: '#DC2626',
  success: '#15803D',
  userBubble: '#3355E0',
  onUserBubble: '#FFFFFF',
  code: '#F4F4F7',
};

const dark: Palette = {
  bg: '#000000',
  surface: '#1C1C1E',
  surfaceAlt: '#2C2C2E',
  text: '#F5F5F7',
  textSecondary: '#A6A6AE',
  textTertiary: '#77777F',
  separator: 'rgba(84,84,88,0.55)',
  accent: '#7D93FF',
  onAccent: '#0B0B0F',
  local: '#4ADE80',
  cloud: '#60A5FA',
  lan: '#C4B5FD',
  warning: '#FBBF24',
  danger: '#F87171',
  success: '#4ADE80',
  userBubble: '#3A4FC7',
  onUserBubble: '#FFFFFF',
  code: '#141416',
};

export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

/** Anton: condensed heavy display face, embedded by the expo-font config plugin. Wordmark only. */
export const fonts = { display: 'Anton' } as const;
export const radius = { sm: 8, md: 12, lg: 18, pill: 999 } as const;

export const type = {
  largeTitle: { fontSize: 32, lineHeight: 38, fontWeight: '700' as const, letterSpacing: 0.2 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: '700' as const },
  headline: { fontSize: 17, lineHeight: 22, fontWeight: '600' as const },
  body: { fontSize: 17, lineHeight: 23 },
  callout: { fontSize: 15, lineHeight: 20 },
  footnote: { fontSize: 13, lineHeight: 18 },
  caption: { fontSize: 12, lineHeight: 16 },
  mono: { fontSize: 14, lineHeight: 20, fontFamily: 'Menlo' },
};

/**
 * Header options for the tab stacks' large titles. From iOS 26 the bar is Liquid Glass with its own
 * scroll-edge effect, and a blur background on top of it hides the large title, so the blur is only
 * used on earlier versions.
 */
export const largeTitleHeader =
  Platform.OS === 'ios' && parseInt(String(Platform.Version), 10) >= 26
    ? ({ headerLargeTitleEnabled: true } as const)
    : ({ headerLargeTitleEnabled: true, headerTransparent: true, headerBlurEffect: 'systemMaterial' } as const);

export function useTheme() {
  const scheme = useColorScheme();
  const c = scheme === 'dark' ? dark : light;
  return { c, dark: scheme === 'dark' };
}
