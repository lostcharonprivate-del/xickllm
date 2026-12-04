import { createAnthropicProvider } from './anthropic';
import { PROVIDERS } from './catalog';
import { createGoogleProvider } from './google';
import { createOpenAICompatibleProvider } from './openaiCompatible';
import type { EndpointConfig, Provider, ProviderDeps, ProviderKind } from './types';

export function createProvider(endpoint: EndpointConfig, deps: ProviderDeps): Provider {
  switch (endpoint.kind) {
    case 'anthropic':
      return createAnthropicProvider(endpoint, deps);
    case 'google':
      return createGoogleProvider(endpoint, deps);
    default:
      return createOpenAICompatibleProvider(endpoint, deps);
  }
}

export function defaultEndpoint(kind: ProviderKind, instanceId: string): EndpointConfig {
  const info = PROVIDERS[kind];
  return { instanceId, kind, displayName: info.displayName, baseUrl: info.defaultBaseUrl };
}
