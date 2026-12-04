import type { SFSymbol } from 'expo-symbols';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { Icon } from '@/components/Icon';
import { OnboardingFrame } from '@/components/OnboardingFrame';
import { Button, T } from '@/components/ui';
import { Wordmark } from '@/components/Wordmark';
import type { Priority } from '@/lib/routing/rules';
import { useSettings } from '@/stores/settings';
import { radius, space, useTheme } from '@/theme';

const OPTIONS: { value: Priority; icon: SFSymbol; title: string; body: string }[] = [
  {
    value: 'privacy',
    icon: 'lock.shield',
    title: 'Privacy',
    body: 'Answer on this device by default. Nothing leaves your phone unless you pick a cloud model.',
  },
  {
    value: 'quality',
    icon: 'sparkles',
    title: 'Quality',
    body: 'Use your best cloud model by default, and fall back to on-device when you’re offline.',
  },
  {
    value: 'cost',
    icon: 'dollarsign.circle',
    title: 'Cost',
    body: 'Use the free on-device model by default and only spend API credit when you choose to.',
  },
];

export default function PriorityStep() {
  const { c } = useTheme();
  const priority = useSettings((s) => s.priority);
  const set = useSettings((s) => s.set);

  return (
    <OnboardingFrame
      step={1}
      hero={<Wordmark size={84} style={{ marginBottom: space.md }} />}
      title="What matters most to you?"
      subtitle="Every model you own in one private app: on-device, your own API keys, your own Mac."
      footer={<Button title="Continue" onPress={() => router.push('/onboarding/model')} />}
    >
      <View style={{ gap: space.md }}>
        {OPTIONS.map((o) => {
          const selected = o.value === priority;
          return (
            <Pressable
              key={o.value}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              onPress={() => set({ priority: o.value })}
              style={{
                flexDirection: 'row',
                padding: space.lg,
                borderRadius: radius.lg,
                backgroundColor: c.surface,
                borderWidth: 2,
                borderColor: selected ? c.accent : 'transparent',
              }}
            >
              <Icon name={o.icon} size={26} color={selected ? c.accent : c.textSecondary} style={{ marginRight: space.md, marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <T variant="headline">{o.title}</T>
                <T variant="callout" color="textSecondary" style={{ marginTop: 4 }}>
                  {o.body}
                </T>
              </View>
            </Pressable>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', marginTop: space.xl, padding: space.lg, borderRadius: radius.lg, backgroundColor: `${c.local}14` }}>
        <Icon name="key.fill" size={18} color={c.local} style={{ marginRight: space.md, marginTop: 2 }} />
        <T variant="callout" style={{ flex: 1 }}>
          Your API keys never leave this device and never touch our servers, because there aren’t any. Keys stay in the iOS
          Keychain; cloud requests go straight from your phone to the provider.
        </T>
      </View>
      <T variant="footnote" color="textSecondary" style={{ marginTop: space.md }}>
        You can change this later in Settings › Routing.
      </T>
    </OnboardingFrame>
  );
}
