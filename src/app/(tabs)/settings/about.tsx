import { Stack } from 'expo-router';
import { Linking, View } from 'react-native';

import Constants from 'expo-constants';

import { Icon } from '@/components/Icon';
import { Wordmark } from '@/components/Wordmark';
import { Row, Screen, Section, T } from '@/components/ui';
import { APP_NAME } from '@/config/brand';
import { LOCAL_MODELS } from '@/lib/local/catalog';
import { PRICING_AS_OF } from '@/lib/usage/pricing';
import { space, useTheme } from '@/theme';

const CLAIMS: { title: string; body: string }[] = [
  { title: 'No servers', body: `${APP_NAME} has no backend. Nothing you type is sent to us, because there is no “us” in the path.` },
  { title: 'Keys stay in the Keychain', body: 'API keys are stored only in this device’s Keychain, marked this-device-only so they aren’t synced or backed up. Viewing or changing them requires Face ID.' },
  { title: 'Direct to the provider', body: 'Cloud requests go straight from your phone to the provider you chose, using your key. No proxy, no relay, no shared keys.' },
  { title: 'You’re asked first', body: 'The first time a provider would receive a message, you’re told exactly who gets it, and nothing is sent unless you allow it.' },
  { title: 'No telemetry', body: 'Usage and cost numbers are computed on this device and never leave it.' },
];

export default function About() {
  const { c } = useTheme();
  return (
    <Screen>
      <Stack.Screen options={{ title: 'About & privacy' }} />
      <View style={{ alignItems: 'center', paddingTop: space.xl, paddingBottom: space.sm }}>
        <Wordmark size={72} />
        <T variant="footnote" color="textSecondary" style={{ marginTop: space.xs }}>
          Every model you own, in one private app · {Constants.expoConfig?.version}
        </T>
      </View>
      <View style={{ margin: space.lg, gap: space.lg }}>
        {CLAIMS.map((x) => (
          <View key={x.title} style={{ flexDirection: 'row' }}>
            <Icon name="checkmark.circle.fill" size={20} color={c.local} style={{ marginRight: space.md, marginTop: 1 }} />
            <View style={{ flex: 1 }}>
              <T variant="headline">{x.title}</T>
              <T variant="callout" color="textSecondary" style={{ marginTop: 2 }}>
                {x.body}
              </T>
            </View>
          </View>
        ))}
      </View>
      <Section title="On-device model licenses">
        {LOCAL_MODELS.map((m) => (
          <Row key={m.id} label={m.name} detail={m.license} onPress={() => void Linking.openURL(m.licenseUrl)} chevron />
        ))}
      </Section>
      <Section title="Acknowledgements" footer={`Cost estimates use providers’ published prices as of ${PRICING_AS_OF}.`}>
        <Row label="llama.cpp (MIT)" onPress={() => void Linking.openURL('https://github.com/ggml-org/llama.cpp')} chevron />
        <Row label="llama.rn (MIT)" onPress={() => void Linking.openURL('https://github.com/mybigday/llama.rn')} chevron />
      </Section>
    </Screen>
  );
}
