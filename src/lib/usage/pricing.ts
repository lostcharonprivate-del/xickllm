import generated from '@/data/pricing.generated.json';
import type { ProviderKind, TokenUsage } from '@/lib/providers/types';

/** USD per 1M tokens. */
export interface ModelPrice {
  input: number;
  output: number;
  /** Price for input tokens served from the provider's prompt cache. */
  cachedInput?: number;
}

/** First-party Anthropic list prices (platform.claude.com/pricing). */
const ANTHROPIC: Record<string, ModelPrice> = {
  'claude-fable-5-1': { input: 10, output: 50, cachedInput: 0.25 },
  'claude-fable-5': { input: 10, output: 50, cachedInput: 1 },
  'claude-opus-5-5': { input: 4, output: 20, cachedInput: 0.2 },
  'claude-opus-5': { input: 5, output: 25, cachedInput: 0.5 },
  'claude-opus-4-8': { input: 5, output: 25, cachedInput: 0.5 },
  'claude-opus-4-7': { input: 5, output: 25, cachedInput: 0.5 },
  'claude-opus-4-6': { input: 5, output: 25, cachedInput: 0.5 },
  'claude-sonnet-5': { input: 2, output: 10, cachedInput: 0.2 },
  'claude-sonnet-4-6': { input: 3, output: 15, cachedInput: 0.3 },
  'claude-haiku-4-5': { input: 1, output: 5, cachedInput: 0.1 },
};

type Table = Partial<Record<ProviderKind, Record<string, ModelPrice>>>;

const BUILT_IN: Table = {
  ...(generated.providers as Table),
  anthropic: ANTHROPIC,
};

export const PRICING_AS_OF: string = generated.asOf;

/** "gpt-6.1-sol" and "gpt-6-1-sol" are the same model; dated snapshots share the base price. */
export function normalizeModelId(id: string): string {
  return id
    .toLowerCase()
    .replace(/^models\//, '')
    .replace(/\./g, '-');
}

/**
 * What may follow a priced id and still be the same model: a dated snapshot, "-latest",
 * "-preview…"/"-exp…", or a ":tag"/"@version". A version or variant ("gpt-5.9" after "gpt-5",
 * "-pro" after "gpt-6-sol") is a different model with its own price, so it stays unpriced
 * (and the Usage tab asks for a price) instead of silently costing like the older one.
 */
const SNAPSHOT_SUFFIX = /^(-\d{4}-?\d{2}-?\d{2}|-\d{3,4}|-latest|-preview[\w-]*|-exp[\w-]*|[:@].+)$/;

/**
 * Longest-prefix match where only a snapshot suffix may follow, so `claude-haiku-4-5-20251001`
 * prices as `claude-haiku-4-5` while `gpt-6-solstice` and `gpt-5.9` have no price.
 */
export function lookupPrice(
  kind: ProviderKind,
  model: string,
  overrides: Record<string, ModelPrice> = {},
): ModelPrice | null {
  const override = overrides[`${kind}:${model}`];
  if (override) return override;
  // OpenRouter ids are "vendor/model": price from the live list when cached, else by vendor table.
  const table = BUILT_IN[kind];
  const target = normalizeModelId(kind === 'openrouter' ? model.split('/').pop() ?? model : model);
  const sources = kind === 'openrouter' ? Object.values(BUILT_IN) : table ? [table] : [];
  let best: { len: number; price: ModelPrice } | null = null;
  for (const src of sources) {
    for (const [key, price] of Object.entries(src ?? {})) {
      const k = normalizeModelId(key);
      if (target === k || (target.startsWith(k) && SNAPSHOT_SUFFIX.test(target.slice(k.length)))) {
        if (!best || k.length > best.len) best = { len: k.length, price };
      }
    }
  }
  return best?.price ?? null;
}

export function computeCostUSD(usage: TokenUsage, price: ModelPrice): number {
  const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens);
  const uncached = usage.inputTokens - cached;
  const cachedRate = price.cachedInput ?? price.input;
  return (uncached * price.input + cached * cachedRate + usage.outputTokens * price.output) / 1_000_000;
}

export function formatUSD(amount: number): string {
  if (amount === 0) return '$0';
  if (amount < 0.01) return `$${amount.toFixed(4)}`;
  if (amount < 1) return `$${amount.toFixed(3)}`;
  return `$${amount.toFixed(2)}`;
}
