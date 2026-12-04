import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Linking, View } from 'react-native';

import { ModelDownloadStatus } from '@/components/ModelDownloadStatus';
import { Banner, Button, Row, Screen, Section, T } from '@/components/ui';
import { assessFit, getLocalModel, LOCAL_MODELS } from '@/lib/local/catalog';
import { deleteModel, startDownload } from '@/lib/local/downloader';
import { formatBytes } from '@/lib/local/storage';
import { useLocalModels } from '@/stores/localModels';
import { space } from '@/theme';

export default function LocalModelScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const model = getLocalModel(id);
  const tier = useLocalModels((s) => s.tier);
  const installed = useLocalModels((s) => s.installed[id]);
  const download = useLocalModels((s) => s.downloads[id]);
  const activeId = useLocalModels((s) => s.activeModelId);
  const setActive = useLocalModels((s) => s.setActive);
  const [message, setMessage] = useState<string | null>(null);
  if (!model) return null;
  const fit = assessFit(model, tier);

  const download_ = async (allowEviction = false) => {
    const r = await startDownload(model.id, { allowEviction });
    if (r.ok) return setMessage(null);
    if (r.evictable?.length) {
      const names = r.evictable.map((e) => LOCAL_MODELS.find((m) => m.id === e)?.name ?? e).join(', ');
      Alert.alert('Make room?', `To fit ${model.name} in your storage budget, ${names} will be removed. You can download it again any time.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove and download', style: 'destructive', onPress: () => void download_(true) },
      ]);
      return;
    }
    setMessage(r.message);
  };

  const confirmDownload = () => {
    if (fit.status === 'too-large' || fit.status === 'tight') {
      Alert.alert(
        fit.status === 'too-large' ? 'Probably too large for this device' : 'This will be slow here',
        `${fit.note} Estimated memory: ${fit.estimatedGB.toFixed(1)} GB of about ${fit.budgetGB} GB available.`,
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Download anyway', onPress: () => void download_() },
        ],
      );
    } else void download_();
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: model.name }} />
      <View style={{ paddingHorizontal: space.xl, paddingTop: space.lg }}>
        <T variant="title">{model.name}</T>
        <T variant="callout" color="textSecondary" style={{ marginTop: 4 }}>
          {model.family} · {model.quant} · {formatBytes(model.sizeBytes)}
        </T>
        <T style={{ marginTop: space.md }}>{model.why}</T>
      </View>
      {message ? <Banner icon="exclamationmark.triangle.fill" tone="warning" title={message} /> : null}
      <Section title="On this device" footer={fit.note}>
        <Row label="Estimated memory use" detail={`${fit.estimatedGB.toFixed(1)} GB`} />
        <Row label="Available to apps (approx.)" detail={`${fit.budgetGB} GB`} />
        <Row label="Context window" detail={`${fit.contextTokens.toLocaleString()} tokens`} />
      </Section>
      <Section title="Good for">
        <Row label={model.strengths.join(', ')} />
      </Section>
      <Section title="Source" footer="Downloaded directly from Hugging Face, pinned to this commit, and verified against this SHA-256 before it’s used.">
        <Row label="Repository" detail={model.repo} onPress={() => void Linking.openURL(`https://huggingface.co/${model.repo}`)} />
        <Row label="Commit" detail={model.revision.slice(0, 12)} />
        <Row label="SHA-256" detail={`${model.sha256.slice(0, 12)}…`} />
        <Row label="License" detail={model.license} onPress={() => void Linking.openURL(model.licenseUrl)} chevron />
      </Section>
      <View style={{ margin: space.lg, gap: space.sm }}>
        {installed ? (
          <>
            {activeId !== model.id ? <Button title="Use as default on-device model" onPress={() => setActive(model.id)} /> : <T color="local">Default on-device model</T>}
            <Button
              kind="secondary"
              title="Delete from device"
              onPress={() =>
                Alert.alert(`Delete ${model.name}?`, `Frees ${formatBytes(model.sizeBytes)}. You can download it again later.`, [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Delete', style: 'destructive', onPress: () => void deleteModel(model.id) },
                ])
              }
            />
          </>
        ) : download ? (
          <ModelDownloadStatus modelId={model.id} />
        ) : (
          <Button title={`Download ${formatBytes(model.sizeBytes)}`} icon="arrow.down.circle" onPress={confirmDownload} />
        )}
      </View>
    </Screen>
  );
}
