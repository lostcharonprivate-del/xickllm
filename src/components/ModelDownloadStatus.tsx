import { useState } from 'react';
import { Alert, View } from 'react-native';

import { getLocalModel } from '@/lib/local/catalog';
import { cancelDownload, pauseDownload, startDownload } from '@/lib/local/downloader';
import { formatBytes } from '@/lib/local/storage';
import { useLocalModels, type DownloadStatus } from '@/stores/localModels';
import { space, useTheme } from '@/theme';

import { Button, ProgressBar, T } from './ui';

const STATUS_COPY: Record<DownloadStatus, string> = {
  downloading: 'Downloading. Keeps going if you leave the app.',
  paused: 'Paused',
  interrupted: 'Interrupted. Will resume automatically when possible.',
  'waiting-for-wifi': 'Waiting for Wi-Fi',
  assembling: 'Finishing up…',
  verifying: 'Verifying checksum…',
  failed: 'Download failed',
};

/** Progress + controls for one model's download. Renders nothing once installed. */
export function ModelDownloadStatus({ modelId, compact }: { modelId: string; compact?: boolean }) {
  const { c } = useTheme();
  const d = useLocalModels((s) => s.downloads[modelId]);
  const installed = useLocalModels((s) => s.installed[modelId]);
  const [busy, setBusy] = useState(false);
  const model = getLocalModel(modelId);
  if (!model) return null;
  if (installed) {
    return compact ? null : (
      <T variant="footnote" color="local">
        Installed · verified
      </T>
    );
  }
  if (!d) return null;

  const fraction = d.totalBytes > 0 ? d.bytes / d.totalBytes : 0;
  const resume = async (allowEviction = false) => {
    setBusy(true);
    const r = await startDownload(modelId, { allowEviction });
    setBusy(false);
    if (r.ok) return;
    if (r.evictable?.length) {
      // Never remove other models without asking, here or on the model's page.
      const names = r.evictable.map((e) => getLocalModel(e)?.name ?? e).join(', ');
      Alert.alert('Make room?', `To fit ${model.name} in your storage budget, ${names} will be removed. You can download it again any time.`, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove and download', style: 'destructive', onPress: () => void resume(true) },
      ]);
      return;
    }
    Alert.alert('Can’t download yet', r.message);
  };

  return (
    <View style={{ gap: space.sm }}>
      <ProgressBar value={fraction} color={d.status === 'failed' ? c.danger : undefined} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <T variant="footnote" color={d.status === 'failed' ? 'danger' : 'textSecondary'} style={{ flex: 1 }}>
          {(d.status === 'failed' || d.status === 'interrupted') && d.error ? d.error : STATUS_COPY[d.status]}
        </T>
        <T variant="footnote" color="textSecondary">
          {formatBytes(d.bytes)} / {formatBytes(d.totalBytes)}
        </T>
      </View>
      {compact ? null : (
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {d.status === 'downloading' ? (
            <Button kind="secondary" title="Pause" icon="pause.circle" onPress={() => void pauseDownload(modelId)} style={{ flex: 1 }} />
          ) : d.status === 'assembling' || d.status === 'verifying' ? null : (
            <Button kind="secondary" title={d.status === 'failed' ? 'Retry' : 'Resume'} icon="play.circle" loading={busy} onPress={() => void resume()} style={{ flex: 1 }} />
          )}
          {d.status === 'assembling' || d.status === 'verifying' ? null : (
            <Button kind="secondary" title="Cancel" onPress={() => void cancelDownload(modelId)} style={{ flex: 1 }} />
          )}
        </View>
      )}
    </View>
  );
}
