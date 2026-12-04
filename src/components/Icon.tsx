import { SymbolView, type SFSymbol, type SymbolViewProps } from 'expo-symbols';
import type { ColorValue } from 'react-native';

/** SF Symbols on iOS with Material Symbols equivalents on Android. */
const ANDROID: Partial<Record<string, string>> = {
  'iphone': 'smartphone',
  'cloud': 'cloud',
  'cloud.fill': 'cloud',
  'desktopcomputer': 'computer',
  'bubble.left.and.bubble.right': 'forum',
  'bubble.left.and.bubble.right.fill': 'forum',
  'cpu': 'memory',
  'cpu.fill': 'memory',
  'chart.bar': 'bar_chart',
  'chart.bar.fill': 'bar_chart',
  'gearshape': 'settings',
  'gearshape.fill': 'settings',
  'chevron.right': 'chevron_right',
  'chevron.down': 'expand_more',
  'arrow.up': 'arrow_upward',
  'stop.fill': 'stop',
  'square.and.pencil': 'edit_square',
  'magnifyingglass': 'search',
  'lock.fill': 'lock',
  'lock.shield': 'shield_lock',
  'key.fill': 'key',
  'checkmark': 'check',
  'checkmark.circle.fill': 'check_circle',
  'xmark.circle.fill': 'cancel',
  'exclamationmark.triangle.fill': 'warning',
  'arrow.down.circle': 'download',
  'pause.circle': 'pause_circle',
  'play.circle': 'play_circle',
  'trash': 'delete',
  'wifi.slash': 'wifi_off',
  'thermometer.medium': 'thermostat',
  'arrow.clockwise': 'refresh',
  'sparkles': 'auto_awesome',
  'plus': 'add',
  'info.circle': 'info',
  'brain': 'psychology',
  'bolt.fill': 'bolt',
  'dollarsign.circle': 'paid',
  'slider.horizontal.3': 'tune',
  'waveform.path.ecg': 'monitor_heart',
  'hand.raised.fill': 'back_hand',
};

/**
 * Decorative by default: hidden from VoiceOver and TalkBack, so a labelled control isn't read as
 * "refresh, Retry" and a chevron row doesn't end in "Forward". Pass `accessibilityLabel` when the
 * icon alone carries meaning.
 */
export function Icon({
  name,
  size = 20,
  color,
  style,
  accessibilityLabel,
}: {
  name: SFSymbol;
  size?: number;
  color: ColorValue;
  /** Typed from SymbolView itself: RN 0.88-rc's public ViewStyle and ViewProps['style'] disagree on `position`. */
  style?: SymbolViewProps['style'];
  accessibilityLabel?: string;
}) {
  const hidden = !accessibilityLabel;
  return (
    <SymbolView
      name={{ ios: name, android: (ANDROID[name] ?? 'circle') as never }}
      size={size}
      tintColor={color}
      style={[{ width: size, height: size }, style]}
      resizeMode="scaleAspectFit"
      accessible={!hidden}
      accessibilityRole={hidden ? undefined : 'image'}
      accessibilityLabel={accessibilityLabel}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'yes'}
    />
  );
}
