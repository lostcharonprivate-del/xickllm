import { fetch as expoFetch } from 'expo/fetch';

import { isPrivateNetworkHost } from '@/lib/consent';
import { readApiKey } from '@/lib/security/keyVault';
import { lookupPrice, type ModelPrice } from '@/lib/usage/pricing';
import type { EndpointEntry } from '@/stores/endpoints';

import { PROVIDERS } from './catalog';
import { createProvider } from './registry';
import type { EndpointConfig, FetchLike, Provider } from './types';

/**
 * React Native's built-in fetch can't stream response bodies; `expo/fetch` can
 * (`response.body.getReader()`), which the SSE parser needs.
 */
const streamingFetch = expoFetch as unknown as FetchLike;

export function providerFor(endpoint: EndpointConfig): Provider {
  return createProvider(endpoint, {
    fetch: streamingFetch,
    getApiKey: () => readApiKey(endpoint.instanceId),
  });
}

export function isLanEndpoint(e: EndpointConfig): boolean {
  return e.kind === 'custom' && isPrivateNetworkHost(e.baseUrl);
}

/** Endpoint is ready to send: has a key if the provider needs one. */
export function isConfigured(e: EndpointEntry): boolean {
  return (e.hasKey || !PROVIDERS[e.kind].requiresApiKey) && !!e.model;
}

/** null = unknown price. LAN endpoints are free. */
export function priceFor(e: EndpointEntry, model: string, overrides: Record<string, ModelPrice>): ModelPrice | null {
  const override = overrides[`${e.kind}:${model}`];
  if (override) return override;
  if (isLanEndpoint(e)) return { input: 0, output: 0 };
  const live = e.models.find((m) => m.id === model)?.price;
  if (live) return live;
  return lookupPrice(e.kind, model);
}

export function modelLabel(e: EndpointEntry, model: string): string {
  return e.models.find((m) => m.id === model)?.label ?? model;
}
