import Constants from 'expo-constants';
import { Directory, File, Paths } from 'expo-file-system';
import { router, Stack } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Alert, View } from 'react-native';

import { Badge, Field, Row, Screen, Section, Segmented, T, ToggleRow } from '@/components/ui';
import { Wordmark } from '@/components/Wordmark';
import { APP_NAME } from '@/config/brand';
import { useIsPro } from '@/hooks/data';
import { localContextTokens } from '@/lib/chat/engine';
import { getRepo } from '@/lib/db/client';
import { DEFAULT_CONTEXT_TOKENS } from '@/lib/local/deviceTier';
import { authenticate } from '@/lib/security/biometrics';
import { deleteAllData } from '@/lib/security/deleteAllData';
import { deleteApiKey } from '@/lib/security/keyVault';
import { useEndpoints } from '@/stores/endpoints';
import { useLocalModels } from '@/stores/localModels';
import { useRuntime } from '@/stores/runtime';
import { DEFAULT_SYSTEM_PROMPT, useSettings, type ThemePreference } from '@/stores/settings';
import { space, useTheme } from '@/theme';

const BUDGETS = [4, 8, 12, 20, 32];
const EXPORT_FILE = /^chats-\d{4}-\d{2}-\d{2}\.json$/;

/** Removes export files left in Caches, so exported chats don't outlive the share sheet. */
function removeExports() {
  for (const entry of new Directory(Paths.cache).list()) {
    if (entry instanceof File && EXPORT_FILE.test(entry.name)) entry.delete();
  }
}
const CONTEXTS = [2048, 4096, 8192, 16384];

