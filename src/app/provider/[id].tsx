import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Linking, View } from 'react-native';

import { Banner, Button, Field, Row, Screen, Section, T, ToggleRow } from '@/components/ui';
import { runCompatibilityCheck } from '@/lib/chat/engine';
import { endpointHost } from '@/lib/consent';
import { PROVIDERS } from '@/lib/providers/catalog';
import { ProviderError } from '@/lib/providers/errors';
import { isLanEndpoint, priceFor } from '@/lib/providers/instances';
import { getRepo } from '@/lib/db/client';
import { refreshModels, removeProvider, replaceKey } from '@/lib/providers/setup';
import { authenticate } from '@/lib/security/biometrics';
import { readApiKey } from '@/lib/security/keyVault';
import { maskKey } from '@/lib/security/redact';
import { formatUSD } from '@/lib/usage/pricing';
import { useCompat } from '@/stores/entitlements';
import { useEndpoints } from '@/stores/endpoints';
import { requestConsent } from '@/stores/runtime';
import { useSettings } from '@/stores/settings';
import { space } from '@/theme';

export default function ProviderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const entry = useEndpoints((s) => s.endpoints.find((e) => e.instanceId === id));
  const consent = useEndpoints((s) => s.consents[id]);
  const overrides = useEndpoints((s) => s.priceOverrides);
  const { grantConsent, revokeConsent, update, setPrice } = useEndpoints.getState();
  const compat = useCompat((s) => s.results[id]);
  const autoId = useSettings((s) => s.autoCloudEndpointId);
  const [masked, setMasked] = useState<string | null>(null);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [newKey, setNewKey] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [priceIn, setPriceIn] = useState('');
  const [priceOut, setPriceOut] = useState('');

  useEffect(() => {
    void readApiKey(id).then((k) => setMasked(k ? maskKey(k) : null));
  }, [id, entry?.hasKey]);

  if (!entry) return null;
  const info = PROVIDERS[entry.kind];
  const lan = isLanEndpoint(entry);
  const price = priceFor(entry, entry.model, overrides);

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ProviderError ? err.userMessage : (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const reveal = async () => {
    const auth = await authenticate(`Show your ${entry.displayName} key`);
    if (!auth.ok) return;
    setRevealed(await readApiKey(id));
    setTimeout(() => setRevealed(null), 30_000);
  };

  const replace = () =>
    run('replace', async () => {
      const auth = await authenticate(`Replace your ${entry.displayName} key`);
      if (!auth.ok) return;
      await replaceKey(entry, newKey);
      // hasKey stays true, so the effect that reads the key won't run again.
      setMasked(maskKey(newKey.trim()));
      setRevealed(null);
      setNewKey('');
    });

  const remove = async () => {
    const auth = await authenticate(`Remove ${entry.displayName}`);
    if (!auth.ok) return;
    Alert.alert(`Remove ${entry.displayName}?`, 'The key is deleted from the Keychain. Your chats stay.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          await removeProvider(id);
          router.back();
        },
      },
    ]);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: entry.displayName }} />
      {error ? <Banner icon="xmark.circle.fill" tone="danger" title={error} /> : null}

      <Section title="Model" footer={entry.modelsFetchedAt ? `${entry.models.length} models available. Updated ${new Date(entry.modelsFetchedAt).toLocaleDateString()}.` : undefined}>
        {entry.models.length === 0 ? <Row label={entry.model || 'No models found'} /> : null}
        {entry.models.slice(0, 40).map((m) => (
          <Row key={m.id} label={m.label} subtitle={m.label !== m.id ? m.id : undefined} onPress={() => update(id, { model: m.id })} right={m.id === entry.model ? <T color="accent">✓</T> : undefined} />
        ))}
        <Row label="Refresh model list" icon="arrow.clockwise" onPress={() => void run('refresh', async () => void (await refreshModels(entry)))} />
      </Section>

      {!lan ? (
        <Section
          title="Cost"
          footer={price ? `Used for the inline cost estimate and the Usage dashboard (USD per 1M tokens).` : 'No published price is bundled for this model. Set one so the Usage dashboard can include it.'}
        >
          <Row label="Input" detail={price ? formatUSD(price.input) : 'Not set'} />
          <Row label="Output" detail={price ? formatUSD(price.output) : 'Not set'} />
          <View style={{ flexDirection: 'row' }}>
            <View style={{ flex: 1 }}>
              <Field placeholder="Input $/1M" keyboardType="decimal-pad" value={priceIn} onChangeText={setPriceIn} />
            </View>
            <View style={{ flex: 1 }}>
              <Field placeholder="Output $/1M" keyboardType="decimal-pad" value={priceOut} onChangeText={setPriceOut} />
            </View>
          </View>
          <Row
            label="Save custom price"
            disabled={!(parsePrice(priceIn) >= 0 && parsePrice(priceOut) >= 0)}
            onPress={() => {
              const p = { input: parsePrice(priceIn), output: parsePrice(priceOut) };
              setPrice(`${entry.kind}:${entry.model}`, p);
              // Earlier unpriced turns for this model get priced too.
              void getRepo().then((r) => r.repriceUsage(entry.displayName, entry.model, p));
              setPriceIn('');
              setPriceOut('');
            }}
          />
        </Section>
      ) : null}

      <Section
        title="Privacy"
        footer={`When allowed, messages in chats that use ${entry.displayName} are sent to ${endpointHost(entry.baseUrl)}. Turning this off means you’ll be asked again before anything is sent.`}
      >
        <ToggleRow
          label="Allowed to receive messages"
          value={!!consent}
          onChange={async (v) => {
            if (!v) revokeConsent(id);
            else if (await requestConsent(entry)) grantConsent(entry);
          }}
        />
        {!lan ? (
          <ToggleRow
            label="Use for Auto routing"
            subtitle="When Auto sends a message to the cloud, use this provider."
            value={autoId === id}
            onChange={(v) => useSettings.getState().set({ autoCloudEndpointId: v ? id : null })}
          />
        ) : null}
        {info.privacyUrl ? <Row label={`${info.displayName} privacy policy`} onPress={() => void Linking.openURL(info.privacyUrl!)} chevron /> : null}
      </Section>

      <Section title="API key" footer="Stored only in this device’s Keychain. Viewing or changing it requires Face ID.">
        <Row label={revealed ?? masked ?? (lan ? 'No key (not required)' : 'No key saved')} />
        {masked ? <Row label={revealed ? 'Hide' : 'Reveal key'} icon="key.fill" onPress={() => (revealed ? setRevealed(null) : void reveal())} /> : null}
        <Field placeholder={`New key (${info.keyHint})`} value={newKey} onChangeText={setNewKey} secureTextEntry />
        <Row label="Replace key" disabled={newKey.trim().length < 8 || busy === 'replace'} onPress={() => void replace()} />
      </Section>

      <Section
        title="Compatibility"
        footer="Runs a fixed test conversation through the same code the chat uses: streaming order, completion, and whether the system prompt is honoured. Costs a few hundred tokens."
      >
        {compat ? (
          <>
            <Row label={compat.ok ? 'Passing' : 'Failing'} detail={`${compat.model} · ${new Date(compat.ranAt).toLocaleString()}`} />
            {compat.checks.map((ch) => (
              <Row key={ch.name} label={`${ch.passed ? '✓' : '✗'} ${ch.name}`} subtitle={ch.passed ? undefined : ch.detail} />
            ))}
          </>
        ) : null}
        <Row label={busy === 'compat' ? 'Running…' : 'Run check'} icon="waveform.path.ecg" disabled={!!busy} onPress={() => void run('compat', () => runCompatibilityCheck(entry))} />
      </Section>

      <View style={{ margin: space.lg }}>
        <Button kind="secondary" title={`Remove ${entry.displayName}`} onPress={() => void remove()} />
      </View>
    </Screen>
  );
}

/** A typed price, accepting a decimal comma (de, fr, …) as the decimal-pad keyboard offers. NaN if empty. */
function parsePrice(text: string): number {
  const t = text.trim().replace(',', '.');
  return t ? Number(t) : NaN;
}
