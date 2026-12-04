import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

import { endpointHost, type ConsentRecord } from '@/lib/consent';
import type { EndpointConfig, RemoteModel } from '@/lib/providers/types';
import { zustandStorage } from '@/lib/storage/mmkv';
import type { ModelPrice } from '@/lib/usage/pricing';
import { useSettings } from '@/stores/settings';

/** Non-secret endpoint metadata. The key itself is only in the Keychain; `hasKey` mirrors it. */
export interface EndpointEntry extends EndpointConfig {
  model: string;
  models: RemoteModel[];
  modelsFetchedAt: number | null;
  hasKey: boolean;
  addedAt: number;
}

interface EndpointsState {
  endpoints: EndpointEntry[];
  /** Per-endpoint consent (Guideline 5.1.2(i)), bound to the endpoint's host. */
  consents: Record<string, ConsentRecord | undefined>;
  /** User-set prices, keyed "kind:model", USD per 1M tokens. */
  priceOverrides: Record<string, ModelPrice>;
  add: (entry: EndpointEntry) => void;
  update: (instanceId: string, patch: Partial<EndpointEntry>) => void;
  remove: (instanceId: string) => void;
  grantConsent: (endpoint: EndpointConfig) => void;
  revokeConsent: (instanceId: string) => void;
  setPrice: (key: string, price: ModelPrice | null) => void;
}

export const useEndpoints = create<EndpointsState>()(
  persist(
    (set) => ({
      endpoints: [],
      consents: {},
      priceOverrides: {},
      add: (entry) => set((s) => ({ endpoints: [...s.endpoints.filter((e) => e.instanceId !== entry.instanceId), entry] })),
      update: (instanceId, patch) =>
        set((s) => ({ endpoints: s.endpoints.map((e) => (e.instanceId === instanceId ? { ...e, ...patch } : e)) })),
      remove: (instanceId) => {
        // New chats copy the composer default; one that names a removed provider would fail every send.
        const settings = useSettings.getState();
        const sel = settings.defaultSelection;
        if (sel.mode === 'cloud' && sel.endpointId === instanceId) settings.set({ defaultSelection: { mode: 'auto' } });
        if (settings.autoCloudEndpointId === instanceId) settings.set({ autoCloudEndpointId: null });
        set((s) => {
          const consents = { ...s.consents };
          delete consents[instanceId];
          return { endpoints: s.endpoints.filter((e) => e.instanceId !== instanceId), consents };
        });
      },
      grantConsent: (endpoint) =>
        set((s) => ({
          consents: { ...s.consents, [endpoint.instanceId]: { grantedAt: Date.now(), host: endpointHost(endpoint.baseUrl) } },
        })),
      revokeConsent: (instanceId) =>
        set((s) => {
          const consents = { ...s.consents };
          delete consents[instanceId];
          return { consents };
        }),
      setPrice: (key, price) =>
        set((s) => {
          const priceOverrides = { ...s.priceOverrides };
          if (price) priceOverrides[key] = price;
          else delete priceOverrides[key];
          return { priceOverrides };
        }),
    }),
    { name: 'endpoints', version: 1, storage: createJSONStorage(() => zustandStorage) },
  ),
);
