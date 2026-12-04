import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Badge, Button, EmptyState, Row, Screen, Section, T } from '@/components/ui';
import { runCompatibilityCheck } from '@/lib/chat/engine';
import { getLocalModel } from '@/lib/local/catalog';
import { TIER_LABEL } from '@/lib/local/deviceTier';
import { localEngine } from '@/lib/local/llamaEngine';
import { isConfigured } from '@/lib/providers/instances';
import { useCompat } from '@/stores/entitlements';
import { useEndpoints } from '@/stores/endpoints';
import { useLocalModels } from '@/stores/localModels';
import { useRuntime } from '@/stores/runtime';
import { space, useTheme } from '@/theme';

/**
 * In-app provider compatibility status (§8). Each check runs the same fixed conversation the CI
 * suite runs, through the same adapters the chat uses.
 */
export default function StatusScreen() {
  const { c } = useTheme();
  const endpoints = useEndpoints((s) => s.endpoints);
  const results = useCompat((s) => s.results);
  const tier = useLocalModels((s) => s.tier);
  const tierSource = useLocalModels((s) => s.tierSource);
  const activeId = useLocalModels((s) => s.activeModelId);
  const online = useRuntime((s) => s.online);
  const thermal = useRuntime((s) => s.thermal);
  const [running, setRunning] = useState<string | null>(null);

  const runAll = async () => {
    for (const e of endpoints.filter(isConfigured)) {
      setRunning(e.instanceId);
      try {
        await runCompatibilityCheck(e);
      } catch {
        // recorded per endpoint
      }
    }
    setRunning(null);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Provider status' }} />
      <Section title="This device">
        <Row label="Network" detail={online ? 'Online' : 'Offline'} />
        <Row label="Memory tier" detail={`${TIER_LABEL[tier]} (${tierSource})`} />
        <Row label="On-device model" detail={activeId ? (getLocalModel(activeId)?.name ?? activeId) : 'None installed'} />
        <Row label="Loaded in memory" detail={localEngine.loadedModelId ? 'Yes' : 'No'} />
        <Row label="Thermal state" detail={thermal} />
      </Section>

      {endpoints.length === 0 ? (
        <EmptyState icon="waveform.path.ecg" title="No providers to check" body="Add a provider in the Models tab to run compatibility checks." />
      ) : (
        <>
          <Section
            title="Providers"
            footer="Each check sends a short fixed conversation and verifies: text streams, chunks arrive in order, the stream ends properly, the content is in order, and the system prompt is honoured."
          >
            {endpoints.map((e) => {
              const r = results[e.instanceId];
              return (
                <Row
                  key={e.instanceId}
                  label={e.displayName}
                  subtitle={
                    running === e.instanceId
                      ? 'Running…'
                      : r
                        ? `${r.model} · ${new Date(r.ranAt).toLocaleString()}${r.timeToFirstTokenMs != null ? ` · first token ${(r.timeToFirstTokenMs / 1000).toFixed(1)} s` : ''}${r.error ? ` · ${r.error.message}` : ''}`
                        : 'Not checked yet'
                  }
                  right={r ? <Badge label={r.ok ? 'Passing' : `${r.checks.filter((x) => !x.passed).length} failing`} color={r.ok ? c.success : c.danger} /> : undefined}
                  onPress={() => router.push(`/provider/${e.instanceId}`)}
                  chevron
                />
              );
            })}
          </Section>
          <View style={{ margin: space.lg }}>
            <Button title="Check all providers" icon="waveform.path.ecg" loading={running !== null} disabled={!online} onPress={() => void runAll()} />
            <T variant="footnote" color="textTertiary" style={{ textAlign: 'center', marginTop: space.sm }}>
              Uses a few hundred tokens per provider, billed by each provider and shown in Usage.
            </T>
          </View>
        </>
      )}
    </Screen>
  );
}
