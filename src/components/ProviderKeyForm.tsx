import { useState } from 'react';
import { Linking, View } from 'react-native';

import { PROVIDERS } from '@/lib/providers/catalog';
import { ProviderError } from '@/lib/providers/errors';
import { addProvider } from '@/lib/providers/setup';
import { authenticate } from '@/lib/security/biometrics';
import type { ProviderKind } from '@/lib/providers/types';
import type { EndpointEntry } from '@/stores/endpoints';
import { space } from '@/theme';

import { Banner, Button, Field, Section, T } from './ui';

/**
 * Paste-a-key form. The key goes straight to the Keychain and is checked by listing models —
 * no conversation content is sent. Consent to send messages is asked separately (5.1.2(i)).
 */
export function ProviderKeyForm({
  kind,
  onSaved,
  submitLabel = 'Save key',
}: {
  kind: Exclude<ProviderKind, 'custom'>;
  onSaved: (entry: EndpointEntry) => void;
  submitLabel?: string;
}) {
  const info = PROVIDERS[kind];
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyFor, setKeyFor] = useState(kind);

  // Switching provider clears the field (no effect round-trip), so a key typed for one provider
  // is never sent to another's API.
  if (keyFor !== kind) {
    setKeyFor(kind);
    setKey('');
    setError(null);
  }

  const save = async () => {
    setError(null);
    const auth = await authenticate(`Save your ${info.displayName} key`);
    if (!auth.ok) return;
    setBusy(true);
    try {
      const entry = await addProvider(kind, key);
      setKey('');
      onSaved(entry);
    } catch (err) {
      setError(err instanceof ProviderError ? err.userMessage : (err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View>
      <Section
        title={`${info.displayName} API key`}
        footer="Stored only in this device’s Keychain (not synced to iCloud). Checked by asking the provider for its model list, which sends no messages."
      >
        <Field
          placeholder={info.keyHint}
          value={key}
          onChangeText={setKey}
          secureTextEntry
          textContentType="password"
          autoComplete="off"
          onSubmitEditing={() => void save()}
          returnKeyType="done"
        />
      </Section>
      {error ? <Banner icon="xmark.circle.fill" tone="danger" title="That key didn’t work" body={error} /> : null}
      <View style={{ marginHorizontal: space.lg, marginTop: space.lg, gap: space.sm }}>
        <Button title={submitLabel} onPress={() => void save()} loading={busy} disabled={key.trim().length < 8} />
        {info.getKeyUrl ? (
          <Button kind="plain" title={`Get a key from ${info.displayName}`} onPress={() => void Linking.openURL(info.getKeyUrl!)} />
        ) : null}
        <T variant="footnote" color="textTertiary" style={{ textAlign: 'center' }}>
          You pay {info.displayName} directly for what you use.
        </T>
      </View>
    </View>
  );
}
