import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Banner, Button, Field, Row, Screen, Section, Segmented, T } from '@/components/ui';
import { isPrivateNetworkHost } from '@/lib/consent';
import { LAN_PRESETS } from '@/lib/providers/catalog';
import { ProviderError } from '@/lib/providers/errors';
import { addCustomEndpoint, lanBaseUrl } from '@/lib/providers/setup';
import { useEndpoints } from '@/stores/endpoints';
import { requestConsent } from '@/stores/runtime';
import { space } from '@/theme';

type Preset = (typeof LAN_PRESETS)[number]['id'];

/**
 * LAN bridge: talk to Ollama / LM Studio on your own computer. Both expose the OpenAI
 * chat-completions API, so this reuses the generic OpenAI-compatible adapter.
 */
export default function LanBridge() {
  const [preset, setPreset] = useState<Preset>('ollama');
  const [host, setHost] = useState('');
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const p = LAN_PRESETS.find((x) => x.id === preset)!;
  const baseUrl = lanBaseUrl(host, p);
  const hostPart = baseUrl ? new URL(baseUrl).host : '';
  const isPrivate = baseUrl ? isPrivateNetworkHost(baseUrl) : true;

  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      const entry = await addCustomEndpoint({ displayName: name || `${p.label} on ${hostPart}`, baseUrl, apiKey: key });
      if (await requestConsent(entry)) useEndpoints.getState().grantConsent(entry);
      router.replace(`/provider/${entry.instanceId}`);
    } catch (err) {
      setError(err instanceof ProviderError ? err.userMessage : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen>
      <View style={{ marginHorizontal: space.lg, marginTop: space.lg }}>
        <Segmented options={LAN_PRESETS.map((x) => ({ value: x.id, label: x.label }))} value={preset} onChange={setPreset} />
      </View>
      <Section
        title="Computer address"
        footer={
          preset === 'ollama'
            ? 'On the Mac: set OLLAMA_HOST=0.0.0.0 so Ollama accepts connections from your network, then use the Mac’s IP address or name (e.g. studio.local).'
            : 'In LM Studio: Developer › Start server, and enable “Serve on local network”. Use the address it shows.'
        }
      >
        <Field placeholder="192.168.1.20 or studio.local" value={host} onChangeText={setHost} keyboardType="url" />
        <Field placeholder="Name (optional)" value={name} onChangeText={setName} autoCapitalize="words" />
        <Field placeholder="API key (optional)" value={key} onChangeText={setKey} secureTextEntry />
        {key.trim() && baseUrl.startsWith('http://') ? (
          <Row label="Sent unencrypted" subtitle="Over plain HTTP, other devices on this network can read this key. Use https:// if your server supports it." />
        ) : null}
        {baseUrl ? <Row label="Will connect to" subtitle={baseUrl} /> : null}
      </Section>
      {!isPrivate ? (
        <Banner
          icon="exclamationmark.triangle.fill"
          tone="warning"
          title="That isn’t a local-network address"
          body="Plain HTTP to a public address isn’t encrypted. Use this only for computers on your own network."
        />
      ) : null}
      {error ? <Banner icon="xmark.circle.fill" tone="danger" title="Couldn’t connect" body={error} /> : null}
      <View style={{ margin: space.lg, gap: space.sm }}>
        <Button title="Connect" onPress={() => void connect()} loading={busy} disabled={!baseUrl} />
        <T variant="footnote" color="textSecondary" style={{ textAlign: 'center' }}>
          iOS will ask permission to find devices on your local network the first time.
        </T>
      </View>
    </Screen>
  );
}
