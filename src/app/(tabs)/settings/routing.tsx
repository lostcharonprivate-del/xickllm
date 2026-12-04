import { Stack } from 'expo-router';
import { View } from 'react-native';

import { Banner, Button, Row, Screen, Section, Segmented, T, ToggleRow } from '@/components/ui';
import { useIsPro } from '@/hooks/data';
import { useProGate } from '@/hooks/useProGate';
import { isLanEndpoint } from '@/lib/providers/instances';
import { RULE_COPY, type Priority } from '@/lib/routing/rules';
import { useEndpoints } from '@/stores/endpoints';
import { useSettings } from '@/stores/settings';
import { space } from '@/theme';

const LIMITS = [50, 100, 200, 500];

export default function RoutingScreen() {
  const isPro = useIsPro();
  const gate = useProGate();
  const { priority, rules, setRule, set, autoCloudEndpointId } = useSettings();
  const endpoints = useEndpoints((s) => s.endpoints);
  const cloud = endpoints.filter((e) => !isLanEndpoint(e));
  const auto = cloud.find((e) => e.instanceId === autoCloudEndpointId) ?? cloud[0];

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Routing' }} />
      <Section title="When the composer is on Auto" footer="Your priority decides where a message goes when no rule applies.">
        <View style={{ padding: space.md }}>
          <Segmented<Priority>
            options={[
              { value: 'privacy', label: 'Privacy' },
              { value: 'quality', label: 'Quality' },
              { value: 'cost', label: 'Cost' },
            ]}
            value={priority}
            onChange={(v) => set({ priority: v })}
          />
        </View>
        <Row label="Cloud model for Auto" detail={auto ? `${auto.displayName} · ${auto.model}` : 'None set up'} />
      </Section>

      {!isPro ? (
        <Banner
          icon="sparkles"
          tone="info"
          title="Rules are part of Pro"
          body="The free version always falls back to on-device when you’re offline. Pro adds the rules below."
          action={<Button kind="plain" title="Unlock Pro" onPress={() => void gate()} style={{ alignSelf: 'flex-start' }} />}
        />
      ) : null}

      <Section title="Rules" footer="Rules are checked top to bottom. Every reply shows which rule sent it where; tap its label in the chat.">
        {rules.map((r) => {
          const copy = RULE_COPY[r.type];
          const always = r.type === 'offline-local';
          return (
            <View key={r.id}>
              <ToggleRow
                label={copy.title}
                subtitle={copy.detail}
                value={always ? true : r.enabled}
                disabled={always || !isPro}
                onChange={(v) => setRule(r.id, { enabled: v })}
              />
              {r.type === 'short-prompt-local' && r.enabled && isPro ? (
                <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
                  <T variant="footnote" color="textSecondary" style={{ marginBottom: space.sm }}>
                    Short means under
                  </T>
                  <Segmented
                    options={LIMITS.map((n) => ({ value: String(n), label: `${n} tokens` }))}
                    value={String(r.maxTokens)}
                    onChange={(v) => setRule(r.id, { maxTokens: Number(v) })}
                  />
                </View>
              ) : null}
            </View>
          );
        })}
      </Section>
    </Screen>
  );
}
