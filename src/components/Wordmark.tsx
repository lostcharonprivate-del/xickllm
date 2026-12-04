import { Text, type StyleProp, type TextStyle } from 'react-native';

import { APP_NAME } from '@/config/brand';
import { fonts, useTheme, type Palette } from '@/theme';

/**
 * The brand wordmark: condensed, heavy capitals (Anton). For standalone brand moments — launch,
 * onboarding, lock screen, Pro, About — not for the name inside running text.
 */
export function Wordmark({
  size = 48,
  color = 'text',
  style,
}: {
  size?: number;
  color?: keyof Palette;
  style?: StyleProp<TextStyle>;
}) {
  const { c } = useTheme();
  return (
    <Text
      accessibilityRole="header"
      accessibilityLabel={APP_NAME}
      // A logo keeps its proportions; Dynamic Type applies to the text around it.
      allowFontScaling={false}
      // Never wraps: on a narrow screen it shrinks a little instead.
      numberOfLines={1}
      adjustsFontSizeToFit
      minimumFontScale={0.7}
      style={[
        {
          fontFamily: fonts.display,
          fontSize: size,
          lineHeight: Math.round(size * 1.15),
          letterSpacing: size * 0.01,
          color: c[color],
          includeFontPadding: false,
        },
        style,
      ]}
    >
      {APP_NAME.toUpperCase()}
    </Text>
  );
}
