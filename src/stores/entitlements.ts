import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import type { HarnessResult } from '@/lib/providers/harness';
import { zustandStorage } from '@/lib/storage/mmkv';

interface EntitlementState {
  /** Cached so Pro features work offline at launch; refreshed from RevenueCat when online. */
  isPro: boolean;
  hasSync: boolean;
  purchasesConfigured: boolean;
  set: (patch: Partial<Omit<EntitlementState, 'set'>>) => void;
}

export const useEntitlements = create<EntitlementState>()(
  persist(
    (set) => ({
      isPro: false,
      hasSync: false,
      purchasesConfigured: false,
      set: (patch) => set(patch),
    }),
    {
      name: 'entitlements',
      version: 1,
      storage: createJSONStorage(() => zustandStorage),
      partialize: (s) => ({ isPro: s.isPro, hasSync: s.hasSync }),
    },
  ),
);

export interface CompatRecord extends HarnessResult {
  endpointId: string;
  providerLabel: string;
  model: string;
  ranAt: number;
}

interface CompatState {
  results: Record<string, CompatRecord | undefined>;
  record: (r: CompatRecord) => void;
}

/** Latest provider-compatibility run per endpoint (§8 in-app status page). */
export const useCompat = create<CompatState>()(
  persist(
    (set) => ({
      results: {},
      record: (r) => set((s) => ({ results: { ...s.results, [r.endpointId]: r } })),
    }),
    { name: 'compat', version: 1, storage: createJSONStorage(() => zustandStorage) },
  ),
);
