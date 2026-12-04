/**
 * Live per-provider compatibility suite (§8). The same fixed conversation the in-app status page
 * runs, through the same adapters, against the real APIs.
 *
 *   OPENAI_API_KEY=… ANTHROPIC_API_KEY=… npm run test:providers
 *
 * Providers without a key in the environment are skipped. Override the model per provider with
 * <PREFIX>_MODEL (e.g. OPENAI_MODEL=gpt-6-luna). A LAN server is tested when CUSTOM_BASE_URL is set.
 * Run it in CI on a schedule so a provider-side change is caught the same week.
 */
import { describe, expect, it } from 'vitest';

import { PROVIDERS } from '@/lib/providers/catalog';
import { runHarness } from '@/lib/providers/harness';
import { createProvider, defaultEndpoint } from '@/lib/providers/registry';
import type { EndpointConfig, FetchLike, ProviderKind } from '@/lib/providers/types';

const ENV_PREFIX: Record<Exclude<ProviderKind, 'custom'>, string> = {
  openai: 'OPENAI',
  anthropic: 'ANTHROPIC',
  google: 'GEMINI',
  xai: 'XAI',
  mistral: 'MISTRAL',
  deepseek: 'DEEPSEEK',
  groq: 'GROQ',
  perplexity: 'PERPLEXITY',
  openrouter: 'OPENROUTER',
};

const nodeFetch = fetch as unknown as FetchLike;

function suite(endpoint: EndpointConfig, apiKey: string | null, modelOverride: string | undefined) {
  const provider = createProvider(endpoint, { fetch: nodeFetch, getApiKey: async () => apiKey });

  it('lists models with this key (no content sent)', async () => {
    const models = await provider.listModels();
    expect(models.length).toBeGreaterThan(0);
  });

  it('passes the fixed compatibility conversation', async () => {
    const models = await provider.listModels();
    const suggested = PROVIDERS[endpoint.kind].suggestedModel;
    const model = modelOverride ?? (models.some((m) => m.id === suggested) ? suggested : models[0]!.id);
    const result = await runHarness((r) => provider.streamCompletion(r), model);
    const failures = result.checks.filter((c) => !c.passed);
    expect(failures, `${endpoint.displayName} ${model}: ${JSON.stringify(failures)}\n${result.text}`).toEqual([]);
    expect(result.usage?.outputTokens ?? 0, 'usage reported').toBeGreaterThan(0);
  });

  it('keeps chunk order across concurrent streams', async () => {
    const models = await provider.listModels();
    const model = modelOverride ?? models[0]!.id;
    const results = await Promise.all([0, 1, 2].map(() => runHarness((r) => provider.streamCompletion(r), model)));
    for (const r of results) expect(r.checks.find((c) => c.name === 'Chunks arrive in sequence')?.passed).toBe(true);
  });
}

for (const [kind, prefix] of Object.entries(ENV_PREFIX) as [Exclude<ProviderKind, 'custom'>, string][]) {
  const key = process.env[`${prefix}_API_KEY`];
  describe.skipIf(!key)(`${PROVIDERS[kind].displayName} (live)`, () => {
    suite(defaultEndpoint(kind, `live-${kind}`), key ?? null, process.env[`${prefix}_MODEL`]);
  });
}


const customUrl = process.env.CUSTOM_BASE_URL;
describe.skipIf(!customUrl)('Custom / LAN endpoint (live)', () => {
  suite(
    { instanceId: 'live-custom', kind: 'custom', displayName: 'Custom', baseUrl: customUrl ?? '' },
    process.env.CUSTOM_API_KEY ?? null,
    process.env.CUSTOM_MODEL,
  );
});