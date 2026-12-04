import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { FetchResponseLike } from './types';

// The Keychain, MMKV and expo/fetch are native; everything else here is the real code.
const h = vi.hoisted(() => ({
  keychain: new Map<string, string>(),
  kv: new Map<string, string>(),
  requests: [] as { url: string; auth: string | undefined }[],
  ids: 0,
}));

vi.mock('expo', () => ({ uuid: { v4: () => `id-${++h.ids}` } }));
vi.mock('@/lib/storage/mmkv', () => ({
  zustandStorage: {
    getItem: (k: string) => h.kv.get(k) ?? null,
    setItem: (k: string, v: string) => void h.kv.set(k, v),
    removeItem: (k: string) => void h.kv.delete(k),
  },
}));
vi.mock('@/lib/security/keyVault', () => ({
  saveApiKey: async (id: string, key: string) => {
    if (!key.trim()) throw new Error('Key is empty.');
    h.keychain.set(id, key.trim());
  },
  readApiKey: async (id: string) => h.keychain.get(id) ?? null,
  deleteApiKey: async (id: string) => void h.keychain.delete(id),
}));

const GOOD = 'sk-proj-good0123456789abcdefghijklmnop';
const NEWER = 'sk-proj-newer0123456789abcdefghijklmno';
const TYPO = 'sk-proj-typo0123456789abcdefghijklmnop';
const NO_MODELS_SCOPE = 'sk-proj-restricted0123456789abcdefghij';

function respond(status: number, body: unknown): FetchResponseLike {
  const text = JSON.stringify(body);
  return { ok: status < 300, status, headers: { get: () => null }, body: null, text: async () => text };
}

vi.mock('expo/fetch', () => ({
  fetch: async (url: string, init: { headers: Record<string, string> }) => {
    const auth = init.headers.Authorization;
    h.requests.push({ url, auth });
    if (url.includes('unreachable')) throw new TypeError('Network request failed');
    if (auth === `Bearer ${GOOD}` || auth === `Bearer ${NEWER}` || (url.includes('192.168.1.20') && !auth)) {
      return respond(200, { data: [{ id: 'gpt-6-sol' }, { id: 'gpt-6-mini' }] });
    }
    if (auth === `Bearer ${NO_MODELS_SCOPE}`) {
      return respond(401, {
        error: { message: 'You have insufficient permissions for this operation. Missing scopes: api.model.read.' },
      });
    }
    return respond(401, { error: { message: 'Incorrect API key provided.' } });
  },
}));

const { addCustomEndpoint, addProvider, lanBaseUrl, removeProvider, replaceKey } = await import('./setup');
const { useEndpoints } = await import('@/stores/endpoints');
const { useSettings } = await import('@/stores/settings');

beforeEach(() => {
  h.keychain.clear();
  h.requests.length = 0;
  useEndpoints.setState({ endpoints: [], consents: {}, priceOverrides: {} });
  useSettings.setState({ defaultSelection: { mode: 'auto' }, autoCloudEndpointId: null });
});

describe('addProvider', () => {
  it('saves a key that lists models', async () => {
    const entry = await addProvider('openai', GOOD);
    expect(h.keychain.get(entry.instanceId)).toBe(GOOD);
    expect(entry).toMatchObject({ hasKey: true, model: 'gpt-6-sol' });
  });

  it('never saves a key the provider rejects', async () => {
    await expect(addProvider('openai', TYPO)).rejects.toMatchObject({ kind: 'auth' });
    expect(h.keychain.size).toBe(0);
    expect(useEndpoints.getState().endpoints).toHaveLength(0);
  });

  it('keeps the working key when a rejected key is entered for a provider that already exists', async () => {
    const entry = await addProvider('openai', GOOD);
    await expect(addProvider('openai', TYPO)).rejects.toMatchObject({ kind: 'auth' });
    expect(h.keychain.get(entry.instanceId)).toBe(GOOD);
  });

  it('checks the key it was given, not the stored one', async () => {
    await addProvider('openai', GOOD);
    h.requests.length = 0;
    await expect(addProvider('openai', TYPO)).rejects.toThrow();
    expect(h.requests.map((r) => r.auth)).toEqual([`Bearer ${TYPO}`]);
  });

  it('accepts a restricted key that only lacks permission to list models', async () => {
    const entry = await addProvider('openai', NO_MODELS_SCOPE);
    expect(h.keychain.get(entry.instanceId)).toBe(NO_MODELS_SCOPE);
    expect(entry).toMatchObject({ hasKey: true, model: 'gpt-6-sol', models: [], modelsFetchedAt: null });
  });
});

