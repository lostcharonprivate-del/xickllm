import type { ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { space, useTheme } from '@/theme';

import { T } from './ui';

export function OnboardingFrame({
  step,
  hero,
  title,
  subtitle,
  children,
  footer,
}: {
  step: number;
  /** Shown above the title (the wordmark on the first step). */
  hero?: ReactNode;
  title: string;
  subtitle: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  const { c } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: c.bg, paddingTop: insets.top }}>
      <ScrollView contentContainerStyle={{ padding: space.xl, paddingBottom: space.xxl }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: 'row', gap: 6, marginBottom: space.xl }} accessible accessibilityLabel={`Step ${step} of 3`}>
          {[1, 2, 3].map((i) => (
            <View key={i} style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= step ? c.accent : c.surfaceAlt }} />
          ))}
        </View>
        {hero}
        <T variant="largeTitle">{title}</T>
        <T color="textSecondary" style={{ marginTop: space.sm }}>
          {subtitle}
        </T>
        <View style={{ marginTop: space.xl }}>{children}</View>
      </ScrollView>
      <View style={{ paddingHorizontal: space.xl, paddingBottom: insets.bottom + space.md, paddingTop: space.sm, gap: space.sm }}>{footer}</View>
    </View>
  );
}
