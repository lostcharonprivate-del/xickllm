import { isPrivateNetworkHost } from '@/lib/consent';
import type { EndpointConfig } from '@/lib/providers/types';

/**
 * Free: on-device models + exactly one cloud provider. Pro (one-time): everything below.
 * Sync (subscription, Phase 4): only things with real ongoing cost.
 */
export type ProFeature = 'second-provider' | 'routing-rules' | 'cost-dashboard' | 'widgets' | 'sync';

export const ENTITLEMENT_PRO = 'pro';
export const ENTITLEMENT_SYNC = 'sync';

export const FEATURE_COPY: Record<ProFeature, { title: string; detail: string }> = {
  'second-provider': { title: 'Unlimited providers', detail: 'Add every provider you have a key for and switch per message.' },
  'routing-rules': { title: 'Routing rules', detail: 'Decide automatically when a message runs on device or in the cloud.' },
  'cost-dashboard': { title: 'Cost dashboard', detail: 'Spend by provider, model and day, calculated on your device.' },
  widgets: { title: 'Home Screen widget', detail: 'Start a chat or pick up the last one from your Home Screen.' },
  sync: { title: 'Encrypted sync', detail: 'End-to-end encrypted sync across your devices.' },
};

/** LAN endpoints (your own Mac running Ollama / LM Studio) aren't cloud and don't count. */
export function countsTowardCloudLimit(endpoint: EndpointConfig): boolean {
  return !(endpoint.kind === 'custom' && isPrivateNetworkHost(endpoint.baseUrl));
}

export function canAddEndpoint(existing: EndpointConfig[], candidate: EndpointConfig, isPro: boolean): boolean {
  if (isPro || !countsTowardCloudLimit(candidate)) return true;
  return existing.filter((e) => e.instanceId !== candidate.instanceId && countsTowardCloudLimit(e)).length === 0;
}

/**
 * Endpoints usable right now. If a Pro user refunds or Family Sharing ends, extra providers stay
 * configured but only the first cloud one is usable — nothing is deleted.
 */
export function usableEndpoints(endpoints: EndpointConfig[], isPro: boolean): EndpointConfig[] {
  if (isPro) return endpoints;
  let cloudSeen = false;
  return endpoints.filter((e) => {
    if (!countsTowardCloudLimit(e)) return true;
    if (cloudSeen) return false;
    cloudSeen = true;
    return true;
  });
}