describe('replaceKey', () => {
  it('keeps the working key when the replacement is rejected', async () => {
    const entry = await addProvider('openai', GOOD);
    await expect(replaceKey(entry, TYPO)).rejects.toMatchObject({ kind: 'auth' });
    expect(h.keychain.get(entry.instanceId)).toBe(GOOD);
    expect(useEndpoints.getState().endpoints[0]!.hasKey).toBe(true);
  });

  it('keeps the working key when the provider can’t be reached', async () => {
    const entry = await addProvider('openai', GOOD);
    const moved = { ...entry, baseUrl: 'https://unreachable.example/v1' };
    await expect(replaceKey(moved, NEWER)).rejects.toMatchObject({ kind: 'network' });
    expect(h.keychain.get(entry.instanceId)).toBe(GOOD);
  });

  it('saves a replacement that lists models', async () => {
    const entry = await addProvider('openai', GOOD);
    await replaceKey(entry, NEWER);
    expect(h.keychain.get(entry.instanceId)).toBe(NEWER);
  });
});

describe('addCustomEndpoint', () => {
  it('leaves no key in the Keychain when the computer can’t be reached', async () => {
    await expect(
      addCustomEndpoint({ displayName: 'Mac', baseUrl: 'http://unreachable.local:11434/v1', apiKey: 'ollama-token-123' }),
    ).rejects.toMatchObject({ kind: 'network' });
    expect(h.keychain.size).toBe(0);
  });

  it('keeps the previous key when an edit fails', async () => {
    h.keychain.set('mac', 'old-token-1234');
    useEndpoints.getState().add({
      instanceId: 'mac',
      kind: 'custom',
      displayName: 'Mac',
      baseUrl: 'http://unreachable.local:11434/v1',
      model: 'llama',
      models: [],
      modelsFetchedAt: null,
      hasKey: true,
      addedAt: 1,
    });
    await expect(
      addCustomEndpoint({ instanceId: 'mac', displayName: 'Mac', baseUrl: 'http://unreachable.local:11434/v1', apiKey: 'new-token-5678' }),
    ).rejects.toThrow();
    expect(h.keychain.get('mac')).toBe('old-token-1234');
  });

  it('connects without a key', async () => {
    const entry = await addCustomEndpoint({ displayName: 'Mac', baseUrl: 'http://192.168.1.20:11434/v1' });
    expect(entry.hasKey).toBe(false);
    expect(entry.models).toHaveLength(2);
    expect(h.keychain.size).toBe(0);
  });
});

describe('removeProvider', () => {
  it('resets a composer default and Auto choice that pointed at the removed provider', async () => {
    const entry = await addProvider('openai', GOOD);
    useSettings.setState({
      defaultSelection: { mode: 'cloud', endpointId: entry.instanceId, model: 'gpt-6-sol' },
      autoCloudEndpointId: entry.instanceId,
    });
    await removeProvider(entry.instanceId);
    expect(useSettings.getState().defaultSelection).toEqual({ mode: 'auto' });
    expect(useSettings.getState().autoCloudEndpointId).toBeNull();
    expect(h.keychain.size).toBe(0);
  });

  it('leaves defaults that point elsewhere alone', async () => {
    const entry = await addProvider('openai', GOOD);
    useSettings.setState({ defaultSelection: { mode: 'local', modelId: 'qwen' }, autoCloudEndpointId: 'other' });
    await removeProvider(entry.instanceId);
    expect(useSettings.getState().defaultSelection).toEqual({ mode: 'local', modelId: 'qwen' });
    expect(useSettings.getState().autoCloudEndpointId).toBe('other');
  });
});

describe('lanBaseUrl', () => {
  const ollama = { port: 11434, path: '/v1' };

  it.each([
    ['192.168.1.20', 'http://192.168.1.20:11434/v1'],
    ['studio.local:1234', 'http://studio.local:1234/v1'],
    ['http://studio.local/', 'http://studio.local:11434/v1'],
    ['fd00::12', 'http://[fd00::12]:11434/v1'],
    ['[fd00::12]', 'http://[fd00::12]:11434/v1'],
    ['[fd00::12]:8080', 'http://[fd00::12]:8080/v1'],
    ['https://mac.tailnet.ts.net', 'https://mac.tailnet.ts.net/v1'],
    ['https://studio.example:8443/ignored', 'https://studio.example:8443/v1'],
    ['  ', ''],
    ['bad host name', ''],
  ])('%s → %s', (host, expected) => {
    expect(lanBaseUrl(host, ollama)).toBe(expected);
  });
});
