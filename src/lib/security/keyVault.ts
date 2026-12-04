import * as SecureStore from 'expo-secure-store';

/**
 * ARCHITECTURAL RULE (§3c, §6, §11) — enforce in code review:
 *   API keys are written ONLY here, to the iOS Keychain / Android Keystore.
 *   - `…THIS_DEVICE_ONLY`: excluded from iCloud Keychain sync and device backups.
 *   - Never logged, never persisted anywhere else, never sent to any server we control.
 *   - Read at request time by the provider adapter and sent only to that provider's own API.
 *   There is no backend in this app. Cloud requests go device → provider directly.
 */
const OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

const keyName = (instanceId: string) => `apikey.${instanceId.replace(/[^A-Za-z0-9._-]/g, '_')}`;

export async function saveApiKey(instanceId: string, apiKey: string): Promise<void> {
  const trimmed = apiKey.trim();
  if (!trimmed) throw new Error('Key is empty.');
  await SecureStore.setItemAsync(keyName(instanceId), trimmed, OPTIONS);
}

export async function readApiKey(instanceId: string): Promise<string | null> {
  return SecureStore.getItemAsync(keyName(instanceId), OPTIONS);
}

export async function deleteApiKey(instanceId: string): Promise<void> {
  await SecureStore.deleteItemAsync(keyName(instanceId), OPTIONS);
}
