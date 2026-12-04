import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { ModelDownloadStatus } from '@/components/ModelDownloadStatus';
import { OnboardingFrame } from '@/components/OnboardingFrame';
import { TargetBadge } from '@/components/TargetBadge';
import { Banner, Button, T } from '@/components/ui';
import { assessFit, recommendModel } from '@/lib/local/catalog';
import { TIER_LABEL } from '@/lib/local/deviceTier';
import { startDownload } from '@/lib/local/downloader';
import { formatBytes } from '@/lib/local/storage';
import { useLocalModels } from '@/stores/localModels';
import { radius, space, useTheme } from '@/theme';

export default function ModelStep() {
  const { c } = useTheme();
  const tier = useLocalModels((s) => s.tier);
  const download = useLocalModels((s) => s.downloads);
  const installed = useLocalModels((s) => s.installed);
  const [message, setMessage] = useState<string | null>(null);
  const model = recommendModel(tier);
  const started = model ? !!download[model.id] || !!installed[model.id] : false;

  const start = async () => {
    if (!model) return;
    const r = await startDownload(model.id, { allowEviction: true });
    setMessage(r.ok ? null : r.message);
  };

  return (
    <OnboardingFrame
      step={2}
      title="A model that runs offline"
      subtitle={`This device has about ${TIER_LABEL[tier]} of memory. Here’s the best model that runs comfortably on it.`}
      footer={
        <>
          {model && !started ? <Button title={`Download ${formatBytes(model.sizeBytes)}`} icon="arrow.down.circle" onPress={() => void start()} /> : null}
          <Button
            title={started ? 'Continue' : 'Skip for now'}
            kind={started ? 'primary' : 'secondary'}
            onPress={() => router.push('/onboarding/cloud')}
          />
        </>
      }
    >
      {model ? (
        <View style={{ backgroundColor: c.surface, borderRadius: radius.lg, padding: space.lg }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <T variant="title">{model.name}</T>
            <TargetBadge where="device" />
          </View>
          <T variant="footnote" color="textSecondary" style={{ marginTop: 4 }}>
            {model.quant} · {formatBytes(model.sizeBytes)} · {model.license}
          </T>
          <T style={{ marginTop: space.md }}>{model.why}</T>
          <T variant="footnote" color="textSecondary" style={{ marginTop: space.sm }}>
            {assessFit(model, tier).note}
          </T>
          <View style={{ marginTop: space.lg }}>
            <ModelDownloadStatus modelId={model.id} />
          </View>
        </View>
      ) : (
        <Banner icon="exclamationmark.triangle.fill" tone="warning" title="This device can’t run on-device models comfortably" body="You can still use cloud providers with your own keys." />
      )}
      {message ? <Banner icon="exclamationmark.triangle.fill" tone="warning" title={message} /> : null}
      <T variant="footnote" color="textSecondary" style={{ marginTop: space.lg }}>
        The download continues in the background and resumes if it’s interrupted. Weights come straight from Hugging Face and are checked
        against their published SHA-256 before use. Wi-Fi only by default.
      </T>
    </OnboardingFrame>
  );
}
