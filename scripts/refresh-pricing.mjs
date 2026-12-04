#!/usr/bin/env node
/**
 * Regenerates src/data/pricing.generated.json from OpenRouter's public model list, which
 * mirrors each lab's published per-token price. Run when a provider ships or reprices a model
 * (§8: same-week fix, not backlog) and commit the diff:
 *
 *   npm run pricing:refresh
 *
 * Anthropic prices are first-party and maintained by hand in src/lib/usage/pricing.ts.
 * Groq hosts third-party models at its own prices; users can override any price in the app.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../src/data/pricing.generated.json', import.meta.url));
const PREFIX_TO_KIND = {
  'openai/': 'openai',
  'google/': 'google',
  'x-ai/': 'xai',
  'mistralai/': 'mistral',
  'deepseek/': 'deepseek',
  'perplexity/': 'perplexity',
};
const SKIP = /:(batch|free|extended|beta)$|image|video|audio|tts|embed|search-preview|-exp$/i;

const res = await fetch('https://openrouter.ai/api/v1/models');
if (!res.ok) throw new Error(`OpenRouter returned ${res.status}`);
const { data } = await res.json();

const providers = {};
for (const model of data) {
  const prefix = Object.keys(PREFIX_TO_KIND).find((p) => model.id.startsWith(p));
  if (!prefix || SKIP.test(model.id)) continue;
  const input = Number(model.pricing?.prompt) * 1e6;
  const output = Number(model.pricing?.completion) * 1e6;
  if (!Number.isFinite(input) || !Number.isFinite(output) || (input === 0 && output === 0)) continue;
  const cached = Number(model.pricing?.input_cache_read) * 1e6;
  const kind = PREFIX_TO_KIND[prefix];
  const id = model.id.slice(prefix.length);
  providers[kind] ??= {};
  providers[kind][id] = {
    input: round(input),
    output: round(output),
    ...(Number.isFinite(cached) && cached > 0 ? { cachedInput: round(cached) } : {}),
  };
}

const sorted = Object.fromEntries(
  Object.entries(providers)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => [k, Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))]),
);
const asOf = new Date().toISOString().slice(0, 10);
writeFileSync(OUT, `${JSON.stringify({ asOf, source: 'https://openrouter.ai/api/v1/models', providers: sorted }, null, 2)}\n`);
console.log(`Wrote ${OUT} (${Object.values(sorted).reduce((n, v) => n + Object.keys(v).length, 0)} models, as of ${asOf})`);

function round(n) {
  return Math.round(n * 10000) / 10000;
}
