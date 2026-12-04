import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { ComposerSelection } from '@/lib/chat/types';
import { DEFAULT_RULES, type Priority, type RoutingRule } from '@/lib/routing/rules';
import { zustandStorage } from '@/lib/storage/mmkv';

export type ThemePreference = 'system' | 'light' | 'dark';

export const DEFAULT_SYSTEM_PROMPT = 'You are a helpful, concise assistant. Use Markdown when it helps readability.';

interface SettingsState {
  onboarded: boolean;
  priority: Priority;
  theme: ThemePreference;
  /** Require Face ID when returning to the app. */
  appLock: boolean;
  defaultSystemPrompt: string;
  /** Composer default for new conversations. */
  defaultSelection: ComposerSelection;
  /** Which cloud provider "Auto" uses when routing sends a turn to the cloud. null → first configured. */
  autoCloudEndpointId: string | null;
  rules: RoutingRule[];
  /** null → provider default (current reasoning models reject custom temperatures). */
  temperature: number | null;
  maxOutputTokens: number | null;
  /** Let local models that support it think before answering (slower, often better). */
  localThinking: boolean;
  /** Override for the local context window; null → tier default. */
  localContextTokens: number | null;
  storageBudgetGB: number;
  downloadOverCellular: boolean;
  /** Lock Screen / Dynamic Island progress for model downloads and long replies (iOS). */
  liveActivities: boolean;
  /** Developer-only: simulate Pro when RevenueCat isn't configured in this build. */
  devSimulatePro: boolean;
  set: (patch: Partial<Omit<SettingsState, 'set' | 'setRule'>>) => void;
  setRule: (id: string, patch: Partial<RoutingRule>) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      onboarded: false,
      priority: 'privacy',
      theme: 'system',
      appLock: false,
      defaultSystemPrompt: DEFAULT_SYSTEM_PROMPT,
      defaultSelection: { mode: 'auto' },
      autoCloudEndpointId: null,
      rules: DEFAULT_RULES,
      temperature: null,
      maxOutputTokens: null,
      localThinking: false,
      localContextTokens: null,
      storageBudgetGB: 12,
      downloadOverCellular: false,
      liveActivities: true,
      devSimulatePro: false,
      set: (patch) => set(patch),
      setRule: (id, patch) =>
        set((s) => ({ rules: s.rules.map((r) => (r.id === id ? ({ ...r, ...patch } as RoutingRule) : r)) })),
    }),
    {
      name: 'settings',
      version: 1,
      storage: createJSONStorage(() => zustandStorage),
      // New rule types added in later versions appear without resetting the user's choices.
      merge: (persisted, current) => {
        const p = persisted as Partial<SettingsState>;
        const rules = DEFAULT_RULES.map((d) => p.rules?.find((r) => r.id === d.id) ?? d);
        return { ...current, ...p, rules };
      },
    },
  ),
);