export default function SettingsScreen() {
  const { c } = useTheme();
  const isPro = useIsPro();
  const s = useSettings();
  const tier = useLocalModels((x) => x.tier);
  const [prompt, setPrompt] = useState(s.defaultSystemPrompt);

  const exportData = async () => {
    const file = new File(Paths.cache, `chats-${new Date().toISOString().slice(0, 10)}.json`);
    try {
      const data = await (await getRepo()).exportAll();
      if (file.exists) file.delete();
      file.create();
      file.write(JSON.stringify(data, null, 2));
      await Sharing.shareAsync(file.uri, { mimeType: 'application/json', dialogTitle: 'Export chats' });
    } catch (e) {
      Alert.alert('Couldn’t export chats', (e as Error)?.message ?? String(e));
    } finally {
      if (file.exists) file.delete();
    }
  };

  const deleteEverything = async () => {
    const auth = await authenticate('Delete all data');
    if (!auth.ok) return;
    Alert.alert('Delete all data?', 'Deletes every chat, the usage history, and all saved API keys from this device. Downloaded models are kept.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete everything',
        style: 'destructive',
        onPress: async () => {
          const { problems } = await deleteAllData({
            endpoints: useEndpoints.getState().endpoints,
            deleteKey: deleteApiKey,
            onKeysDeleted: (kept) => {
              useEndpoints.setState({ endpoints: kept, consents: {}, priceOverrides: {} });
              // A default that names a deleted provider would make every new chat fail.
              const { defaultSelection } = useSettings.getState();
              useSettings.getState().set({ autoCloudEndpointId: null, ...(defaultSelection.mode === 'cloud' ? { defaultSelection: { mode: 'auto' } } : {}) });
            },
            wipeDatabase: async () => (await getRepo()).deleteAll(),
            removeExports,
          });
          useRuntime.setState((r) => ({ listRevision: r.listRevision + 1 }));
          if (problems.length) Alert.alert('Not everything was deleted', `${problems.join('\n\n')}\n\nTry Delete all data again.`);
        },
      },
    ]);
  };

  // An empty prompt falls back to the default; show it, so the field matches what chats send.
  const savePrompt = () => {
    const saved = prompt.trim() || DEFAULT_SYSTEM_PROMPT;
    s.set({ defaultSystemPrompt: saved });
    setPrompt(saved);
  };

  const toggleLock = async (v: boolean) => {
    const auth = await authenticate(v ? 'Turn on app lock' : 'Turn off app lock');
    if (auth.ok) s.set({ appLock: v });
  };

  return (
    <>
      <Stack.Screen options={{ title: 'Settings' }} />
      <Screen>
        <Section>
          <Row
            label={isPro ? `${APP_NAME} Pro` : `Upgrade to ${APP_NAME} Pro`}
            subtitle={isPro ? 'Thanks for your support.' : 'One-time purchase. Unlimited providers, routing rules, cost dashboard.'}
            icon="sparkles"
            onPress={() => router.push('/paywall')}
            chevron
          />
        </Section>

        <Section title="Routing">
          <Row label="Routing rules" subtitle="When messages run on device vs. in the cloud" onPress={() => router.push('/settings/routing')} chevron right={!isPro ? <Badge label="Pro" color={c.accent} /> : undefined} />
          <Row label="Provider status" subtitle="Compatibility checks for your providers" onPress={() => router.push('/settings/status')} chevron />
        </Section>

        <Section title="Default system prompt" footer="Used by chats that don’t set their own. Saved on this device and kept across restarts.">
          <Field value={prompt} onChangeText={setPrompt} onEndEditing={savePrompt} multiline autoCapitalize="sentences" style={{ minHeight: 80, textAlignVertical: 'top' }} />
        </Section>

        <Section title="On-device models" footer={`Longer context remembers more of the chat but uses more memory. This device’s default is ${DEFAULT_CONTEXT_TOKENS[tier].toLocaleString()} tokens. When a chat is longer, the app tells you what was left out.`}>
          <View style={{ padding: space.md }}>
            <Segmented
              options={CONTEXTS.map((n) => ({ value: String(n), label: `${n / 1024}k` }))}
              value={String(localContextTokens())}
              onChange={(v) => s.set({ localContextTokens: Number(v) === DEFAULT_CONTEXT_TOKENS[tier] ? null : Number(v) })}
            />
          </View>
          <ToggleRow label="Let models think first" subtitle="Slower, often better answers on models that support it" value={s.localThinking} onChange={(v) => s.set({ localThinking: v })} />
        </Section>

        <Section title="Downloads & storage">
          <View style={{ padding: space.md }}>
            <T variant="footnote" color="textSecondary" style={{ marginBottom: space.sm }}>
              Storage budget for models
            </T>
            <Segmented options={BUDGETS.map((b) => ({ value: String(b), label: `${b} GB` }))} value={String(s.storageBudgetGB)} onChange={(v) => s.set({ storageBudgetGB: Number(v) })} />
          </View>
          <ToggleRow label="Download over cellular" subtitle="Model files are 0.7–7 GB" value={s.downloadOverCellular} onChange={(v) => s.set({ downloadOverCellular: v })} />
          <ToggleRow
            label="Progress on Lock Screen"
            subtitle="Live Activity for model downloads and replies that take a while"
            value={s.liveActivities}
            onChange={(v) => s.set({ liveActivities: v })}
          />
        </Section>

        <Section title="Siri & Shortcuts" footer={`Say “Ask ${APP_NAME}” to Siri, or use the Ask action in Shortcuts. On iPhones with Apple Intelligence, the answer comes from Apple’s on-device model without opening the app, and the chat is saved here. Otherwise it opens here and uses your models.`}>
          <Row label={`“Ask ${APP_NAME}”`} detail="Siri, Shortcuts, Spotlight" />
          <Row label={`“New chat in ${APP_NAME}”`} />
        </Section>

        <Section title="Security">
          <ToggleRow label="Lock with Face ID" subtitle="When opening the app and after 30 seconds away" value={s.appLock} onChange={(v) => void toggleLock(v)} />
        </Section>

        <Section title="Appearance">
          <View style={{ padding: space.md }}>
            <Segmented<ThemePreference>
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
              value={s.theme}
              onChange={(v) => s.set({ theme: v })}
            />
          </View>
        </Section>

        <Section title="Your data" footer="Everything is stored on this device. Nothing is collected by us: no analytics, no telemetry.">
          <Row label="Export chats" subtitle="JSON file with every conversation" onPress={() => void exportData()} />
          <Row label="Encrypted sync" detail="Coming later" disabled />
          <Row label="Delete all data" destructive onPress={() => void deleteEverything()} />
        </Section>

        <Section>
          <Row label="About & privacy" onPress={() => router.push('/settings/about')} chevron />
        </Section>
        <View style={{ alignItems: 'center', marginTop: space.xl }}>
          <Wordmark size={28} color="textTertiary" />
          <T variant="caption" color="textTertiary">
            Version {Constants.expoConfig?.version}
          </T>
        </View>
      </Screen>
    </>
  );
}
