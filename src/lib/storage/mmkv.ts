import { createMMKV } from 'react-native-mmkv';
import type { StateStorage } from 'zustand/middleware';

/**
 * Fast KV persistence for settings and small app state. Never holds secrets — API keys live
 * only in the Keychain (see keyVault.ts).
 */
export const storage = createMMKV({ id: 'app-state' });

export const zustandStorage: StateStorage = {
  getItem: (name) => storage.getString(name) ?? null,
  setItem: (name, value) => storage.set(name, value),
  removeItem: (name) => {
    storage.remove(name);
  },
};
