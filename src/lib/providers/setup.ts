import { uuid } from 'expo';
import { fetch as expoFetch } from 'expo/fetch';

import { deleteApiKey, saveApiKey } from '@/lib/security/keyVault';
import { useEndpoints, type EndpointEntry } from '@/stores/endpoints';

import { PROVIDERS } from './catalog';
import { ProviderError } from './errors';
import { providerFor } from './instances';
import { createProvider, defaultEndpoint } from './registry';
import type { EndpointConfig, FetchLike, ProviderKind, RemoteModel } from './types';

function chooseModel(models: RemoteModel[], preferred: string): string {
  if (models.some((m) => m.id === preferred)) return preferred;
  return models[0]?.id ?? preferred;
}

/**
 * Lists models with a key that isn't saved yet — a request that carries no conversation content.
 * Checking before saving means a typo never overwrites a working key or lingers in the Keychain.
 */
function listModelsWithKey(endpoint: EndpointConfig, apiKey: string): Promise<RemoteModel[]> {
  const key = apiKey.trim();
  return createProvider(endpoint, { fetch: expoFetch as unknown as FetchLike, getApiKey: async () => key }).listModels();
}

/**
 * Like listModelsWithKey, but null when the key is valid and only lacks permission to list models:
 * OpenAI restricted keys with Models set to None can still chat, and their model list fails with
 * "Missing scopes: api.model.read". Any other 401/403 still rejects the key.
 */
async function checkKey(endpoint: EndpointConfig, apiKey: string): Promise<RemoteModel[] | null> {
  try {
    return await listModelsWithKey(endpoint, apiKey);
  } catch (err) {
    if (err instanceof ProviderError && (err.status === 401 || err.status === 403) && /model\.read/i.test(err.message)) return null;
    throw err;
  }
}

/**
 * Validates the key by listing models, then saves it to the Keychain. If validation fails nothing
 * is saved, so a typo never lingers and never replaces the key of a provider that's already set up.
 */
export async function addProvider(kind: Exclude<ProviderKind, 'custom'>, apiKey: string): Promise<EndpointEntry> {
  const store = useEndpoints.getState();
  const existing = store.endpoints.find((e) => e.kind === kind);
  const instanceId = existing?.instanceId ?? uuid.v4();
  const endpoint = existing ?? defaultEndpoint(kind, instanceId);
  const models = await checkKey(endpoint, apiKey);
  await saveApiKey(instanceId, apiKey);
  const entry: EndpointEntry = {
    ...endpoint,
    model: existing?.model && (!models || models.some((m) => m.id === existing.model)) ? existing.model : chooseModel(models ?? [], PROVIDERS[kind].suggestedModel),
    models: models ?? [],
    modelsFetchedAt: models ? Date.now() : null,
    hasKey: true,
    addedAt: existing?.addedAt ?? Date.now(),
  };
  store.add(entry);
  return entry;
}

/**
 * What the user typed on the LAN screen → base URL. Accepts "studio.local", "192.168.1.20:1234",
 * "fd00::5" or "[fd00::5]". The preset's port is added only when no port is given; a typed
 * https:// is kept (a TLS proxy in front of the server), and then its default port applies.
 * '' when it isn't a usable host.
 */
export function lanBaseUrl(host: string, preset: { port: number; path: string }): string {
  const typed = host.trim().match(/^(https?):\/\//i);
  const scheme = typed ? typed[1]!.toLowerCase() : 'http';
  let authority = host.trim().slice(typed?.[0].length ?? 0).replace(/[/?#].*$/, '');
  if (!authority) return '';
  // A bare IPv6 literal needs brackets before a port can follow it.
  if (/^[0-9a-f]*:[0-9a-f:.]*$/i.test(authority) && authority.split(':').length > 2) authority = `[${authority}]`;
  const hasPort = /^(\[[^\]]*\]|[^:[\]]+):\d+$/.test(authority);
  const withPort = hasPort || scheme === 'https' ? authority : `${authority}:${preset.port}`;
  try {
    const url = new URL(`${scheme}://${withPort}`);
    return `${url.protocol}//${url.host}${preset.path}`;
  } catch {
    return '';
  }
}

/** LAN bridge (Phase 3): Ollama / LM Studio on a Mac, OpenAI-compatible, key optional. */
export async function addCustomEndpoint(opts: {
  instanceId?: string;
  displayName: string;
  baseUrl: string;
  apiKey?: string;
}): Promise<EndpointEntry> {
  const store = useEndpoints.getState();
  const instanceId = opts.instanceId ?? uuid.v4();
  const baseUrl = opts.baseUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+/i.test(baseUrl)) {
    throw new ProviderError({ kind: 'bad_request', message: 'Enter a URL like http://192.168.1.20:11434/v1', providerDisplayName: opts.displayName });
  }
  const endpoint = { instanceId, kind: 'custom' as const, displayName: opts.displayName.trim() || 'Custom endpoint', baseUrl };
  // A new key is checked before it's saved: a failed connect leaves nothing behind and keeps an
  // edited endpoint's previous key. Without one, the stored key (if any) is used.
  const models = opts.apiKey?.trim() ? await listModelsWithKey(endpoint, opts.apiKey) : await providerFor(endpoint).listModels();
  if (opts.apiKey?.trim()) await saveApiKey(instanceId, opts.apiKey);
  const previous = store.endpoints.find((e) => e.instanceId === instanceId);
  const entry: EndpointEntry = {
    ...endpoint,
    model: previous?.model && models.some((m) => m.id === previous.model) ? previous.model : (models[0]?.id ?? ''),
    models,
    modelsFetchedAt: Date.now(),
    hasKey: !!opts.apiKey?.trim() || (previous?.hasKey ?? false),
    addedAt: previous?.addedAt ?? Date.now(),
  };
  store.add(entry);
  return entry;
}

export async function refreshModels(entry: EndpointEntry): Promise<EndpointEntry> {
  const models = await providerFor(entry).listModels();
  const updated = { ...entry, models, modelsFetchedAt: Date.now(), model: chooseModel(models, entry.model) };
  useEndpoints.getState().update(entry.instanceId, updated);
  return updated;
}

export async function removeProvider(instanceId: string): Promise<void> {
  await deleteApiKey(instanceId);
  useEndpoints.getState().remove(instanceId);
}

/** Replaces a stored key. The new key is validated first; if it fails, the old key stays in place. */
export async function replaceKey(entry: EndpointEntry, apiKey: string): Promise<void> {
  const models = await checkKey(entry, apiKey);
  await saveApiKey(entry.instanceId, apiKey);
  useEndpoints
    .getState()
    .update(entry.instanceId, models ? { models, modelsFetchedAt: Date.now(), model: chooseModel(models, entry.model), hasKey: true } : { hasKey: true });
}
