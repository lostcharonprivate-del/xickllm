import * as Device from 'expo-device';
import { getAvailableDiskSpace } from 'device-extras';
import { Paths } from 'expo-file-system';
import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { ModelDownloadStatus } from '@/components/ModelDownloadStatus';
import { TargetBadge } from '@/components/TargetBadge';
import { Badge, Row, Screen, Section, Segmented, T } from '@/components/ui';
import { useIsPro } from '@/hooks/data';
import { useProGate } from '@/hooks/useProGate';
import { assessFit, LOCAL_MODELS, recommendModel, type FitStatus } from '@/lib/local/catalog';
import { TIER_LABEL } from '@/lib/local/deviceTier';
import { formatBytes } from '@/lib/local/storage';
import { PROVIDERS } from '@/lib/providers/catalog';
import { isLanEndpoint } from '@/lib/providers/instances';
import { countsTowardCloudLimit, usableEndpoints } from '@/lib/purchases/gates';
import { useCompat } from '@/stores/entitlements';
import { useEndpoints } from '@/stores/endpoints';
import { useLocalModels } from '@/stores/localModels';
import { useSettings } from '@/stores/settings';
import { space, useTheme, type Palette } from '@/theme';

const FIT_LABEL: Record<FitStatus, string> = { great: 'Great fit', fits: 'Fits', tight: 'Slow here', 'too-large': 'Too large' };
const fitColor = (s: FitStatus, c: Palette) => (s === 'great' || s === 'fits' ? c.local : s === 'tight' ? c.warning : c.danger);

function LocalTab() {
  const { c } = useTheme();
  const tier = useLocalModels((s) => s.tier);
  const installed = useLocalModels((s) => s.installed);
  const downloads = useLocalModels((s) => s.downloads);
  const activeId = useLocalModels((s) => s.activeModelId);
  const budget = useSettings((s) => s.storageBudgetGB);
  const recommended = recommendModel(tier);
  const used = Object.values(installed).reduce((n, m) => n + (m?.sizeBytes ?? 0), 0);

  return (
    <>
      <Section
        title="This device"
        footer="Models stay on this device, run without a network, and are never backed up to iCloud. Least-recently-used models are removed automatically when a new download needs the space."
      >
        <Row label={Device.modelName ?? 'This device'} detail={`${TIER_LABEL[tier]} memory`} />
        <Row label="Models on device" detail={`${formatBytes(used)} of ${budget} GB budget`} />
        <Row label="Free space" detail={formatBytes(getAvailableDiskSpace() ?? Paths.availableDiskSpace)} />
      </Section>
      <Section title="Catalog">
        {LOCAL_MODELS.map((m) => {
          const fit = assessFit(m, tier);
          const isInstalled = !!installed[m.id];
          return (
            <View key={m.id}>
              <Row
                label={m.name}
                subtitle={`${formatBytes(m.sizeBytes)} · ${m.strengths.slice(0, 2).join(', ')}`}
                onPress={() => router.push(`/local-model/${m.id}`)}
                chevron
                right={
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {m.id === recommended?.id && !isInstalled ? <Badge label="Recommended" color={c.accent} /> : null}
                    {isInstalled ? (
                      <Badge label={m.id === activeId ? 'Default' : 'Installed'} color={c.local} icon="checkmark" />
                    ) : (
                      <Badge label={FIT_LABEL[fit.status]} color={fitColor(fit.status, c)} />
                    )}
                  </View>
                }
              />
              {downloads[m.id] ? (
                <View style={{ paddingHorizontal: space.lg, paddingBottom: space.md }}>
                  <ModelDownloadStatus modelId={m.id} compact />
                </View>
              ) : null}
            </View>
          );
        })}
      </Section>
    </>
  );
}

function CloudTab() {
  const { c } = useTheme();
  const isPro = useIsPro();
  const gate = useProGate();
  const endpoints = useEndpoints((s) => s.endpoints);
  const consents = useEndpoints((s) => s.consents);
  const compat = useCompat((s) => s.results);
  const usable = new Set(usableEndpoints(endpoints, isPro).map((e) => e.instanceId));
  const cloudCount = endpoints.filter(countsTowardCloudLimit).length;

  const add = async () => {
    if (cloudCount >= 1 && !isPro && !(await gate())) return;
    router.push('/provider/add');
  };

  return (
    <>
      <Section
        title="Your providers"
        footer={
          isPro
            ? 'Keys are stored only in this device’s Keychain. Requests go straight from this device to each provider.'
            : 'The free version includes one cloud provider. Your own computer on the local network doesn’t count toward it.'
        }
      >
        {endpoints.length === 0 ? <Row label="No providers yet" subtitle="Add an API key to use cloud models." /> : null}
        {endpoints.map((e) => {
          const lan = isLanEndpoint(e);
          const status = compat[e.instanceId];
          return (
            <Row
              key={e.instanceId}
              label={e.displayName}
              subtitle={[
                e.models.find((m) => m.id === e.model)?.label ?? (e.model || 'No model selected'),
                !lan && !e.hasKey ? 'no key' : null,
                consents[e.instanceId] ? null : 'not yet allowed',
                !usable.has(e.instanceId) ? 'needs Pro' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
              right={
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {status ? <Badge label={status.ok ? 'Passing' : 'Failing'} color={status.ok ? c.success : c.danger} /> : null}
                  <TargetBadge where={lan ? 'lan' : 'cloud'} label={lan ? 'LAN' : PROVIDERS[e.kind].displayName === e.displayName ? 'Cloud' : 'Custom'} />
                </View>
              }
              onPress={() => router.push(`/provider/${e.instanceId}`)}
              chevron
            />
          );
        })}
        <Row label="Add provider" icon="plus" onPress={() => void add()} right={!isPro && cloudCount >= 1 ? <Badge label="Pro" color={c.accent} /> : undefined} />
      </Section>
      <Section title="Local network" footer="Use models running in Ollama or LM Studio on your Mac or PC, over your Wi-Fi.">
        <Row label="Connect your computer" icon="desktopcomputer" iconColor={c.lan} onPress={() => router.push('/provider/lan')} chevron />
      </Section>
      <Section>
        <Row label="Provider status" icon="waveform.path.ecg" onPress={() => router.push('/settings/status')} chevron />
      </Section>
    </>
  );
}

export default function ModelsScreen() {
  const [tab, setTab] = useState<'local' | 'cloud'>('local');
  return (
    <>
      <Stack.Screen options={{ title: 'Models' }} />
      <Screen>
        <View style={{ marginHorizontal: space.lg, marginTop: space.md }}>
          <Segmented
            options={[
              { value: 'local', label: 'On device' },
              { value: 'cloud', label: 'Providers' },
            ]}
            value={tab}
            onChange={setTab}
          />
        </View>
        {tab === 'local' ? <LocalTab /> : <CloudTab />}
        <T variant="footnote" color="textTertiary" style={{ marginHorizontal: space.xl, marginTop: space.lg }}>
          {tab === 'local'
            ? 'Weights download from Hugging Face, pinned to a specific commit and checked against their SHA-256.'
            : 'No proxy, no middleman: this app has no servers.'}
        </T>
      </Screen>
    </>
  );
}
