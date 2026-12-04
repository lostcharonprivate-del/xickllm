import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Wordmark } from '@/components/Wordmark';
import { Banner, Button, Row, Screen, Section, T, ToggleRow } from '@/components/ui';
import { APP_NAME } from '@/config/brand';
import { useIsPro } from '@/hooks/data';
import { FEATURE_COPY, type ProFeature } from '@/lib/purchases/gates';
import { requirePro, restorePurchases } from '@/lib/purchases/revenuecat';
import { useEntitlements } from '@/stores/entitlements';
import { useSettings } from '@/stores/settings';
import { space, useTheme } from '@/theme';

// Only features that exist in this build. Siri & Shortcuts and Live Activities are free.
const PRO: ProFeature[] = ['second-provider', 'routing-rules', 'cost-dashboard', 'widgets'];

/**
 * Explains Pro and hands off to RevenueCat's native paywall. Shown directly when purchases aren't
 * configured in this build (dev), where it offers a simulated unlock for testing.
 */
export default function Paywall() {
  const { c } = useTheme();
  const isPro = useIsPro();
  const configured = useEntitlements((s) => s.purchasesConfigured);
  const simulate = useSettings((s) => s.devSimulatePro);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  return (
    <Screen>
      <View style={{ alignItems: 'center', paddingHorizontal: space.xl, paddingTop: space.xl }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }} accessible accessibilityLabel={`${APP_NAME} Pro`}>
          <Wordmark size={56} />
          <View style={{ backgroundColor: c.accent, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 3 }}>
            <T variant="footnote" style={{ color: c.onAccent, fontWeight: '800', letterSpacing: 1 }}>
              PRO
            </T>
          </View>
        </View>
        <T color="textSecondary" style={{ marginTop: space.sm, textAlign: 'center' }}>
          One purchase, yours to keep. Shared with your family. No subscription, because the software doesn’t cost us anything
          to run; you pay providers directly for tokens.
        </T>
      </View>
      {isPro ? <Banner icon="checkmark.circle.fill" tone="local" title="Pro is active. Thank you!" /> : null}
      {note ? <Banner icon="info.circle" tone="info" title={note} /> : null}
      <Section title="Pro includes">
        {PRO.map((f) => (
          <Row key={f} label={FEATURE_COPY[f].title} subtitle={FEATURE_COPY[f].detail} icon="checkmark.circle.fill" iconColor={c.local} />
        ))}
      </Section>
      <Section title="Always free" footer="Encrypted sync across devices will be an optional small subscription, since it has real running costs.">
        <Row label="On-device models" subtitle="Unlimited, offline, private." icon="iphone" iconColor={c.local} />
        <Row label="One cloud provider" subtitle="Plus your own computer over Wi-Fi." icon="cloud" iconColor={c.cloud} />
        <Row label="Siri, Shortcuts & Share" subtitle="Ask from anywhere; progress on the Lock Screen." icon="sparkles" iconColor={c.accent} />
      </Section>
      {!isPro ? (
        <View style={{ margin: space.lg, gap: space.sm }}>
          <Button
            title={configured ? 'See purchase options' : 'Purchases unavailable in this build'}
            disabled={!configured}
            loading={busy}
            onPress={async () => {
              setBusy(true);
              const ok = await requirePro(() => undefined);
              setBusy(false);
              if (ok) router.back();
            }}
          />
          <Button
            kind="plain"
            title="Restore purchases"
            onPress={async () => {
              // "Nothing found" only when the store actually answered; otherwise say what went wrong.
              if (!configured) return setNote('Purchases aren’t available in this build.');
              try {
                setNote((await restorePurchases()) ? 'Pro restored.' : 'No previous purchase found for this Apple ID.');
              } catch {
                setNote('Couldn’t reach the App Store. Check your connection and try again.');
              }
            }}
          />
        </View>
      ) : null}
      {__DEV__ && !configured ? (
        <Section title="Developer" footer="RevenueCat isn’t configured (set EXPO_PUBLIC_REVENUECAT_IOS_KEY). This switch exists only in development builds.">
          <ToggleRow label="Simulate Pro" value={simulate} onChange={(v) => useSettings.getState().set({ devSimulatePro: v })} />
        </Section>
      ) : null}
    </Screen>
  );
}
